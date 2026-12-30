// Сервер Хвостика: семейные журналы без входа.
// Файлы сайта отдаёт Cloudflare сам, сюда попадают только запросы /api/*.
// Доступ к журналу даёт серверная сессия устройства.
// Раз в минуту проверяем приёмы, в начале часа — ежедневную сводку.

import { sendPush, vapidPublicKey, okEndpoint } from './push.js';
import { decodeJpeg } from '@jimp/jpeg-js';
import { deleteJournal, syncItems, restoreItems, MEMBER_LIST, memberRows } from './sync.js';
import { courseState, equivalent, validEventLinks, validEvents } from '../public/journal.js';

import { careTypes } from '../public/care-schema.js';
import { validDetails } from '../public/details.js';

import { access, familyApi, overview, role, OWNER } from './family.js';
import { birthdayNote } from '../public/birthday.js';
import { sendTimed, separateDaily, timedHistory } from './timed.js';
import { helperApi, grantsApi } from './helpers.js';
const SERVER_VERSION = '1.26.0';
const DAY = 864e5;
const INVITE_TTL = 7 * DAY;
const SESSION_TTL = 90 * DAY;
const JOIN_CONFIRM_TTL = 15 * 60_000;
const SESSION_COOKIE = '__Host-hvostik';
const MAX_CHANGES = 200;      // изменений за один запрос
const MAX_PHOTOS = 2;         // максимум полных декодирований JPEG за запрос
const MAX_DATA = 32_000;      // байт UTF-8 с учётом экранирования JSON
const MAX_EVENT_DATA = 480_000;
const MAX_PET_DATA = 260_000; // питомец может быть с фото (JPEG 800×800 до 240 000 символов)
const KINDS = new Set(['pet', 'record', 'weight']);
const MAX_PLAN = 400;         // напоминаний в плане журнала
const MAX_DELIVERIES = 270;   // до 90 дней на трёх устройствах, в первую очередь на своём
const CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ'; // без похожих 0/O, 1/I/L

const HEADERS = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' };
const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: HEADERS });
const fail = (status, error, index) => json({ error, index }, status);
const cookie = (token, maxAge) => `${SESSION_COOKIE}=${token}; Max-Age=${maxAge}; Path=/; Secure; HttpOnly; SameSite=Strict`;
function sessionJson(data, token, maxAge = SESSION_TTL / 1000) {
  const res = json(data);
  res.headers.set('Set-Cookie', cookie(token, maxAge));
  return res;
}

const ACTIONS = new Map([
  ['POST /api/journal', 'journal_create'], ['POST /api/join', 'journal_join'],
  ['POST /api/session/exchange', 'session_exchange'], ['DELETE /api/journal', 'journal_delete'],
  ['POST /api/leave', 'device_leave'], ['POST /api/recovery', 'recovery_rotate'],
  ['GET /api/session', 'session_check'], ['POST /api/invites', 'invite_create'],
  ['POST /api/push/subscribe', 'push_subscribe'], ['POST /api/push/unsubscribe', 'push_unsubscribe'],
  ['POST /api/push/test', 'push_test']
]);
function securityEvent(action, result) {
  console.log(JSON.stringify({ timestamp: new Date().toISOString(), action, result }));
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(req);
    const path = url.pathname.replace(/\/+$/, '');
    const action = ACTIONS.get(`${req.method} ${path}`)
      || (req.method === 'DELETE' && path.startsWith('/api/devices/') ? 'device_remove' : 'api_request');
    try {
      if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && req.headers.get('origin') !== url.origin) {
        throw new HttpError(403, 'bad_origin');
      }
      const response = await handle(req, env, url);
      if (action !== 'api_request') securityEvent(action, 'ok');
      return response;
    } catch (e) {
      if (e instanceof HttpError) {
        securityEvent(action, e.code);
        return fail(e.status, e.code, e.index);
      }
      securityEvent(action, 'server_error');
      return fail(500, 'server');
    }
  },
  async scheduled(event, env, ctx) {
    const check=new Date(event?.scheduledTime??Date.now());
    ctx.waitUntil(sendTimed(env,undefined,sendPush).then(r=>{if(r.failures) securityEvent('push_timed','push_failed');}).catch(()=>securityEvent('push_timed','server_error')));
    if (check.getUTCMinutes()!==0) return;
    ctx.waitUntil(env.DB.prepare('DELETE FROM restore_parts WHERE saved_at < ?')
      .bind(Date.now() - DAY).run().catch(() => securityEvent('restore_cleanup', 'server_error')));
    ctx.waitUntil(sendReminders(env).catch(() => securityEvent('push_scheduled', 'server_error')));
  }
};

class HttpError extends Error {
  constructor(status, code, index) { super(code); this.status = status; this.code = code; this.index = index; }
}

function connectionId(body) {
  if (!Object.hasOwn(body, 'connectionId')) return null;
  if (!validId(body.connectionId)) throw new HttpError(400, 'bad_connection');
  return body.connectionId;
}

async function handle(req, env, url) {
  const db = env.DB;
  const path = url.pathname.replace(/\/+$/, '');
  const method = req.method;

  if (!db?.prepare || !db.batch) throw new HttpError(503, 'db_unavailable');
  if (path === '/api/health') {
    // Готовность обмена предполагает наличие всех таблиц и полей текущей схемы.
    try {
      await db.prepare(`SELECT j.sync_protocol, i.op, s.connection_id, o.digest,
          d.legacy_push_day, d.hide_details, pending.connection_id, sub.generation,
          j.owner_id,j.min_client,d.participant_id,pending.participant_id,people.read_seq, grants.ends, events.seq, claims.record_id,
          d.timed_push, d.birthday_push, t.due, a.tried_at, plan.revision, delivery.last_attempt_hour, delivery.status
        FROM journals j, devices d, items i, sessions s, sync_ops o, restore_parts p,
          participants people, helper_grants grants, family_events events, family_claims claims, timed_slots t, timed_attempts a,
          pending_joins pending, push_subs sub, push_plans plan, push_deliveries delivery, push_log l LIMIT 0`).all();
    } catch { throw new HttpError(503, 'db_unavailable'); }
    const ready=json({ ok: true });
    ready.headers.set('X-Hvostik-Version',SERVER_VERSION);
    ready.headers.set('X-Hvostik-Schema','0010');
    ready.headers.set('X-Hvostik-Protocol','2');
    return ready;
  }
  if (path === '/api/push/key' && method === 'GET') return json({ key: vapidPublicKey(env) });

  // Запись запрещена, пока очередная миграция не установлена.
  try { await db.prepare('SELECT j.owner_id,j.rights_rev,j.min_client,d.timed_push,d.birthday_push,t.due,a.tried_at FROM journals j,devices d,timed_slots t,timed_attempts a LIMIT 0').all(); }
  catch { throw new HttpError(503,'db_unavailable'); }
  const edition=req.headers.get('x-hvostik-client')==='3'?3:0;
  if (path === '/api/journal' && method === 'POST') {
    await limit(db, ip(req), 'create', 60);
    const body = await readJson(req);
    const name = cleanName(body.name);
    const journalId = crypto.randomUUID(), deviceId = crypto.randomUUID();
    const token = randomToken(), recoveryKey = randomCode(20);
    const now = Date.now();
    const tokenHash = await sha256(token);
    await db.batch([
      db.prepare('INSERT INTO journals (id, created_at, rev, recovery_hash,owner_id,rights_rev,min_client) VALUES (?, ?, 0, ?,?,1,?)').bind(journalId, now, await sha256(recoveryKey),deviceId,edition),
      db.prepare('INSERT INTO devices (id, journal_id, token_hash, name, created_at, last_seen) VALUES (?, ?, ?, ?, ?, ?)').bind(deviceId, journalId, `session:${tokenHash}`, name, now, now),
      db.prepare('INSERT INTO sessions (token_hash, device_id, expires_at, connection_id) VALUES (?, ?, ?, ?)')
        .bind(tokenHash, deviceId, now + SESSION_TTL, connectionId(body)),
      ...replaceSession(db, await previousHash(req), deviceId, now)
    ]);
    return sessionJson({ journalId, deviceId, name, recoveryKey: formatCode(recoveryKey),role:'owner',participantId:deviceId,rightsRev:1 }, token);
  }

  if (path === '/api/join' && method === 'POST') {
    await limit(db, ip(req), 'join', 30);
    const body = await readJson(req);
    const name = cleanName(body.name);
    const code = normalizeCode(body.code);
    const onlyJournal = body.onlyJournal ?? null;
    if (onlyJournal !== null && !validId(onlyJournal)) throw new HttpError(400, 'bad_journal');
    const now = Date.now();
    if (code.length === 10 || code.length === 20) {
      const viaRecovery = code.length === 20;
      const codeHash = await sha256(code);
      const deviceId = crypto.randomUUID(), token = randomToken();
      const tokenHash = await sha256(token);
      const credential = viaRecovery
        ? 'SELECT id AS journal_id, NULL AS invited_by,owner_id AS participant_id FROM journals WHERE recovery_hash = ?8'
        : `SELECT i.journal_id, i.created_by AS invited_by,i.participant_id FROM invites i
           JOIN journals j ON j.id = i.journal_id
           JOIN devices author ON author.id = i.created_by AND author.journal_id = i.journal_id
           WHERE i.code_hash = ?8 AND i.expires_at > ?4 AND (j.owner_id IS NULL OR author.participant_id=j.owner_id)`;
      // Одноразовый код сгорает даже при потере всего ответа. Прежняя сессия
      // остаётся на месте до первого запроса именно с новой cookie.
      const [inserted] = await db.batch([
        db.prepare(`INSERT INTO pending_joins
            (token_hash, device_id, journal_id, name, created_at, expires_at, connection_id, previous_hash, invited_by,participant_id)
          SELECT ?1, ?2, journal_id, ?3, ?4, ?5, ?6, ?7, invited_by, coalesce(participant_id,?2) FROM (${credential})
          WHERE ?9 IS NULL OR journal_id = ?9 RETURNING journal_id,participant_id`)
          .bind(tokenHash, deviceId, name, now, now + JOIN_CONFIRM_TTL, connectionId(body),
            await previousHash(req), codeHash, onlyJournal),
        ...(viaRecovery ? [] : [db.prepare(`DELETE FROM invites WHERE code_hash = ? AND EXISTS (
          SELECT 1 FROM pending_joins WHERE token_hash = ? AND journal_id = invites.journal_id
        )`).bind(codeHash, tokenHash)])
      ]);
      const joined = inserted.results[0];
      if (joined) {
        const profile=await db.prepare('SELECT owner_id,rights_rev,proposed_owner FROM journals WHERE id=?').bind(joined.journal_id).first();
        if (!profile) throw new HttpError(404,'bad_code');
        return sessionJson({ journalId:joined.journal_id, deviceId, name, viaRecovery, ...access({...profile,participant_id:joined.participant_id}) },token);
      }
    }
    throw new HttpError(404, 'bad_code');
  }

  if (path === '/api/session/exchange' && method === 'POST') return exchangeSession(req, db);

  if (path.startsWith('/api/helper/')) {
    if (path.endsWith('/enter')) await limit(db,ip(req),'helper',30);
    return helperApi(path,method,db,req,await readJson(req),{json,fail,sha256,randomToken,normalizeCode});
  }

  // Дальше только для подключённых устройств
  const me = await auth(req, db);
  me.edition=edition;
  const kit={json,fail,sha256,randomCode,normalizeCode,formatCode};
  if (path==='/api/report-check' && method==='POST') {
    const {revision,pet}=await readJson(req);
    if (!validId(pet)||!Number.isSafeInteger(revision)) return fail(400,'bad_revision');
    const allowed=await db.prepare(OWNER+` AND j.rev=?5 AND EXISTS(SELECT 1 FROM items
      WHERE journal_id=?1 AND kind='pet' AND id=?6 AND deleted=0)`)
      .bind(me.journal_id,me.id,me.sessionHash,Date.now(),revision,pet).first();
    if (!allowed) return role(me)==='owner'?fail(409,'stale_report'):fail(403,'owner_required');
    return json({revision,pet,allowed:true});
  }
  if (path==='/api/helpers') return grantsApi(method,db,me,await readJson(req),kit);
  if (path.startsWith('/api/family')) {
    if (path.endsWith('/activate')) await limit(db,ip(req),'activate',12);
    return familyApi(path,method,db,me,await readJson(req),kit);
  }
  if (role(me)==='family' && (path==='/api/invites' || path==='/api/recovery' || path.startsWith('/api/devices/') || path==='/api/journal'))
    return fail(403,'owner_required');
  if (path === '/api/session' && method === 'GET') return json({ journalId: me.journal_id, deviceId: me.id, name: me.name, connectionId: me.connection_id,...access(me) });
  if (path === '/api/members' && method === 'GET') return json({ members: await members(db, me) });

  if (path === '/api/sync' && method === 'POST') {
    const body = await readJson(req);
    if (role(me)==='family' && (body.restore!==undefined || (Array.isArray(body.changes) && body.changes.some(c=>c?.kind==='pet'&&c.deleted))))
      return fail(403,'owner_required');
    if (edition<me.min_client || (!edition && role(me)==='family')) return fail(409,'update_required');
    if (!Array.isArray(body.changes) || !Number.isSafeInteger(body.since) || body.since < 0) throw new HttpError(400, 'bad_sync');
    const { since, changes, protocol = 1 } = body;
    if (protocol !== 1 && protocol !== 2) throw new HttpError(400, 'bad_protocol');
    if (changes.length > MAX_CHANGES) throw new HttpError(413, 'too_many_changes');
    const now = Date.now();
    let photos = 0;
    const keys = new Set(), ops = new Set();
    const clean = changes.map((change, index) => {
      try {
        if (change?.kind === 'pet' && change.data?.photo && ++photos > MAX_PHOTOS) throw new HttpError(413, 'too_many_photos');
        const c = cleanChange(change, now, protocol);
        const key = c.kind + ':' + c.id;
        if (keys.has(key) || (protocol === 2 && ops.has(c.op))) throw new HttpError(400, 'bad_change');
        keys.add(key);
        ops.add(c.op);
        return c;
      } catch (e) {
        if (e instanceof HttpError) e.index = index;
        throw e;
      }
    });
    // Объединение двух курсов — отдельная атомарная правка двух строк.
    // Прав на замену снимка или удаление карточки она не выдаёт.
    if (body.courseMerge !== undefined) {
      if (body.courseMerge!==true || protocol!==2 || clean.length!==2 || body.restore!==undefined ||
          clean.some(c=>c.kind!=='record') || clean.filter(c=>c.deleted).length!==1 ||
          changes.find(c=>!c.deleted)?.data?.type!=='course') throw new HttpError(400,'bad_merge');
    }
    if (body.restore !== undefined) {
      const plan = body.restore;
      if (protocol !== 2 || !object(plan) || !validId(plan.id) || !integer(plan.count, 1, 10000)
          || !integer(plan.start, 0, plan.count - 1) || !clean.length || plan.start + clean.length > plan.count)
        throw new HttpError(400, 'bad_restore');
      const result = await restoreItems(db, me, since, clean, plan);
      if (result.error) throw new HttpError(result.status, result.error);
      return json(result);
    }
    const receipt = body.restoreReceipt;
    if (receipt !== undefined && (protocol !== 2 || clean.length || !validId(receipt))) {
      throw new HttpError(400, 'bad_restore');
    }
    const check = body.checkOps;
    if (check !== undefined && (protocol !== 2 || clean.length || !Array.isArray(check)
        || check.length > 10000 || !check.every(validId) || new Set(check).size !== check.length)) {
      throw new HttpError(400, 'bad_sync');
    }
    const result = await syncItems(db, me, protocol, since, clean, receipt, check,body.courseMerge);
    if (result.error) throw new HttpError(result.status, result.error, result.index);
    const family=edition ? await overview(db,me):undefined;
    if (edition && !family) return fail(401,'session_revoked');
    return json({ ...result, me: { id: me.id, name: me.name },family });
  }

  if (path === '/api/invites' && method === 'POST') {
    const now = Date.now();
    await db.prepare('DELETE FROM invites WHERE expires_at <= ?').bind(now).run();
    const body=await readJson(req);
    const linked=body.participantId!==undefined;
    if (linked && (role(me)!=='owner' || !validId(body.participantId) || body.participantId===me.participant_id || body.sameParticipant || !Number.isSafeInteger(body.rightsRev)))
      return fail(400,'bad_member');
    const person=linked?body.participantId:body.sameParticipant===true?me.participant_id:null;
    const code = randomCode(10), expiresAt = now + INVITE_TTL;
    const issued = await memberWrite(db, me, `INSERT INTO invites (code_hash, journal_id, created_by, expires_at,participant_id)
      SELECT ?5, ?1, ?2, ?6,?7 WHERE (SELECT count(*) FROM invites WHERE journal_id = ?1 AND expires_at > ?4) < 20
      AND EXISTS(SELECT 1 FROM journals j WHERE j.id=?1 AND j.rights_rev=?8)
      AND (?7 IS NULL OR EXISTS(SELECT 1 FROM devices d JOIN sessions s ON s.device_id=d.id
        WHERE d.participant_id=?7 AND d.journal_id=?1 AND s.revoked_at IS NULL AND s.expires_at>?4))`,
      await sha256(code), expiresAt,person,linked?body.rightsRev:me.rights_rev);
    if (!issued.meta.changes) {
      const current=await overview(db,me);
      if(!current||current.rightsRev!==me.rights_rev||linked&&(
        current.rightsRev!==body.rightsRev||!(await members(db,me)).some(m=>m.participantId===person)))
        return fail(409,'rights_changed');
      throw new HttpError(429, 'too_many_invites');
    }
    return json({code:formatCode(code),expiresAt,role:linked?'family':person?role(me):me.owner_id?'family':'legacy'});
  }

  if (path === '/api/me' && method === 'POST') {
    const name = cleanName((await readJson(req)).name);
    await memberWrite(db, me, 'UPDATE devices SET name = ?5 WHERE id = ?2 AND journal_id = ?1', name);
    return json({ name, members: await members(db, { ...me, name }) });
  }

  if (path === '/api/leave' && method === 'POST') {
    await memberWrite(db, me, 'DELETE FROM devices WHERE id = ?2 AND journal_id = ?1');
    return json({ ok: true });
  }

  const devMatch = path.match(/^\/api\/devices\/([0-9a-f-]{36})$/);
  if (devMatch && method === 'DELETE') {
    if (devMatch[1] === me.id) throw new HttpError(400, 'use_leave');
    const r = await memberWrite(db, me, 'DELETE FROM devices WHERE id = ?5 AND journal_id = ?1', devMatch[1]);
    if (!r.meta.changes) throw new HttpError(404, 'no_device');
    return json({ members: await members(db, me) });
  }

  if (path === '/api/recovery' && method === 'POST') {
    const key = randomCode(20);
    const changed = await memberWrite(db, me, 'UPDATE journals SET recovery_hash = ?5 WHERE id = ?1', await sha256(key));
    if (!changed.meta.changes) throw new HttpError(403, 'owner_required');
    return json({ recoveryKey: formatCode(key) });
  }

  if (path === '/api/journal' && method === 'DELETE') {
    // Старые клиенты не присылали номер журнала. У новых подтверждение
    // относится только к той версии, которую видел участник при удалении.
    const revision = req.body ? (await readJson(req)).revision : null;
    if (revision !== null && !integer(revision, 0, Number.MAX_SAFE_INTEGER)) throw new HttpError(400, 'bad_revision');
    const result = await deleteJournal(db, me, revision);
    if (result.error) throw new HttpError(result.status, result.error);
    return json(result);
  }

  // ---------- Напоминания ----------
  if (path === '/api/push/subscribe' && method === 'POST') {
    const b = await readJson(req);
    const keys = b.keys || {};
    if (!okEndpoint(b.endpoint) || !okKey(keys.p256dh, 87, 88) || !okKey(keys.auth, 22, 24)) throw new HttpError(400, 'bad_subscription');
    if (Object.hasOwn(b, 'hideDetails') && typeof b.hideDetails !== 'boolean') throw new HttpError(400, 'bad_subscription');
    const hide = b.hideDetails === undefined ? null : Number(b.hideDetails);
    const hour = Number.isInteger(b.hour) && b.hour >= 0 && b.hour <= 23 ? b.hour : 10;
    const tz = okTz(b.tz) ? b.tz : 'Europe/Moscow';
    // У устройства одна подписка: прежнюю (если браузер выдал новый адрес) убираем.
    // last_day сохраняем, чтобы смена часа не прислала напоминания второй раз за день.
    // При повторе без изменений остаётся прежняя версия подписки. Чужой
    // адрес и отказ авторизации не должны менять ни режим, ни подписку.
    const now = Date.now(), generation = crypto.randomUUID();
    const changed = `EXISTS (SELECT 1 FROM push_subs WHERE device_id = ?1 AND journal_id = ?2
      AND endpoint = ?3 AND generation = ?4)`;
    const result = await db.batch([
      db.prepare(MEMBER_SESSION).bind(me.journal_id, me.id, me.sessionHash),
      ...resumeExpiredPush(db, me, b.endpoint, keys, hide, now, generation),
      db.prepare(`INSERT INTO push_subs (endpoint, device_id, journal_id, p256dh, auth, hour, tz, last_day, created_at, generation)
        SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7,
               COALESCE((SELECT MAX(last_day) FROM push_subs WHERE device_id = ?2), ''), ?8, ?9
        WHERE EXISTS (SELECT 1 FROM devices d JOIN sessions s ON s.device_id = d.id
          WHERE d.id = ?2 AND d.journal_id = ?3 AND s.token_hash = ?10
            AND s.revoked_at IS NULL AND s.expires_at > ?8)
        ON CONFLICT (endpoint) DO UPDATE SET p256dh = excluded.p256dh, auth = excluded.auth,
          hour = excluded.hour, tz = excluded.tz, generation = excluded.generation
        WHERE push_subs.device_id = excluded.device_id AND push_subs.journal_id = excluded.journal_id
          AND (push_subs.p256dh <> excluded.p256dh OR push_subs.auth <> excluded.auth
            OR push_subs.hour <> excluded.hour OR push_subs.tz <> excluded.tz
            OR EXISTS (SELECT 1 FROM devices WHERE id = ?2 AND hide_details <> ?11))`)
        .bind(b.endpoint, me.id, me.journal_id, keys.p256dh, keys.auth, hour, tz, now, generation, me.sessionHash, hide),
      db.prepare(`DELETE FROM push_subs WHERE device_id = ?1 AND journal_id = ?2 AND endpoint <> ?3 AND ${changed}`)
        .bind(me.id, me.journal_id, b.endpoint, generation),
      db.prepare(`UPDATE devices SET hide_details = ?5 WHERE id = ?1 AND journal_id = ?2
        AND hide_details <> ?5 AND ${changed}`).bind(me.id, me.journal_id, b.endpoint, generation, hide),
      db.prepare(CURRENT_PUSH + ' AND s.endpoint = ?3').bind(me.journal_id, me.id, b.endpoint)
    ]);
    requireMembership(result[0], now);
    const row = result.at(-1).results[0];
    if (!row) throw new HttpError(409, 'subscription_conflict');
    return json({ ok: true, hour: row.hour, tz: row.tz, hideDetails: !!row.hide_details });
  }

  if (['/api/push/timed','/api/push/birthday'].includes(path) && method==='POST') {
    const field=path.endsWith('/birthday')?'birthday_push':'timed_push';
    const {enabled}=await readJson(req);
    if (typeof enabled!=='boolean') throw new HttpError(400,'bad_choice');
    const changed=await memberWrite(db,me,`UPDATE devices SET ${field}=?5 WHERE journal_id=?1 AND id=?2
      AND (?5=0 OR EXISTS(SELECT 1 FROM push_subs WHERE journal_id=?1 AND device_id=?2))`,Number(enabled));
    if (!changed.meta.changes) throw new HttpError(409,'subscription_required');
    return json({enabled});
  }
  if (path === '/api/push/unsubscribe' && method === 'POST') {
    await memberWrite(db, me, 'DELETE FROM push_subs WHERE journal_id = ?1 AND device_id = ?2');
    return json({ ok: true });
  }

  if (path === '/api/push/test' && method === 'POST') {
    const sub = await db.prepare('SELECT * FROM push_subs WHERE device_id = ?').bind(me.id).first();
    if (!sub) throw new HttpError(404, 'no_subscription');
    await limit(db, me.id, 'push_test', 5);
    const status = await sendPush(sub, { title: 'Пробное уведомление', body: `Хвостик. Для напоминаний выбран час ${sub.hour}:00.`, tag: 'hvostik-test' }, env);
    if (status === 404 || status === 410) {
      await expiredSubscription(db, sub).run();
      throw new HttpError(410, 'subscription_gone');
    }
    if (status >= 300) throw new HttpError(502, 'push_failed');
    return json({ ok: true });
  }

  if (path === '/api/push/log' && method === 'GET') {
    return pushHistory(db, me,edition);
  }

  if (path === '/api/push/plan' && method === 'POST') {
    return savePlan(db, me, await readJson(req));
  }

  throw new HttpError(404, 'not_found');
}

// Браузер может удалить истёкшую cookie, сохранив PushSubscription. При
// повторном включении сверяем весь адрес, оба ключа, журнал и обе сессии
// внутри той же транзакции. Старый вход и его права не восстанавливаем.
function resumeExpiredPush(db, me, endpoint, keys, hide, now, generation) {
  const args = [endpoint, me.id, me.journal_id, keys.p256dh, keys.auth, now, me.sessionHash];
  const previous = `SELECT d.id FROM push_subs p JOIN devices d ON d.id = p.device_id
    WHERE p.endpoint = ?1 AND d.id <> ?2 AND p.journal_id = ?3 AND d.journal_id = ?3
      AND p.p256dh = ?4 AND p.auth = ?5
      AND (d.token_hash LIKE 'session:%' OR ?6 >= (SELECT legacy_until FROM session_migration WHERE id = 1))
      AND NOT EXISTS (SELECT 1 FROM sessions WHERE device_id = d.id AND revoked_at IS NULL AND expires_at > ?6)
      AND EXISTS (SELECT 1 FROM sessions s JOIN devices n ON s.device_id = n.id
        JOIN journals j ON j.id = n.journal_id WHERE n.id = ?2 AND n.journal_id = ?3
        AND s.token_hash = ?7 AND s.revoked_at IS NULL AND s.expires_at > ?6)`;
  return [
    db.prepare(`UPDATE devices SET hide_details = 1 WHERE id = ?2 AND journal_id = ?3
      AND hide_details = 0 AND ?8 IS NULL AND EXISTS (${previous} AND d.hide_details = 1)`)
      .bind(...args, hide),
    // Учитываем и попытку, при которой служба не вернула подтверждение.
    db.prepare(`UPDATE push_subs SET device_id = ?2, generation = ?8,
      last_day = MAX(last_day,
        COALESCE((SELECT MAX(last_day) FROM push_subs WHERE device_id = ?2), ''),
        COALESCE((SELECT MAX(day) FROM push_deliveries WHERE journal_id = ?3
          AND device_id = push_subs.device_id AND status <> 'retryable'), ''))
      WHERE endpoint = ?1 AND device_id = (${previous})`).bind(...args, generation)
  ];
}

async function savePlan(db, me, { revision, items }) {
  if (!integer(revision, 0, Number.MAX_SAFE_INTEGER)) throw new HttpError(400, 'bad_revision');
  if (!Array.isArray(items) || items.length > MAX_PLAN) throw new HttpError(400, 'bad_plan');
  const plan = items.map((it, index) => {
    if (!object(it) || !validDate(it.day) || !validId(it.petId)
      || !requiredText(40)(it.pet) || !requiredText(160)(it.text)) throw new HttpError(400, 'bad_plan', index);
    if (it.courseId!==undefined && !validId(it.courseId)) throw new HttpError(400,'bad_plan',index);
    return { day: it.day, petId: it.petId, pet: it.pet.trim(), text: it.text.trim(),...(it.courseId?{courseId:it.courseId}:{}) };
  });
  // Кличка — снимок для истории. Ссылку можно записать только на живого
  // питомца этого журнала. Проверка ревизии при записи защищает и от гонки с sync.
  const state = await db.prepare(`SELECT j.rev, EXISTS (
    SELECT 1 FROM json_each(?2) e LEFT JOIN items p
      ON p.journal_id = j.id AND p.kind = 'pet' AND p.id = json_extract(e.value, '$.petId') AND p.deleted = 0
    WHERE p.id IS NULL OR json_extract(p.data, '$.name') IS NOT json_extract(e.value, '$.pet')
  ) AS invalid FROM journals j WHERE j.id = ?1`).bind(me.journal_id, JSON.stringify(items)).first();
  if (!state) throw new HttpError(401, 'session_revoked');
  if (state.rev !== revision) throw new HttpError(409, 'stale_plan');
  if (state.invalid) throw new HttpError(400, 'bad_plan');
  const data = JSON.stringify(plan);
  const written = await memberWrite(db, me, `INSERT OR REPLACE INTO push_plans (journal_id, data, updated_at, revision)
    SELECT ?1, ?6, ?4, ?5 FROM journals WHERE id = ?1 AND rev = ?5
    AND NOT EXISTS (SELECT 1 FROM push_plans WHERE journal_id = ?1 AND data = ?6 AND revision = ?5)`, revision, data);
  if (!written.meta.changes) {
    const rev = await db.prepare('SELECT rev FROM journals WHERE id = ?').bind(me.journal_id).first('rev');
    if (rev !== revision) throw new HttpError(409, 'stale_plan');
  }
  return json({ ok: true, count: plan.length, revision });
}

// Прежний общий журнал нужен старым клиентам. В один и тот же день
// могла быть старая общая запись и новая попытка на другом устройстве.
const CURRENT_PUSH = `SELECT s.hour,s.tz,d.hide_details,d.timed_push,d.birthday_push FROM devices d
  LEFT JOIN push_subs s ON s.device_id = d.id AND s.journal_id = d.journal_id
  WHERE d.journal_id = ?1 AND d.id = ?2`;

async function pushHistory(db, me,edition) {
  const [access, history, attempts, current, timed] = await db.batch([
    db.prepare(MEMBER_SESSION).bind(me.journal_id, me.id, me.sessionHash),
    db.prepare('SELECT day, items, sent_at FROM push_log WHERE journal_id = ? ORDER BY day DESC LIMIT 90')
      .bind(me.journal_id),
    db.prepare(`SELECT a.*, d.name FROM push_deliveries a
      LEFT JOIN devices d ON d.id = a.device_id AND d.journal_id = a.journal_id
      WHERE a.journal_id = ? ORDER BY (a.device_id = ?) DESC, a.last_attempt_at DESC, a.device_id LIMIT ?`)
      .bind(me.journal_id, me.id, MAX_DELIVERIES + 1),
    db.prepare(CURRENT_PUSH).bind(me.journal_id, me.id),timedHistory(db,me.journal_id,me.id)
  ]);
  requireMembership(access, Date.now());
  const log = history.results.map(r => ({ day: r.day, items: JSON.parse(r.items), sentAt: r.sent_at }));
  const rows = attempts.results.slice(0, MAX_DELIVERIES);
  const coveredDays = history.results.filter(r => rows.some(a =>
    a.day === r.day && a.status === 'accepted' && a.last_attempt_at === r.sent_at && a.items === r.items
  )).map(r => r.day);
  const deliveries = rows.map(a => ({
    day: a.day, deviceId: a.device_id, deviceName: a.name, me: a.device_id === me.id,
    status: a.status, attempts: a.attempts, lastAttemptAt: a.last_attempt_at,
    lastAttemptHour: a.last_attempt_hour, hour: a.hour, tz: a.tz, items: JSON.parse(a.items)
  })).sort((a, b) => b.lastAttemptAt - a.lastAttemptAt);
  const { hour, tz, hide_details } = current.results[0];
  const subscription = hour == null ? null : { hour, tz };
  return json({ log, deliveries, coveredDays, subscription,
    ...(edition>=3?{birthdayEnabled:!!(subscription&&current.results[0].birthday_push),timedEnabled:!!(subscription && current.results[0].timed_push),
    timed:timed.results.slice(0,180).map(r=>({...r,me:r.deviceId===me.id})),timedLimited:timed.results.length>180}:{}), hideDetails: subscription || hide_details ? !!hide_details : undefined,
    truncated: attempts.results.length > MAX_DELIVERIES });
}

// ---------- Рассылка напоминаний (раз в час) ----------
// Проверка актуальности и захват попытки выполняются одним оператором.
// Пока другое устройство ждало ответа, план или доступ могли измениться.
async function claimReminder(db, s, day, hour, at, items) {
  return db.prepare(`INSERT INTO push_deliveries
      (journal_id, device_id, day, attempts, last_attempt_at, last_attempt_hour, hour, tz, items, status)
    SELECT s.journal_id, s.device_id, ?3, 1, ?4, ?5, s.hour, s.tz, ?6, 'unknown'
    FROM push_subs s JOIN devices d ON d.id = s.device_id AND d.journal_id = s.journal_id
      JOIN journals j ON j.id = s.journal_id JOIN push_plans p ON p.journal_id = j.id
    WHERE s.journal_id = ?1 AND s.device_id = ?2 AND s.last_day <> ?3
      AND d.legacy_push_day IS NOT ?3
      AND s.endpoint = ?7 AND s.generation = ?8 AND s.hour = ?9 AND s.tz = ?10
      AND s.p256dh = ?11 AND s.auth = ?12 AND p.data = ?13
      AND p.revision = j.rev AND d.hide_details = ?14 AND j.rev=?15 AND d.timed_push=?16 AND d.birthday_push=?17
      AND EXISTS (SELECT 1 FROM sessions WHERE device_id = d.id AND revoked_at IS NULL AND expires_at > ?4)
    ON CONFLICT (journal_id, device_id, day) DO UPDATE SET
      attempts = attempts + 1, status = 'unknown', items = excluded.items,
      last_attempt_at = excluded.last_attempt_at, last_attempt_hour = excluded.last_attempt_hour,
      hour = excluded.hour, tz = excluded.tz
    WHERE status = 'retryable' AND attempts < 3
      AND last_attempt_hour < excluded.last_attempt_hour AND last_attempt_at < excluded.last_attempt_at
    RETURNING attempts`)
    .bind(s.journal_id, s.device_id, day, at, hour, items, s.endpoint, s.generation,
      s.hour, s.tz, s.p256dh, s.auth, s.plan, s.hide_details,s.planRev,s.timed_push,s.birthday_push).first('attempts');
}

function deliveryStatus(code, attempts, hour, start) {
  if (!integer(code, 200, 599)) return 'unknown';
  if (code < 300) return 'accepted';
  if (code === 404 || code === 410) return 'expired';
  if ([429, 500, 502, 503, 504].includes(code) && attempts < 3 && hour < Math.min(start + 2, 23)) return 'retryable';
  return 'failed';
}

function expiredSubscription(db, s) {
  return db.prepare(`DELETE FROM push_subs WHERE endpoint = ? AND device_id = ? AND journal_id = ?
    AND generation = ? AND p256dh = ? AND auth = ?`)
    .bind(s.endpoint, s.device_id, s.journal_id, s.generation, s.p256dh, s.auth);
}

async function finishReminder(db, s, day, at, status) {
  const key = [s.journal_id, s.device_id, day, at];
  const statements = [db.prepare(`UPDATE push_deliveries SET status = ?5
    WHERE journal_id = ?1 AND device_id = ?2 AND day = ?3 AND last_attempt_at = ?4 AND status = 'unknown'`)
    .bind(...key, status)];
  if (status === 'accepted') {
    // Удалённый за время отправки журнал не должен появиться вновь.
    statements.push(db.prepare(`INSERT OR IGNORE INTO push_log (journal_id, day, items, sent_at)
      SELECT journal_id, day, items, last_attempt_at FROM push_deliveries
      WHERE journal_id = ?1 AND device_id = ?2 AND day = ?3 AND last_attempt_at = ?4 AND status = 'accepted'`)
      .bind(...key));
    statements.push(db.prepare(`UPDATE push_subs SET last_day = ?3
      WHERE journal_id = ?1 AND device_id = ?2 AND last_day < ?3`).bind(s.journal_id, s.device_id, day));
  } else if (status === 'expired') statements.push(expiredSubscription(db, s));
  await db.batch(statements);
}

export async function sendReminders(env, now, deliver = sendPush) {
  const db = env.DB, time = now?.getTime() ?? Date.now();
  await db.prepare('DELETE FROM timed_attempts WHERE tried_at < ?').bind(time - 90 * DAY).run();
  await db.prepare('UPDATE helper_grants SET code_hash=NULL,session_hash=NULL WHERE ends<=? AND (code_hash IS NOT NULL OR session_hash IS NOT NULL)').bind(time).run();
  await db.prepare('UPDATE helper_grants SET code_hash=NULL WHERE expires<=? AND code_hash IS NOT NULL').bind(time).run();
  await db.prepare('DELETE FROM push_log WHERE sent_at < ?').bind(time - 90 * DAY).run();
  await db.prepare('DELETE FROM push_deliveries WHERE last_attempt_at < ?').bind(time - 90 * DAY).run();
  await db.prepare('DELETE FROM attempts WHERE ts < ?').bind(time - DAY).run();
  await db.prepare('DELETE FROM pending_joins WHERE expires_at <= ?').bind(time).run();
  await db.prepare('DELETE FROM sessions WHERE expires_at < ?').bind(time - 30 * DAY).run();
  await db.prepare('UPDATE sessions SET legacy_envelope = NULL WHERE legacy_envelope IS NOT NULL AND ? >= (SELECT legacy_until FROM session_migration WHERE id = 1)').bind(time).run();
  const subs = (await db.prepare(`SELECT s.*, p.data AS plan,p.revision AS planRev, d.hide_details, d.timed_push,d.birthday_push FROM push_subs s
    JOIN devices d ON d.id = s.device_id AND d.journal_id = s.journal_id
    JOIN push_plans p ON p.journal_id = s.journal_id`).all()).results;
  for (const s of subs) {
    try {
      const current = now ?? new Date(), at = current.getTime();
      const { day, hour } = localTime(current, s.tz);
      if (s.last_day === day || hour < s.hour || hour > s.hour + 2) continue;
      const items = (await separateDaily(db,s,JSON.parse(s.plan).filter(it => it.day === day),at))
        .map(({ petId, pet, text }) => ({ petId, pet, text }));
      if (s.birthday_push) {
        const pets=await db.prepare(`SELECT id,json_extract(data,'$.name') AS name,json_extract(data,'$.birth') AS birth,
          json_extract(data,'$.ext.leap') AS leap FROM items WHERE journal_id=?1 AND kind='pet' AND deleted=0
          AND substr(json_extract(data,'$.birth'),6) IN (?2,'02-29')`).bind(s.journal_id,day.slice(5)).all();
        for(const pet of pets.results) {
          const note=birthdayNote({...pet,ext:{leap:pet.leap}},day);
          if(note) items.push({petId:note.petId,pet:note.pet,text:note.text});
        }
      }
      if (!items.length) continue;
      const attempts = await claimReminder(db, s, day, hour, at, JSON.stringify(items));
      if (!attempts) continue;
      // Транспорту не нужен план семьи. Подробный снимок остаётся только
      // в журнале, даже если на экране блокировки выбран нейтральный текст.
      const { plan,planRev,birthday_push,timed_push, ...subscription } = s;
      const code = await deliver(subscription, reminderMessage(items, day, s.hide_details), env);
      const status = deliveryStatus(code, attempts, hour, s.hour);
      if (status !== 'unknown') await finishReminder(db, s, day, at, status);
      if (status !== 'accepted') securityEvent('push_scheduled', 'push_failed');
    } catch {
      // При потере ответа или сбое записи оставляем попытку неподтверждённой.
      securityEvent('push_scheduled', 'push_failed');
    }
  }
}

// Одно дело — кличка в заголовке; несколько — списком.
// Название приложения в заголовок не ставим: iPhone сам подписывает «from Хвостик».
function reminderMessage(items, day, hideDetails) {
  if (hideDetails) return { title: 'Напоминание', body: 'Подробности в приложении.', tag: 'hvostik-' + day };
  const target=items[0].petId && items.every(i=>i.petId===items[0].petId) ? {petId:items[0].petId} : {};
  if (items.length === 1) return { title: items[0].pet, body: items[0].text, tag: 'hvostik-' + day, ...target };
  const lines = items.slice(0, 4).map(it => `${it.pet}: ${it.text}`);
  if (items.length > 4) lines.push(`И ещё ${items.length - 4}`);
  return { title: `Дела на сегодня: ${items.length}`, body: lines.join('\n'), tag: 'hvostik-' + day, ...target };
}

// Дата и час в часовом поясе устройства
function localTime(date, tz) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' })
    .formatToParts(date).map(p => [p.type, p.value]));
  return { day: `${parts.year}-${parts.month}-${parts.day}`, hour: Number(parts.hour) };
}
function okTz(tz) {
  if (typeof tz !== 'string' || tz.length > 60) return false;
  try { new Intl.DateTimeFormat('en', { timeZone: tz }); return true; } catch { return false; }
}
const okKey = (v, min, max) => typeof v === 'string' && v.length >= min && v.length <= max && /^[A-Za-z0-9_-]+=*$/.test(v);

// ---------- Проверки ----------
function sessionToken(req) {
  const cookies = req.headers.get('cookie') || '';
  return cookies.match(/(?:^|;\s*)__Host-hvostik=([A-Za-z0-9_-]{43})(?:;|$)/)?.[1];
}

async function previousHash(req) {
  const token = sessionToken(req);
  return token ? sha256(token) : null;
}

function replaceSession(db, hash, deviceId, now) {
  if (!hash) return [];
  return [
    db.prepare(`DELETE FROM pending_joins WHERE token_hash = ?1
      AND EXISTS (SELECT 1 FROM devices WHERE id = ?2)`).bind(hash, deviceId),
    // У истёкшего входа в этот же журнал рассылка уже остановлена.
    // Сохраняем сведения до явного включения с тем же адресом и ключами.
    db.prepare(`DELETE FROM push_subs WHERE device_id = (
      SELECT device_id FROM sessions WHERE token_hash = ?1 AND revoked_at IS NULL
    ) AND EXISTS (SELECT 1 FROM devices WHERE id = ?2)
      AND (journal_id <> (SELECT journal_id FROM devices WHERE id = ?2)
        OR (SELECT expires_at FROM sessions WHERE token_hash = ?1) > ?3)`).bind(hash, deviceId, now),
    db.prepare(`UPDATE devices SET token_hash = 'session:' || ?1
      WHERE id = (SELECT device_id FROM sessions WHERE token_hash = ?1 AND legacy_envelope IS NOT NULL)
      AND EXISTS (SELECT 1 FROM devices WHERE id = ?2)`).bind(hash, deviceId),
    db.prepare(`UPDATE sessions SET revoked_at = ?1, legacy_envelope = NULL
      WHERE token_hash = ?2 AND revoked_at IS NULL AND expires_at > ?1
      AND EXISTS (SELECT 1 FROM devices WHERE id = ?3)`).bind(now, hash, deviceId)
  ];
}

// Между начальной проверкой запроса и записью участника могли отключить.
// Повторяем проверку в том же снимке базы, что и изменение прав семьи.
const MEMBER_SESSION = `SELECT s.expires_at FROM sessions s JOIN devices d ON d.id = s.device_id
  JOIN journals j ON j.id = d.journal_id
  WHERE j.id = ?1 AND d.id = ?2 AND s.token_hash = ?3 AND s.revoked_at IS NULL`;
function requireMembership(check, now) {
  if (!check.results.length) throw new HttpError(401, 'session_revoked');
  if (check.results[0].expires_at <= now) throw new HttpError(401, 'session_expired');
}
async function memberWrite(db, me, query, ...values) {
  const identity = [me.journal_id, me.id, me.sessionHash], now = Date.now();
  const [check, written] = await db.batch([
    db.prepare(MEMBER_SESSION).bind(...identity),
    db.prepare(query + ' AND EXISTS (SELECT 1 FROM (' + MEMBER_SESSION + ') WHERE expires_at > ?4)'
      + (/^INSERT INTO invites|^UPDATE journals SET recovery_hash|^DELETE FROM devices WHERE id = \?5/.test(query) ?
        ' AND EXISTS(SELECT 1 FROM journals j JOIN devices d ON d.journal_id=j.id WHERE j.id=?1 AND d.id=?2 AND (j.owner_id IS NULL OR j.owner_id=d.participant_id))':'') )
      .bind(...identity, now, ...values)
  ]);
  requireMembership(check, now);
  return written;
}

function checkDevice(req, deviceId) {
  const expectedDevice = req.headers.get('x-hvostik-device');
  if ((expectedDevice !== null || !['GET', 'HEAD', 'OPTIONS'].includes(req.method)) && expectedDevice !== deviceId) {
    throw new HttpError(409, 'session_changed');
  }
}

// Два одновременных запроса с одной cookie видят одну сессию. Если ожидание
// успели отменить, SELECT внутри batch уже не вернёт строку для вставки.
async function confirmJoin(req, db, hash) {
  const pending = await db.prepare('SELECT device_id, previous_hash, expires_at FROM pending_joins WHERE token_hash = ?')
    .bind(hash).first();
  if (!pending) return;
  checkDevice(req, pending.device_id);
  const now = Date.now();
  if (pending.expires_at <= now) throw new HttpError(401, 'session_expired');
  await db.batch([
    db.prepare(`INSERT INTO devices (id, journal_id, token_hash, name, created_at, last_seen,participant_id)
      SELECT p.device_id, p.journal_id, 'session:' || p.token_hash, p.name, p.created_at, ?2,coalesce(p.participant_id,p.device_id)
      FROM pending_joins p JOIN journals j ON j.id = p.journal_id
      WHERE p.token_hash = ?1 AND p.expires_at > ?2`).bind(hash, now),
    db.prepare(`INSERT INTO sessions (token_hash, device_id, expires_at, connection_id)
      SELECT p.token_hash, p.device_id, p.created_at + ?2, p.connection_id
      FROM pending_joins p JOIN devices d ON d.id = p.device_id WHERE p.token_hash = ?1`).bind(hash, SESSION_TTL),
    ...replaceSession(db, pending.previous_hash, pending.device_id, now),
    db.prepare('DELETE FROM pending_joins WHERE token_hash = ?').bind(hash)
  ]);
}

async function auth(req, db) {
  const token = sessionToken(req);
  if (!token) throw new HttpError(401, 'session_required');
  const hash = await sha256(token);
  const read = db.prepare(`SELECT d.id, d.journal_id, d.name, d.last_seen,d.participant_id,j.owner_id,j.rights_rev,j.proposed_owner,j.min_client, s.device_id AS session_device_id, s.connection_id,
      j.id AS journal_exists, s.expires_at, s.revoked_at, s.legacy_envelope IS NOT NULL AS pending
    FROM sessions s LEFT JOIN devices d ON d.id = s.device_id LEFT JOIN journals j ON j.id = d.journal_id
    WHERE s.token_hash = ?`).bind(hash);
  let me = await read.first();
  if (!me) {
    await confirmJoin(req, db, hash);
    me = await read.first();
  }
  if (!me) throw new HttpError(401, 'session_required');
  checkDevice(req, me.session_device_id);
  if (me.revoked_at !== null || !me.journal_exists) throw new HttpError(401, 'session_revoked');
  const now = Date.now();
  if (me.expires_at <= now) throw new HttpError(401, 'session_expired');
  // Первый запрос с cookie подтверждает доставку. Только теперь закрываем повтор обмена.
  if (me.pending) await db.batch([
    db.prepare(`UPDATE devices SET token_hash = 'session:' || ? WHERE id = ?`).bind(hash, me.id),
    db.prepare('UPDATE sessions SET legacy_envelope = NULL WHERE token_hash = ?').bind(hash)
  ]);
  if (now - me.last_seen > 60e3) await db.prepare('UPDATE devices SET last_seen = ? WHERE id = ?').bind(now, me.id).run();
  return { ...me, sessionHash: hash };
}

async function migrationKey(legacyToken) {
  const bytes = new TextEncoder().encode(`hvostik pending session v1:${legacyToken}`);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return crypto.subtle.importKey('raw', digest, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

async function exchangeSession(req, db) {
  const now = Date.now();
  const gate = await db.prepare('SELECT legacy_until FROM session_migration WHERE id = 1').first();
  if (!gate || now >= gate.legacy_until) throw new HttpError(401, 'legacy_closed');
  await limit(db, ip(req), 'exchange', 60);
  const legacyToken = req.headers.get('authorization')?.match(/^Bearer ([A-Za-z0-9_-]{43})$/)?.[1];
  if (!legacyToken) throw new HttpError(401, 'legacy_invalid');
  const legacyHash = await sha256(legacyToken);
  const token = randomToken();
  const key = await migrationKey(legacyToken);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(token)));
  const envelope = btoa(String.fromCharCode(...iv, ...encrypted));
  const [, selected] = await db.batch([
    db.prepare(`INSERT INTO sessions (token_hash, device_id, expires_at, legacy_envelope)
      SELECT ?, d.id, ?, ? FROM devices d JOIN journals j ON j.id = d.journal_id WHERE d.token_hash = ?
      ON CONFLICT (device_id) WHERE legacy_envelope IS NOT NULL DO NOTHING`)
      .bind(await sha256(token), now + SESSION_TTL, envelope, legacyHash),
    db.prepare(`SELECT d.id, d.journal_id, d.name, s.legacy_envelope, s.expires_at
      FROM devices d JOIN sessions s ON s.device_id = d.id JOIN journals j ON j.id = d.journal_id
      WHERE d.token_hash = ? AND s.legacy_envelope IS NOT NULL AND s.revoked_at IS NULL`).bind(legacyHash)
  ]);
  const session = selected.results[0];
  if (!session) throw new HttpError(401, 'legacy_invalid');
  const pending = Uint8Array.from(atob(session.legacy_envelope), char => char.charCodeAt(0));
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: pending.subarray(0, 12) }, key, pending.subarray(12));
  return sessionJson({ ok: true, journalId: session.journal_id, deviceId: session.id, name: session.name },
    new TextDecoder().decode(plain), Math.floor((session.expires_at - now) / 1000));
}

async function members(db, me) {
  const now = Date.now();
  const [access, rows] = await db.batch([
    db.prepare(MEMBER_SESSION).bind(me.journal_id, me.id, me.sessionHash),
    db.prepare(MEMBER_LIST).bind(me.journal_id, now)
  ]);
  requireMembership(access, now);
  return memberRows(rows.results, me);
}

async function readJson(req) {
  const maxBytes = 1_000_000;
  if (Number(req.headers.get('content-length')) > maxBytes) throw new HttpError(413, 'too_big');
  if (!req.body) return {};
  const reader = req.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let bytes = 0;
  const chunks = [];
  try {
    for (let part = await reader.read(); !part.done; part = await reader.read()) {
      bytes += part.value.byteLength;
      if (bytes > maxBytes) throw new HttpError(413, 'too_big');
      chunks.push(decoder.decode(part.value, { stream: true }));
    }
    chunks.push(decoder.decode());
    const text = chunks.join('');
    const data = text ? JSON.parse(text) : {};
    if (!object(data)) throw new HttpError(400, 'bad_json');
    return data;
  } catch (error) {
    void reader.cancel().catch(() => {});
    if (error instanceof HttpError) throw error;
    throw new HttpError(400, 'bad_json');
  } finally {
    reader.releaseLock();
  }
}

function cleanName(v) {
  const name = typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, 30) : '';
  if (!name) throw new HttpError(400, 'bad_name');
  return name;
}

const object = value => Boolean(value && typeof value === 'object' && !Array.isArray(value));
const validId = value => typeof value === 'string' && /^[A-Za-z0-9-]{1,64}$/.test(value);
const integer = (value, min, max) => Number.isSafeInteger(value) && value >= min && value <= max;
const textField = max => value => typeof value === 'string' && value.length <= max;
const requiredText = max => value => textField(max)(value) && value.trim().length > 0;
const enumField = (...allowed) => value => allowed.includes(value);
const integerField = (min, max) => value => integer(value, min, max);
const validDate = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
  && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
const optionalDate = value => value === '' || validDate(value);
const validSeason = value => {
  if (value === '') return true;
  const season = typeof value === 'string' && /^(0?[1-9]|1[0-2])-(0?[1-9]|1[0-2])$/.exec(value);
  return Boolean(season && Number(season[1]) !== Number(season[2]));
};
const petFields = {
  name: requiredText(40), kind: enumField('dog', 'cat', 'other'), breed: textField(60),
  birth: optionalDate, color: integerField(0, 4), photo: validPhoto, chip: textField(40),
  sterile: enumField('', 'yes', 'no'), allergy: textField(200)
};
const recordFields = {
  pet: validId, type: enumField('treatment', 'vaccine', 'visit', 'groom', 'course','observation',...Object.keys(careTypes)),
  title: requiredText(80), date: validDate, months: integerField(0, 36), repDays: integerField(0, 730),
  note: textField(300), concl: textField(1500), meds: textField(1500), nextDate: optionalDate,
  season: validSeason, cost: value => Number.isFinite(value) && value >= 0 && value <= 1e7,
  by: textField(30), snooze: value => value === null || optionalDate(value)
};
const weightFields = {
  pet: validId, date: validDate, kg: value => Number.isFinite(value) && value > 0 && value < 200
};
const DATA_FIELDS = { pet: petFields, record: recordFields, weight: weightFields };
const REQUIRED_FIELDS = { pet: ['name'], record: ['pet', 'type', 'title', 'date'], weight: ['pet', 'date', 'kg'] };

const MAX_EVENTS = 2500;
const MAX_TIME = 8_640_000_000_000_000; // предел Date в миллисекундах

function cleanChange(c, now, protocol) {
  // В протоколе 2 часы телефона не определяют порядок записи.
  const v2 = protocol === 2;
  const minTime = v2 ? 0 : Date.UTC(2020, 0, 1);
  const maxTime = v2 ? MAX_TIME : now + 5 * 60e3;
  const allowed = ['kind', 'id', 'ts', 'deleted', 'data'];
  if (v2) allowed.push('base', 'op');
  if (!object(c) || !KINDS.has(c.kind) || !validId(c.id) || !integer(c.ts, minTime, maxTime)
    || ('deleted' in c && typeof c.deleted !== 'boolean')
    || (v2 && (!integer(c.base, 0, Number.MAX_SAFE_INTEGER) || !validId(c.op)))
    || Object.keys(c).some(key => !allowed.includes(key))) throw new HttpError(400, 'bad_change');
  const entry = { kind: c.kind, id: c.id, ts: c.ts, base: c.base, op: c.op ?? null };
  if (c.deleted) {
    if (c.data !== undefined && c.data !== null) throw new HttpError(400, 'bad_change');
    return { ...entry, data: null, deleted: true };
  }
  if (!object(c.data) || c.data.id !== c.id) throw new HttpError(400, 'bad_change');
  const fields = { ...DATA_FIELDS[c.kind], id: validId, ts: value => value === c.ts };
  if (v2) fields.ext = () => validDetails(c.kind, c.data);
  if (v2 && (c.kind === 'record' || c.kind === 'weight')) {
    fields.entryTag = validId;
    fields.separateFrom = ids => Array.isArray(ids) && ids.length <= 64 && ids.every(validId);
    if (c.kind === 'weight') fields.by = textField(30);
  }
  if (c.kind === 'record') {
    fields.created = value => value === 0 || integer(value, minTime, maxTime);
    if (v2) {
      fields.sourceId = validId;
      fields.events = events => validEvents(events, c.data.type === 'course') && validEventLinks(events);
    }
    if (c.data.type === 'course') {
      const hasEvents = v2 && Array.isArray(c.data.events);
      fields.days = integerField(1, 120);
      fields.perDay = integerField(1, 6);
      fields.stopped = optionalDate;
      fields.marks = marks => object(marks) && Object.keys(marks).length <= (hasEvents ? MAX_EVENTS : 150)
        && Object.entries(marks).every(([day, count]) => validDate(day) && integer(count, 1, hasEvents ? MAX_EVENTS : c.data.perDay ?? 1));
    }
  }
  if (REQUIRED_FIELDS[c.kind].some(key => !Object.hasOwn(c.data, key))
    || Object.entries(c.data).some(([key, value]) => !Object.hasOwn(fields, key) || !fields[key](value))) {
    throw new HttpError(400, 'bad_change');
  }
  if (c.kind==='record' && (c.data.type==='observation'||Object.hasOwn(careTypes,c.data.type)) && (!v2 || !validDetails(c.kind,c.data))) throw new HttpError(400,'bad_change');
  if (c.data.events && c.data.type === 'course' && !equivalent(c.data.marks, courseState(c.data).marks)) {
    throw new HttpError(400, 'bad_change');
  }
  const data = JSON.stringify(c.data);
  const limit = c.kind === 'pet' ? MAX_PET_DATA : c.data.events || c.data.ext?.moves || c.data.ext?.slots || c.data.type==='trip' ? MAX_EVENT_DATA : MAX_DATA;
  if (new TextEncoder().encode(data).length > limit) throw new HttpError(413, 'item_too_big');
  return { ...entry, data, deleted: false };
}

// Проверяем фактический формат и декодируем JPEG в заданных пределах.
function validPhoto(photo) {
  if (photo === '') return true;
  if (typeof photo !== 'string' || photo.length > 240000
    || !/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(photo)) return false;
  const encoded = photo.slice('data:image/jpeg;base64,'.length);
  if (encoded.length % 4 !== 0) return false;
  const raw = atob(encoded);
  if (btoa(raw) !== encoded || !raw.startsWith('\xff\xd8') || !raw.endsWith('\xff\xd9')) return false;
  try {
    const bytes = Uint8Array.from(raw, char => char.charCodeAt(0));
    const image = decodeJpeg(bytes, {
      tolerantDecoding: false,
      allowTruncated: false,
      maxResolutionInMP: 0.64,
      maxMemoryUsageInMB: 16,
      formatAsRGBA: false,
    });
    return image.width === image.height && integer(image.width, 1, 800);
  } catch {
    return false;
  }
}

const ip = req => req.headers.get('cf-connecting-ip') || 'local';

// Единый атомарный допуск, включая успешные запросы и последующие ошибки.
async function limit(db, scope, kind, max) {
  const now = Date.now();
  const admitted = await db.prepare(`INSERT INTO attempts (ip, kind, ts)
    SELECT ?1, ?2, ?3 WHERE (SELECT COUNT(*) FROM attempts WHERE ip = ?1 AND kind = ?2 AND ts > ?4) < ?5`)
    .bind(scope, kind, now, now - 3600e3, max).run();
  if (!admitted.meta.changes) throw new HttpError(429, 'slow_down');
}

// ---------- Ключи и коды ----------
function randomToken() {
  const b = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function randomCode(len) {
  let out = '';
  while (out.length < len) {
    for (const v of crypto.getRandomValues(new Uint8Array(len * 2))) {
      if (v < 248) out += CODE_ALPHABET[v % 31]; // 248 = 8 × 31: все символы равновероятны
      if (out.length === len) break;
    }
  }
  return out;
}
const formatCode = c => c.match(/.{1,5}/g).join('-');
const normalizeCode = v => (typeof v === 'string' ? v.toUpperCase().replace(/[^0-9A-Z]/g, '') : '').slice(0, 40);
async function sha256(s) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map(x => x.toString(16).padStart(2, '0')).join('');
}
