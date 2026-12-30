import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import worker, { sendReminders } from '../src/worker.js';
import { localDB, seedEarlierFamily, finishMigrations } from './local-db.mjs';

const origin = 'https://journal.test';
const date = '2027-01-08';
const at = (hour, day = date) => new Date(day + 'T' + hour + ':00Z');
const sub = (label, extra) => ({
  endpoint: 'https://synthetic.push.apple.com/' + label,
  keys: { p256dh: 'x'.repeat(87), auth: 'y'.repeat(22) }, hour: 10, tz: 'UTC', ...extra
});
const pet = { kind: 'pet', id: 'p', data: { id: 'p', name: 'Тестик', ts: 1 }, ts: 1, base: 0, op: 'copy-once' };
const item = (day, n) => ({ day, petId: 'p', pet: pet.data.name, text: 'Метка-' + n });

async function fixture(t, earlier = false) {
  const { db, DB } = localDB({ through: earlier ? 6 : Infinity });
  t.after(() => db.close());
  t.mock.timers.enable({ apis: ['Date'], now: +at('09:00') });
  const network = t.mock.method(globalThis, 'fetch', () => { throw new Error('Без сети'); });
  t.after(() => assert.equal(network.mock.callCount(), 0));
  async function api(session, path, body, method = body === undefined ? 'GET' : 'POST', extra = {}) {
    const headers = { origin, 'x-hvostik-client':'3', ...extra };
    if (session?.cookie) headers.cookie = session.cookie;
    if (session?.deviceId) headers['x-hvostik-device'] = session.deviceId;
    const response = await worker.fetch(new Request(origin + '/api/' + path,
      { method, headers, body: JSON.stringify(body) }), { DB });
    const data = await response.json();
    if (response.headers.has('set-cookie')) data.cookie = response.headers.get('set-cookie').split(';')[0];
    return { status: response.status, ...data };
  }
  const pair = earlier ? seedEarlierFamily(db) : null;
  const a = pair?.a ?? await api(null, 'journal', { name: 'А' });
  const invite = async (owner = a) => (await api(owner, 'invites', {})).code;
  const join = (code, extra, prior = null) => api(prior, 'join', { name: 'Б', code, ...extra });
  const sync = (session, changes = []) => api(session, 'sync', { protocol: 2, since: 0, changes });
  const count = table => db.prepare('SELECT count(*) n FROM ' + table).get().n;
  const active = () => db.prepare('SELECT count(*) n FROM sessions WHERE revoked_at IS NULL AND expires_at > ?')
    .get(Date.now()).n;
  const connect = (session, label, extra) => api(session, 'push/subscribe', sub(label, extra));
  const log = session => api(session, 'push/log');
  const run = (time, deliver) => sendReminders({ DB }, time, deliver);
  return { db, DB, a, b: pair?.b, api, invite, join, sync, count, active, connect, log, run };
}

test('П1. Ответ целиком потерян. Код погашен, устройства и сессии нет, второй код даёт ровно одного нового участника', async t => {
  const { a, api, invite, join, sync, count, active, run } = await fixture(t);
  const code = await invite();
  const lost = await join(code, { connectionId: 'lost' });
  assert.equal(lost.status, 200);
  assert.deepEqual(await join(code), { status: 404, error: 'bad_code' });
  assert.deepEqual([count('invites'), count('pending_joins'), count('devices'), count('sessions'), active()], [0, 1, 1, 1, 1]);
  assert.equal((await api(a, 'members')).members.length, 1);
  assert.equal((await sync(a)).members.length, 1);
  const b = await join(await invite(), { connectionId: 'second' });
  assert.deepEqual(await api({ ...b, deviceId: a.deviceId }, 'session'), { status: 409, error: 'session_changed' });
  assert.equal(active(), 1);
  const [session, exchange] = await Promise.all([api({ cookie: b.cookie }, 'session'), sync(b)]);
  assert.equal(session.connectionId, 'second');
  assert.equal(exchange.members.length, 2);
  const list = (await api(a, 'members')).members;
  assert.deepEqual(list, (await sync(a)).members);
  assert.deepEqual(list.map(m => [m.id, m.me]), [[a.deviceId, true], [b.deviceId, false]]);
  assert.deepEqual([count('devices'), count('sessions'), active()], [2, 2, 2]);
  t.mock.timers.tick(15 * 60_000);
  assert.deepEqual(await api(lost, 'session'), { status: 401, error: 'session_expired' });
  await run(new Date(Date.now()), () => assert.fail('Нет подписок'));
  assert.equal(count('pending_joins'), 0);
  assert.equal((await api(lost, 'session')).status, 401);
  assert.equal(active(), 2);
  const expired = await invite();
  t.mock.timers.tick(7 * 864e5);
  assert.deepEqual(await join(expired), { status: 404, error: 'bad_code' });
  assert.deepEqual([count('pending_joins'), count('devices'), active()], [0, 2, 2]);
});

test('П1. Сбой подтверждения не меняет прежний доступ и подписку. Повтор с новой cookie завершает одну замену', async t => {
  const { db, a, api, invite, join, count, connect, active } = await fixture(t);
  await connect(a, 'a', { hideDetails: true });
  const code = await invite();
  assert.equal((await join(code, { connectionId: 2 }, a)).error, 'bad_connection');
  assert.equal(count('invites'), 1);
  const b = await join(code, { connectionId: 'join-b' }, a);
  db.exec("CREATE TRIGGER stop_join BEFORE INSERT ON sessions BEGIN SELECT RAISE(ABORT,'test'); END");
  assert.equal((await api(b, 'session')).status, 500);
  assert.equal((await api(a, 'session')).status, 200);
  assert.deepEqual([count('pending_joins'), count('devices'), count('push_subs'), active()], [1, 1, 1, 1]);
  db.exec('DROP TRIGGER stop_join');
  for (let i = 0; i < 2; i++) assert.equal((await api(b, 'session')).connectionId, 'join-b');
  assert.deepEqual([count('pending_joins'), count('devices'), count('push_subs'), active()], [0, 2, 0, 1]);
  assert.equal((await api(a, 'session')).error, 'session_revoked');
  assert.equal((await api(b, 'members')).members.length, 1);
});

test('П1, П2. Отзыв автора, смена ключа и удаление журнала отменяют соответствующие ожидания', async t => {
  const { a, api, invite, join, count, active } = await fixture(t);
  // В D02 приглашать может только владелец. Проверяем отзыв его второго устройства.
  const b = await join(a.recoveryKey);
  const pending = [await join(await invite(b)), await join(a.recoveryKey), await join(await invite())];
  assert.equal(count('pending_joins'), 3);
  assert.equal((await api(a, 'devices/' + b.deviceId, undefined, 'DELETE')).status, 200);
  assert.equal(count('pending_joins'), 2);
  assert.equal((await api(pending[0], 'session')).status, 401);
  assert.equal((await api(a, 'recovery', {})).status, 200);
  assert.equal(count('pending_joins'), 1);
  assert.equal((await api(pending[1], 'session')).status, 401);
  assert.equal((await join(a.recoveryKey)).error, 'bad_code');
  assert.equal((await api(a, 'journal', { revision: 0 }, 'DELETE')).status, 200);
  assert.equal(count('pending_joins'), 0);
  assert.equal((await api(pending[2], 'session')).status, 401);
  assert.equal(active(), 0);
});

test('П1. Истечение сохраняет журнал. Чужой код отклонён без расходования, повтор очереди после входа даёт одну запись', async t => {
  const { db, a, api, invite, join, sync, count, active } = await fixture(t);
  const b = await join(await invite());
  await sync(b);
  db.prepare('UPDATE sessions SET expires_at = ? WHERE device_id = ?').run(Date.now(), b.deviceId);
  assert.equal((await sync(b, [pet])).error, 'session_expired');
  assert.equal((await api(a, 'members')).members.length, 1);
  const other = await api(null, 'journal', { name: 'Другой' });
  const wrong = await invite(other);
  assert.equal((await join(wrong, { onlyJournal: a.journalId }, b)).error, 'bad_code');
  assert.equal(count('invites'), 1);
  assert.equal(count('items'), 0);
  const fresh = await join(await invite(), { onlyJournal: a.journalId }, b);
  for (let i = 0; i < 2; i++) assert.deepEqual((await sync(fresh, [pet])).applied, [pet.op]);
  assert.equal((await sync(b)).error, 'session_expired');
  assert.deepEqual([count('items'), count('sync_ops'), active()], [1, 1, 3]);
  assert.deepEqual((await sync(a)).items.map(r => r.data), [pet.data]);
  assert.equal((await sync(other)).items.length, 0);
  assert.equal((await api(a, 'members')).members.length, 2);
});

test('П2. Отзыв между авторизацией и чтением списка блокирует выдачу списка и повторные запросы', async t => {
  const { DB, a, api, invite, join, sync, active } = await fixture(t);
  const b = await join(await invite());
  await api(b, 'session');
  const batch = DB.batch;
  DB.batch = async queries => {
    DB.batch = batch;
    assert.equal((await api(a, 'devices/' + b.deviceId, undefined, 'DELETE')).status, 200);
    return batch(queries);
  };
  const revoked = { status: 401, error: 'session_revoked' };
  assert.deepEqual(await api(b, 'members'), revoked);
  assert.deepEqual(await api(b, 'members'), revoked);
  assert.deepEqual(await sync(b, [pet]), revoked);
  assert.deepEqual(await api(null, 'members'), { status: 401, error: 'session_required' });
  assert.equal((await api(a, 'devices/' + b.deviceId, undefined, 'DELETE')).error, 'no_device');
  assert.equal(active(), 1);
  assert.equal((await sync(a)).items.length, 0);
});

test('0006 → 0007. Сохранены действующие cookie, старая подписка и обмен прежнего ключа с повтором', async t => {
  const { db, a, b, api, sync, log, active } = await fixture(t, true);
  const legacy = 'c'.repeat(43);
  db.prepare('UPDATE session_migration SET legacy_until = ?').run(Date.now() + 864e5);
  db.prepare(`INSERT INTO devices (id, journal_id, token_hash, name, created_at, last_seen)
    VALUES ('legacy', ?, ?, 'Старый', 1, 1)`).run(a.journalId, createHash('sha256').update(legacy).digest('hex'));
  db.prepare("INSERT INTO push_subs VALUES('local',?,?, '', '', 10, 'UTC', ?, 1, 'old')").run(b.deviceId, b.journalId, date);
  db.exec(readFileSync(new URL('../migrations/0007_privacy.sql', import.meta.url), 'utf8'));
  finishMigrations(db,7);
  assert.equal((await api(a, 'members')).members.length, 3);
  assert.equal((await log(b)).hideDetails, false);
  assert.deepEqual({ ...db.prepare('SELECT generation, last_day FROM push_subs').get() }, { generation: 'old', last_day: date });
  const exchange = () => api(null, 'session/exchange', {}, 'POST', { authorization: 'Bearer ' + legacy });
  const first = await exchange(), again = await exchange();
  assert.equal(first.status, 200);
  assert.ok(first.cookie === again.cookie);
  assert.equal((await sync(again)).members.length, 3);
  assert.equal((await exchange()).error, 'legacy_invalid');
  assert.equal(active(), 3);
});

test('П3.3. Сохранение после потери ответа, отклонённые запросы и смена часа, адреса и подписки', async t => {
  const { db, DB, a, invite, join, connect, api, log, count } = await fixture(t);
  const b = await join(await invite());
  assert.equal((await connect(a, 'a')).hideDetails, false);
  assert.equal((await connect(b, 'b')).hideDetails, false);
  const batch = DB.batch;
  DB.batch = async queries => {
    await batch(queries);
    throw new Error('Тест после COMMIT');
  };
  assert.equal((await connect(b, 'b', { hideDetails: true })).status, 500);
  DB.batch = batch;
  assert.equal((await log(b)).hideDetails, true);
  const changes = () => db.prepare('SELECT total_changes() n').get().n;
  const before = changes();
  assert.deepEqual(await connect(b, 'b', { hideDetails: true }), { status: 200, ok: true, hour: 10, tz: 'UTC', hideDetails: true });
  for (const hideDetails of [null, 0, 'false', {}]) {
    assert.deepEqual(await connect(b, 'b', { hideDetails }), { status: 400, error: 'bad_subscription' });
  }
  assert.deepEqual(await connect(b, 'a', { hideDetails: false }), { status: 409, error: 'subscription_conflict' });
  assert.equal(changes(), before);
  assert.equal((await connect(b, 'b', { hour: 11 })).hideDetails, true);
  assert.deepEqual(await connect(b, 'other', { hour: 12 }), { status: 200, ok: true, hour: 12, tz: 'UTC', hideDetails: true });
  assert.deepEqual((await log(b)).subscription, { hour: 12, tz: 'UTC' });
  await api(b, 'push/unsubscribe', {});
  assert.equal((await log(b)).hideDetails, true);
  assert.equal((await connect(b, 'new')).hideDetails, true);
  assert.equal((await log(a)).hideDetails, false);
  assert.equal(count('push_subs'), 2);
  assert.equal(db.prepare('SELECT sum(hide_details) n FROM devices').get().n, 1);
});

test('П3.3. После истечения cookie можно вернуть свою подписку в том же журнале, сохранив режим и закрытый день', async t => {
  const { db, a, api, invite, join, sync, connect, run, log, count } = await fixture(t);
  const b = await join(await invite());
  await sync(a, [pet]);
  await connect(b, 'same-browser', { hideDetails: true });
  const items = [item(date, 1), item('2027-01-09', 2)];
  assert.equal((await api(a, 'push/plan', { items, revision: 1 })).status, 200);
  const sent = [], deliver = (s, msg) => { sent.push(msg); return 201; };
  await run(at('10:00'), deliver);
  assert.equal(sent.length, 1);
  const fresh = await join(await invite());
  const other = await api(null, 'journal', { name: 'Другой' });
  assert.equal((await connect(fresh, 'same-browser')).status, 409);
  db.prepare('UPDATE sessions SET expires_at = ? WHERE device_id = ?').run(Date.now(), b.deviceId);
  assert.equal((await connect(other, 'same-browser')).status, 409);
  const wrong = sub('same-browser');
  wrong.keys.auth = 'Z'.repeat(22);
  assert.equal((await api(fresh, 'push/subscribe', wrong)).status, 409);
  const owner = () => db.prepare('SELECT device_id FROM push_subs').get().device_id;
  assert.equal(owner(), b.deviceId);
  assert.equal((await log(fresh)).hideDetails, undefined);
  assert.equal((await connect(fresh, 'same-browser')).hideDetails, true);
  assert.equal((await connect(fresh, 'same-browser')).status, 200);
  assert.equal(owner(), fresh.deviceId);
  assert.equal(count('push_subs'), 1);
  assert.equal((await api(b, 'session')).error, 'session_expired');
  await run(at('11:00'), deliver);
  assert.equal(sent.length, 1);
  await run(at('10:00', '2027-01-09'), deliver);
  assert.equal(sent.length, 2);
  assert.equal(sent[1].title, 'Напоминание');
});

test('П3.3. После очистки старой сессии возврат подписки атомарен, явный выбор режима имеет приоритет', async t => {
  const { db, a, api, invite, join, connect, run, log } = await fixture(t);
  const b = await join(await invite());
  await connect(b, 'old-browser', { hideDetails: true });
  db.prepare('UPDATE sessions SET expires_at = ? WHERE device_id = ?').run(Date.now() - 32 * 864e5, b.deviceId);
  await run(new Date(Date.now()), () => assert.fail('Нет активных подписок'));
  assert.equal((await api(b, 'session')).error, 'session_required');
  const fresh = await join(await invite());
  await api(fresh, 'session');
  db.exec("CREATE TRIGGER stop_move BEFORE UPDATE OF device_id ON push_subs BEGIN SELECT RAISE(ABORT,'test'); END");
  assert.equal((await connect(fresh, 'old-browser')).status, 500);
  assert.equal((await log(fresh)).hideDetails, undefined);
  assert.equal(db.prepare('SELECT device_id FROM push_subs').get().device_id, b.deviceId);
  db.exec('DROP TRIGGER stop_move');
  const r = await connect(fresh, 'old-browser', { hideDetails: false, hour: 12 });
  assert.deepEqual([r.status, r.hideDetails, r.hour], [200, false, 12]);
});

test('П3.3. С прежней cookie после истечения не теряется скрытие и не дублируется попытка с неизвестным результатом', async t => {
  const { db, a, api, invite, join, sync, connect, run, log } = await fixture(t);
  const b = await join(await invite());
  await sync(a, [pet]);
  await connect(b, 'kept-browser', { hideDetails: true });
  await api(a, 'push/plan', { items: [item(date, 1)], revision: 1 });
  let attempts = 0;
  await run(at('10:00'), () => { attempts++; throw new Error('Потерян ответ'); });
  assert.equal(attempts, 1);
  db.prepare('UPDATE sessions SET expires_at = ? WHERE device_id = ?').run(Date.now(), b.deviceId);
  const fresh = await join(await invite(), { onlyJournal: a.journalId }, b);
  assert.equal((await log(fresh)).subscription, null);
  assert.equal((await connect(fresh, 'kept-browser')).hideDetails, true);
  await run(at('11:00'), () => { attempts++; return 201; });
  assert.equal(attempts, 1);
  assert.equal((await api(b, 'session')).error, 'session_expired');
});

test('П3.3. Одно и шесть дел. У Б нейтральное сообщение, внутри подробный журнал, смена режима не открывает сутки', async t => {
  const { a, api, join, invite, connect, log, run, sync, count } = await fixture(t);
  const b = await join(await invite());
  await sync(a, [pet]);
  await connect(a, 'a');
  await connect(b, 'b', { hideDetails: true });
  const days = [date, '2027-01-09', '2027-01-10'];
  const items = [item(date, 1), ...Array.from({ length: 6 }, (_, i) => item(days[1], i)), item(days[2], 7)];
  assert.equal((await api(a, 'push/plan', { items, revision: 1 })).status, 200);
  const sent = [], deliver = (s, msg) => { sent.push({ s, msg }); return 201; };
  for (const day of days.slice(0, 2)) {
    await run(at('10:00', day), deliver);
    const own = sent.slice(-2).find(({ s }) => s.device_id === b.deviceId);
    assert.deepEqual(own.msg, { title: 'Напоминание', body: 'Подробности в приложении.', tag: 'hvostik-' + day });
    assert.doesNotMatch(JSON.stringify(own), /Тестик|Метка-|petId|plan/);
    assert.match(JSON.stringify(sent.slice(-2).find(({ s }) => s.device_id === a.deviceId).msg), /Тестик/);
    const history = await log(b);
    const detail = items.filter(i => i.day === day).map(({ day, ...rest }) => rest);
    assert.deepEqual(history.log.find(r => r.day === day).items, detail);
    assert.deepEqual(history.deliveries.find(r => r.day === day && r.me).items, detail);
  }
  assert.equal((await connect(b, 'b', { hideDetails: false })).hideDetails, false);
  await run(at('11:00', days[1]), deliver);
  assert.equal(sent.length, 4);
  await run(at('10:00', days[2]), deliver);
  assert.equal(sent.length, 6);
  assert.equal(count('push_deliveries'), 6);
  assert.equal(sent.filter(({ s }) => s.device_id === b.deviceId).at(-1).msg.body, 'Метка-7');
});

test('П3.3. Смена режима во время обхода подписок отменяет устаревшую отправку. Повтор тоже нейтрален', async t => {
  const { a, api, join, invite, connect, run, sync } = await fixture(t);
  const b = await join(await invite());
  await sync(a, [pet]);
  await connect(a, 'a');
  await connect(b, 'b');
  await api(a, 'push/plan', { items: [item(date, 1)], revision: 1 });
  const sent = [];
  await run(at('10:00'), async (s, msg) => {
    sent.push(msg);
    const other = s.device_id === a.deviceId ? b : a;
    await connect(other, other === b ? 'b' : 'a', { hideDetails: true });
    return 201;
  });
  assert.equal(sent.length, 1);
  await run(at('11:00'), (s, msg) => { sent.push(msg); return 503; });
  await run(at('12:00'), (s, msg) => { sent.push(msg); return 201; });
  assert.deepEqual(sent.map(msg => msg.title), ['Тестик', 'Напоминание', 'Напоминание']);
});


for (const delta of [-1000,0,1000]) {
  test('R09. Срок приглашения, подтверждения и сессии, смещение '+delta+' мс', async t=>{
    const {a,api,invite,join,active,count}=await fixture(t);
    const started=Date.now(),code=await invite();
    t.mock.timers.tick(7*864e5+delta);
    const entry=await join(code,{connectionId:'testWindow'});
    assert.equal(entry.status,delta<0?200:404);
    assert.equal((await join(code)).error,'bad_code');
    const pending=delta<0?entry:await join(await invite(),{connectionId:'testWindow'});
    assert.equal(pending.status,200);
    assert.equal(active(),1);
    t.mock.timers.tick(15*60_000+delta);
    const confirm=await api(pending,'session');
    if(delta>=0) {
      assert.deepEqual(confirm,{status:401,error:'session_expired'});
      assert.equal(count('devices'),1);
    } else {
      assert.equal(confirm.status,200);
      assert.equal((await api(pending,'session')).connectionId,'testWindow');
      assert.equal(active(),2);
      assert.equal(count('devices'),2);
    }
    t.mock.timers.tick(started+90*864e5+delta-Date.now());
    const owner=await api(a,'session');
    assert.equal(owner.status,delta<0?200:401);
    if(delta>=0) assert.equal(owner.error,'session_expired');
  });
}
