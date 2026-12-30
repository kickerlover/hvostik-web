// Синхронизация одного семейного журнала. У объектов своя версия (items.rev),
// а journals.rev защищает расчёт свободных мест и выдачу следующих номеров.
const MAX_ITEMS = 5000;
const PAGE = 1000;
const PAGE_BYTES = 2_000_000;
const RETRIES = 4;
const utf8 = new TextEncoder();

// Одинаковый состав семьи для синхронизации, отдельного списка и правки
// устройства. До конца переходного периода прежний ключ ещё можно обменять.
export const MEMBER_LIST = `SELECT d.id, d.name, d.created_at, d.last_seen,d.participant_id,j.owner_id
  FROM devices d JOIN journals j ON j.id=d.journal_id WHERE d.journal_id = ?1 AND (
    EXISTS (SELECT 1 FROM sessions s WHERE s.device_id = d.id AND s.revoked_at IS NULL AND s.expires_at > ?2)
    OR (d.token_hash NOT LIKE 'session:%' AND ?2 < (SELECT legacy_until FROM session_migration WHERE id = 1))
  ) ORDER BY d.created_at, d.rowid`;

export function memberRows(rows, me) {
  return rows.map(r => ({ id: r.id, name: r.name, createdAt: r.created_at, lastSeen: r.last_seen, me: r.id === me.id, participantId:r.participant_id, role:!r.owner_id?'legacy':r.owner_id===r.participant_id?'owner':'family' }));
}

// Сессию могли отозвать во время приёма большого запроса. Проверку повторяем
// в транзакции в том же снимке, в котором читаем или меняем журнал.
const ACCESS = `SELECT j.rev, CASE
    WHEN s.expires_at <= ?4 THEN 'session_expired'
    WHEN j.sync_protocol > ?5 THEN 'update_required'
  END AS denied
  FROM journals j JOIN devices d ON d.journal_id = j.id
  JOIN sessions s ON s.device_id = d.id
  WHERE j.id = ?1 AND d.id = ?2 AND s.token_hash = ?3 AND s.revoked_at IS NULL`;

const OWNER_ACCESS=ACCESS.replace('WHEN s.expires_at',`WHEN j.owner_id IS NOT NULL AND j.owner_id<>d.participant_id THEN 'owner_required' WHEN s.expires_at`);
function accessError(state) {
  if (state?.denied==='owner_required') return {status:403,error:state.denied};
  if (!state) return { status: 401, error: 'session_revoked' };
  if (state.denied) return { status: state.denied === 'update_required' ? 409 : 401, error: state.denied };
}

// Если пока запрос ждал отключили это устройство, журнал и данные остальных
// участников остаются на месте. Сессии нужны для ответа session_revoked.
export async function deleteJournal(db, me, revision = null) {
  const args = [me.journal_id, me.id, me.sessionHash, Date.now(), 2];
  const tables = ['items', 'sync_ops', 'invites', 'devices', 'push_subs', 'push_plans', 'push_log', 'push_deliveries'];
  const [access] = await db.batch([
    db.prepare(OWNER_ACCESS).bind(...args),
    db.prepare(`DELETE FROM journals WHERE id = ?1
      AND EXISTS (SELECT 1 FROM (${OWNER_ACCESS}) WHERE denied IS NULL AND (?6 IS NULL OR rev = ?6))`).bind(...args, revision),
    ...tables.map(table => db.prepare(`DELETE FROM ${table} WHERE journal_id = ?1
      AND NOT EXISTS (SELECT 1 FROM journals WHERE id = ?1)`).bind(me.journal_id))
  ]);
  const state = access.results[0], denied = accessError(state);
  if (denied) return denied;
  if (revision !== null && state.rev !== revision) return { status: 409, error: 'changed_journal' };
  return { ok: true };
}

// В квитанции нет данных записи. Порядок полей JSON не влияет на повтор.
async function digest(change) {
  const canonical = JSON.stringify({ ...change, data: JSON.parse(change.data) }, (_, value) =>
    value && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]])) : value);
  const bytes = await crypto.subtle.digest('SHA-256', utf8.encode(canonical));
  return Array.from(new Uint8Array(bytes), x => x.toString(16).padStart(2, '0')).join('');
}

// Для сравнения достаточно метаданных. Даже при массовом удалении не нужно
// загружать в Worker все старые фотографии и истории курсов.
async function plan(db, args, changes, digests) {
  const [journalId, , , , protocol] = args;
  const lookup = changes.map(c => ({ kind: c.kind, id: c.id, op: c.op, data: protocol === 1 ? c.data : undefined }));
  const [access, count, prior] = await db.batch([
    db.prepare(ACCESS).bind(...args),
    db.prepare('SELECT COUNT(*) AS n FROM items WHERE journal_id = ? AND deleted = 0').bind(journalId),
    db.prepare(`SELECT i.rev, i.ts, i.deleted, length(CAST(i.data AS BLOB)) AS bytes,
        i.data IS json_extract(c.value, '$.data') AS same_data, o.digest,
        CASE WHEN i.kind='record' AND i.deleted=0 AND instr(i.data,'visitQuestions')>0
             THEN json_extract(i.data,'$.ext.visitQuestions') END AS questions
      FROM json_each(?2) c
      LEFT JOIN items i ON i.journal_id = ?1 AND i.kind = json_extract(c.value, '$.kind')
        AND i.id = json_extract(c.value, '$.id')
      LEFT JOIN sync_ops o ON o.journal_id = ?1 AND o.op = json_extract(c.value, '$.op')
      ORDER BY c.key`).bind(journalId, JSON.stringify(lookup))
  ]);
  const state = access.results[0];
  const denied = accessError(state);
  if (denied) return denied;

  const writes = [], receipts = [], applied = [], added = [];
  let live = count.results[0].n, echoBytes = 0, publishing=false;
  for (const [index, c] of changes.entries()) {
    const old = prior.results[index];
    if (old.digest && old.digest !== digests[index]) return { status: 409, error: 'op_conflict', index };
    if (protocol === 2 && !old.rev && c.base !== 0) return { status: 409, error: 'missing_item', index };
    const accept = protocol === 2
      ? !old.digest && c.base === (old.rev ?? 0)
      : !old.rev || c.ts > old.ts || (c.ts === old.ts && (!old.same_data || c.deleted !== !!old.deleted));
    if (accept) {
      // Обычную правку общего визита семья сохраняет вместе с прежними
      // вопросами. Для переноса новых вопросов нужны права на момент записи.
      if (c.kind==='record' && !c.deleted && c.data.includes('visitQuestions')) {
        const questions=JSON.parse(c.data).ext?.visitQuestions;
        if (questions?.length && JSON.stringify(questions)!==old.questions) publishing=true;
      }
      writes.push({ ...c, rev: state.rev + writes.length + 1 });
      if (protocol === 2) receipts.push({ op: c.op, digest: digests[index] });
      if (!c.deleted && old.deleted !== 0) { added.push(index); live++; }
      if (c.deleted && old.deleted === 0) live--;
    }
    if (protocol === 2 && (accept || old.digest)) applied.push(c.op);
    echoBytes += accept ? (c.data ? utf8.encode(c.data).length : 0) : (old.bytes ?? 0);
    if (echoBytes > PAGE_BYTES) return { status: 413, error: 'echo_too_big', index };
  }
  const excess = live - Math.max(count.results[0].n, MAX_ITEMS);
  if (excess > 0) return { status: 413, error: 'journal_full', index: added[added.length - excess] };
  return { rev: state.rev, writes, receipts, applied, publishing };
}

// Все команды одной D1 batch проверяют один и тот же номер журнала.
// Меняем его последним. Если между расчётом и записью кто-то успел внести
// правку, ни один оператор не запишет данные, расчёт повторится заново.
const CAN_WRITE = `EXISTS (SELECT 1 FROM (${ACCESS}) WHERE denied IS NULL AND rev = ?6)`;
const OWNER_WRITE=CAN_WRITE.replace(ACCESS,OWNER_ACCESS);
function stampActor(db,args,allowed,edition) {
  return db.prepare(`UPDATE journals SET
    actor_id=(SELECT participant_id FROM devices WHERE id=?2),
    actor_name=(SELECT name FROM devices WHERE id=?2),min_client=max(min_client,?7)
    WHERE id=?1 AND ${allowed}`).bind(...args,edition);
}
function writeStatements(db, args, { rev, writes, receipts }, allowed, edition) {
  if (!writes.length) return [];
  const bind = [...args, rev];
  const statements = [stampActor(db,bind,allowed,edition),
    db.prepare(`INSERT INTO items (journal_id, kind, id, data, deleted, ts, rev, op)
      SELECT ?1, json_extract(value, '$.kind'), json_extract(value, '$.id'),
        json_extract(value, '$.data'), json_extract(value, '$.deleted'),
        json_extract(value, '$.ts'), json_extract(value, '$.rev'), json_extract(value, '$.op')
      FROM json_each(?7) WHERE ${allowed}
      ON CONFLICT (journal_id, kind, id) DO UPDATE SET data = excluded.data,
        deleted = excluded.deleted, ts = excluded.ts, rev = excluded.rev, op = excluded.op`)
      .bind(...bind, JSON.stringify(writes))
  ];
  if (receipts.length) statements.push(
    db.prepare(`INSERT INTO sync_ops (journal_id, op, digest)
      SELECT ?1, json_extract(value, '$.op'), json_extract(value, '$.digest')
      FROM json_each(?7) WHERE ${allowed}`).bind(...bind, JSON.stringify(receipts))
  );
  statements.push(db.prepare(`UPDATE journals SET rev = ?7, sync_protocol = ?5
    WHERE id = ?1 AND ${allowed}`).bind(...bind, rev + writes.length));
  return statements;
}

// Читаем на один номер больше для more. Сначала ограничиваем объём по
// метаданным и лишь затем загружаем содержимое прошедших в страницу строк.
const PAGE_SQL = `WITH candidates AS (
    SELECT rowid AS rid, rev, coalesce(length(CAST(data AS BLOB)), 0) AS bytes
    FROM items WHERE journal_id = ?1 AND rev > ?2 ORDER BY rev LIMIT ?3
  ), bounded AS (
    SELECT rid, sum(bytes) OVER (ORDER BY rev) AS total, count(*) OVER () AS available
    FROM candidates
  )
  SELECT i.kind, i.id, i.data, i.deleted, i.ts, i.rev, i.op, b.available
  FROM bounded b JOIN items i ON i.rowid = b.rid
  WHERE b.total <= ?4 ORDER BY i.rev LIMIT ?5`;

// Старые ключи могут находиться до курсора, новые — на следующих страницах.
// Повторная проверка объёма нужна, если расчёт уже устарел и будет повторён.
const ECHO_SQL = `WITH picked AS (
    SELECT i.rowid AS rid, sum(coalesce(length(CAST(i.data AS BLOB)), 0)) OVER () AS bytes
    FROM json_each(?2) c JOIN items i ON i.journal_id = ?1
      AND i.kind = json_extract(c.value, '$.kind') AND i.id = json_extract(c.value, '$.id')
  )
  SELECT i.kind, i.id, i.data, i.deleted, i.ts, i.rev, i.op
  FROM picked p JOIN items i ON i.rowid = p.rid WHERE p.bytes <= ?3`;

export async function syncItems(db, me, protocol, since, changes, receipt, check, courseMerge=false) {
  const id = me.journal_id;
  const accessArgs = () => [id, me.id, me.sessionHash, Date.now(), protocol];
  const keys = JSON.stringify(changes.map(({ kind, id }) => ({ kind, id })));
  const digests = protocol === 2 ? await Promise.all(changes.map(digest)) : [];
  for (let attempt = 0; attempt < RETRIES; attempt++) {
    const planned = changes.length ? await plan(db, accessArgs(), changes, digests) : null;
    if (planned?.error) return planned;
    if (courseMerge && planned.writes.length!==2 && planned.applied.length!==2) {
      // Вернуть обе действующие версии для сверки, не записав половину пары.
      planned.writes=[]; planned.receipts=[]; planned.applied=[];
    }
    if (courseMerge && planned.writes.length===2) {
      const current=await db.prepare(`SELECT data FROM items WHERE journal_id=?1 AND kind='record'
        AND id IN (?2,?3) AND deleted=0`).bind(id,changes[0].id,changes[1].id).all();
      const pair=current.results.map(r=>JSON.parse(r.data));
      const keep=JSON.parse(changes.find(c=>!c.deleted).data);
      if (pair.length!==2 || pair.some(r=>r.type!=='course'||r.pet!==keep.pet || (r.events||[]).some(e=>!keep.events?.some(x=>x.id===e.id))))
        return {status:409,error:'bad_merge'};
    }
    const args = accessArgs();
    const ownerOnly=planned?.publishing || changes.some(c=>c.kind==='pet'&&c.deleted);
    const statements = planned ? writeStatements(db,args,planned,ownerOnly?OWNER_WRITE:CAN_WRITE,me.edition || 0) : [];
    const results = await db.batch([
      db.prepare(ownerOnly?OWNER_ACCESS:ACCESS).bind(...args),
      ...statements,
      // Квитанция любой операции полной замены подтверждает весь пакет:
      // операции и строки попадают в журнал одной транзакцией. Квитанции
      // сохраняются и после следующего изменения самой строки.
      ...(check ? [db.prepare(`SELECT op FROM sync_ops
        WHERE journal_id = ?1 AND op IN (SELECT value FROM json_each(?2))`).bind(id, JSON.stringify(check))] : []),
      ...(receipt ? [db.prepare('SELECT 1 FROM sync_ops WHERE journal_id = ? AND op = ?').bind(id, receipt)] : []),
      db.prepare(PAGE_SQL).bind(id, since, PAGE + 1, PAGE_BYTES, PAGE),
      db.prepare(ECHO_SQL).bind(id, keys, PAGE_BYTES),
      db.prepare(MEMBER_LIST).bind(id, args[3])
    ]);
    const state = results[0].results[0];
    const denied = accessError(state);
    if (denied) return denied;
    if (planned && planned.rev !== state.rev) continue;
    const [page, echo, members] = results.slice(-3).map(r => r.results);
    if (echo.length !== changes.length) throw new Error('incomplete_echo');
    const cursor = page.at(-1)?.rev ?? since;
    const more = (page[0]?.available ?? 0) > page.length;
    const rows = new Map([...page, ...echo].map(r => [r.kind + ':' + r.id, r]));
    return {
      protocol, cursor, more,
      pageCount: protocol === 2 ? page.length : undefined,
      restoreCommitted: receipt ? results.at(-4).results.length === 1 : undefined,
      checked: check ? results[1].results.map(row => row.op) : undefined,
      applied: protocol === 2 ? (planned?.applied ?? []) : undefined,
      items: Array.from(rows.values(), r => ({ kind: r.kind, id: r.id, rev: r.rev, op: r.op,
        data: r.deleted ? null : JSON.parse(r.data), deleted: !!r.deleted, ts: r.ts })),
      members: memberRows(members, me)
    };
  }
  return { status: 503, error: 'sync_busy' };
}

// Передача копии может потребовать много запросов. Пока не принята последняя
// часть, ни удалений, ни новых записей в семейном журнале нет. Номер журнала,
// доступ, вместимость и версии проверяются перед единой транзакцией D1.
export async function restoreItems(db, me, since, changes, plan) {
  const { id, start, count } = plan;
  const args = [me.journal_id, me.id, me.sessionHash, Date.now(), 2, since, id];
  const next = start + changes.length;
  const entries = await Promise.all(changes.map(async c => ({ ...c, digest: await digest(c) })));
  const rejected = { status: 409, error: 'restore_changed' };
  const subset = 'journal_id = ?1 AND device_id = ?2 AND upload_id = ?7';
  const stage = [
    db.prepare(OWNER_ACCESS).bind(...args.slice(0,5)),
    // Только одна незавершённая загрузка на устройство. После обрыва можно
    // начать заново. Пропущенные и переставленные части сборку не пройдут.
    ...(start === 0 ? [db.prepare('DELETE FROM restore_parts WHERE journal_id = ? AND device_id = ?')
      .bind(me.journal_id,me.id)] : []),
    db.prepare('INSERT OR IGNORE INTO restore_parts ' +
      '(journal_id,device_id,upload_id,pos,saved_at,kind,id,op,digest,base,ts,deleted,data) ' +
      "SELECT ?1,?2,?7,?8 + key,?4,json_extract(value,'$.kind'),json_extract(value,'$.id')," +
      "json_extract(value,'$.op'),json_extract(value,'$.digest'),json_extract(value,'$.base')," +
      "json_extract(value,'$.ts'),json_extract(value,'$.deleted'),json_extract(value,'$.data') " +
      'FROM json_each(?9) WHERE ' + OWNER_WRITE +
      ' AND (SELECT count(*) FROM restore_parts WHERE ' + subset + ') = ?8')
      .bind(...args,start,JSON.stringify(entries)),
    db.prepare('SELECT count(*) AS n, sum(length(CAST(data AS BLOB))) AS bytes FROM restore_parts WHERE ' + subset)
      .bind(...args)
  ];
  const result = await db.batch(stage);
  const state = result[0].results[0];
  const denied = accessError(state);
  if (denied) return denied;
  const staged = result.at(-1).results[0];
  if (state.rev !== since || staged.n !== next || result.at(-2).meta.changes !== entries.length) return rejected;
  if (staged.bytes > 16_000_000) return { status: 413, error: 'restore_too_big' };
  if (next !== count) return { protocol: 2, staged: next, restored: false };

  const stats = 'SELECT count(*) AS n, min(p.pos) AS low, max(p.pos) AS high,' +
    ' sum(CASE WHEN p.base != coalesce(i.rev,0) OR o.op IS NOT NULL THEN 1 ELSE 0 END) AS stale,' +
    ' (SELECT count(*) FROM items WHERE journal_id=?1 AND deleted=0) +' +
    ' sum(CASE WHEN p.deleted=0 THEN 1 ELSE 0 END - CASE WHEN i.deleted=0 THEN 1 ELSE 0 END) AS live' +
    ' FROM restore_parts p LEFT JOIN items i ON i.journal_id=p.journal_id AND i.kind=p.kind AND i.id=p.id' +
    ' LEFT JOIN sync_ops o ON o.journal_id=p.journal_id AND o.op=p.op' +
    ' WHERE p.journal_id=?1 AND p.device_id=?2 AND p.upload_id=?7';
  // Считаем на том же снимке, что и запись, и до изменения items. Если запись
  // отклонена, квитанций нет и номер журнала остаётся прежним.
  const allowed = OWNER_WRITE + ' AND EXISTS (SELECT 1 FROM (' + stats +
    ') WHERE n=?8 AND low=0 AND high=?8-1 AND stale=0 AND live<=?9)';
  const commitArgs = [...args,count,MAX_ITEMS];
  const end = since + count;
  // Флаг виден только внутри batch. При ошибке откатятся и он, и все
  // изменения. Остатки незавершённых загрузок не видны обычному обмену.
  const ready = ' EXISTS (SELECT 1 FROM restore_parts WHERE ' + subset + ' AND pos=0 AND ready=1)';
  const write = await db.batch([
    db.prepare(OWNER_ACCESS).bind(...args.slice(0,5)),
    db.prepare(stats).bind(...args),
    db.prepare('UPDATE restore_parts SET ready=1 WHERE ' + subset + ' AND pos=0 AND ' + allowed).bind(...commitArgs),
    stampActor(db,args.slice(0,6),OWNER_WRITE,me.edition || 0),
    db.prepare('INSERT INTO items (journal_id,kind,id,data,deleted,ts,rev,op) ' +
      'SELECT journal_id,kind,id,data,deleted,ts,?6+pos+1,op FROM restore_parts WHERE ' + subset +
      ' AND ' + ready +
      ' ON CONFLICT(journal_id,kind,id) DO UPDATE SET data=excluded.data, deleted=excluded.deleted,' +
      ' ts=excluded.ts,rev=excluded.rev,op=excluded.op').bind(...args),
    db.prepare('INSERT INTO sync_ops(journal_id,op,digest) SELECT journal_id,op,digest FROM restore_parts WHERE ' +
      subset + ' AND ' + ready).bind(...args),
    db.prepare('UPDATE journals SET rev=?8, sync_protocol=2 WHERE id=?1 AND ' + ready).bind(...args,end),
    db.prepare('DELETE FROM restore_parts WHERE ' + subset).bind(...args)
  ]);
  const auth = accessError(write[0].results[0]);
  if (auth) return auth;
  if (write[1].results[0].live > MAX_ITEMS) return { status: 413, error: 'journal_full' };
  if (write[2].meta.changes !== 1 || write[4].meta.changes !== count) return rejected;
  return { protocol: 2, staged: count, restored: true, end };
}

