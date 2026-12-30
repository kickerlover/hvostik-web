import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import worker from '../src/worker.js';
import { courseAction, courseState, reconcile } from '../public/journal.js';
import { localDB, seedEarlierFamily, finishMigrations } from './local-db.mjs';

// Только вызовы Worker.fetch в текущем процессе и SQLite в памяти.
const origin = 'https://journal.test';
const day = '2028-02-29';
const pet = (id = 'p', name = 'Пример', base = 0, op = 'add-' + id, ts = 100) =>
  ({ kind: 'pet', id, data: { id, name, ts }, ts, op, base });
const remove = (kind, id, base, op) => ({ kind, id, deleted: true, base, op, ts: 1 });
const record = (data, op, base = 0) => ({ kind: 'record', id: data.id, ts: data.ts ?? 10, data, op, base });
const course = () => ({ id: 'rx', pet: 'p', type: 'course', title: 'Курс', date: day, days: 3, perDay: 3, marks: {} });

async function fixture(t, options) {
  const { db, DB } = localDB(options);
  t.after(() => db.close());
  async function api(session, method, path, body) {
    const headers = { origin };
    if (session) Object.assign(headers, { cookie: session.cookie, 'x-hvostik-device': session.deviceId });
    const res = await worker.fetch(new Request(origin + '/api/' + path,
      { method, headers, body: JSON.stringify(body) }), { DB });
    const data = await res.json();
    if (res.headers.has('set-cookie')) data.cookie = res.headers.get('set-cookie').split(';')[0];
    return { status: res.status, ...data };
  }
  let a, b;
  if (options?.through < 7) ({ a, b } = seedEarlierFamily(db));
  else {
    a = await api(null, 'POST', 'journal', { name: 'A' });
    assert.equal(a.status, 200);
    b = await api(null, 'POST', 'join', { name: 'Б', code: a.recoveryKey });
    assert.equal(b.status, 200);
    assert.equal((await api(b, 'GET', 'session')).deviceId, b.deviceId);
  }
  const sync = (session, changes = [], since = 0, protocol = 2) =>
    api(session, 'POST', 'sync', { protocol, since, changes });
  function summary() {
    return { ...db.prepare('SELECT rev, sync_protocol AS protocol, ' +
      '(SELECT count(*) FROM items WHERE journal_id = ?1 AND deleted = 0) AS live, ' +
      '(SELECT count(*) FROM items WHERE journal_id = ?1) AS total, ' +
      '(SELECT count(*) FROM sync_ops WHERE journal_id = ?1) AS ops FROM journals WHERE id = ?1').get(a.journalId) };
  }
  function row(kind, id) {
    const r = db.prepare('SELECT kind, id, data, deleted, ts, rev, op FROM items WHERE journal_id = ? AND kind = ? AND id = ?')
      .get(a.journalId, kind, id);
    return r && { ...r, data: JSON.parse(r.data), deleted: !!r.deleted };
  }
  function seed(n) {
    const add = db.prepare('INSERT INTO items (journal_id, kind, id, data, ts, rev) VALUES (?, ?, ?, ?, ?, ?)');
    db.exec('BEGIN');
    for (let i = 1; i <= n; i++) {
      const id = 'w' + i;
      add.run(a.journalId, 'weight', id, JSON.stringify({ id, pet: 'p', date: day, kg: 5 }), 1, i);
    }
    db.prepare('UPDATE journals SET rev = ? WHERE id = ?').run(n, a.journalId);
    db.exec('COMMIT');
  }
  return { db, DB, api, a, b, sync, summary, row, seed };
}

test('0004 → 0005 сохраняет строки. Чтение v2 совместимо, первая запись блокирует старый браузер', async t => {
  const { a, b, db, seed, row, sync, api, summary } = await fixture(t, { through: 4 });
  seed(1);
  db.exec(readFileSync(new URL('../migrations/0005_sync.sql', import.meta.url), 'utf8'));
  assert.equal((await sync(a)).status,503);
  finishMigrations(db,5);
  const before = await sync(a);
  assert.equal(before.protocol, 2);
  assert.deepEqual(before.items, [row('weight', 'w1')]);
  assert.equal(before.items[0].op, null);
  const ts = Date.now();
  const legacy = { kind: 'pet', id: 'p', data: { id: 'p', name: 'До перехода', ts }, ts };
  const old = await api(b, 'POST', 'sync', { since: 1, changes: [legacy] });
  assert.equal(old.status, 200);
  assert.equal(old.protocol, 1);
  assert.equal((await sync(b, [legacy], 2, 1)).cursor, 2);
  assert.deepEqual(summary(), { rev: 2, protocol: 1, live: 2, total: 2, ops: 0 });
  assert.equal((await sync(a, [pet()], 2)).applied.length, 0);
  assert.equal(summary().protocol, 1);
  const next = await sync(a, [pet('p', 'После перехода', 2, 'new', 0)], 2);
  assert.equal(next.cursor, 3);
  assert.deepEqual(next.items, [row('pet', 'p')]);
  for (const changes of [[], [legacy]]) {
    assert.deepEqual(await api(b, 'POST', 'sync', { since: 0, changes }), { status: 409, error: 'update_required' });
  }
  assert.equal(row('pet', 'p').data.name, 'После перехода');
  assert.deepEqual(summary(), { rev: 3, protocol: 2, live: 2, total: 2, ops: 1 });
});

test('base решает при любых часах. Повтор старой операции подтверждён даже после правки и удаления', async t => {
  const { a, b, sync, row, summary } = await fixture(t);
  const initial = pet('p', 'Исходная', 0, 'start', 8_640_000_000_000_000);
  const first = await sync(a, [initial]);
  assert.deepEqual(first.applied, ['start']);
  const edit = pet('p', 'Новая', 1, 'edit', 0);
  const next = await sync(b, [edit], 1);
  assert.equal(next.cursor, 2);
  assert.deepEqual(next.items, [row('pet', 'p')]);
  const stale = await sync(a, [pet('p', 'Другая', 1, 'late', Date.now())], 2);
  assert.deepEqual(stale.items, next.items);
  assert.deepEqual(stale.applied, []);
  const reordered = { ...initial, data: { ts: initial.ts, name: initial.data.name, id: 'p' } };
  const replay = await sync(a, [reordered], 2);
  assert.deepEqual(replay.applied, ['start']);
  assert.deepEqual(replay.items, next.items);
  assert.equal(replay.cursor, 2);
  assert.deepEqual(await sync(a, [pet('x'), { ...edit, base: 2 }]), { status: 409, error: 'op_conflict', index: 1 });
  assert.deepEqual(await sync(a, [pet('x', 'Другая', 0, 'start')]), { status: 409, error: 'op_conflict', index: 0 });
  assert.deepEqual(await sync(a, [pet('x', 'Другая', 42)]), { status: 409, error: 'missing_item', index: 0 });
  const deletion = remove('pet', 'p', 2, 'delete');
  const gone = await sync(b, [deletion], 2);
  assert.deepEqual(gone.items, [row('pet', 'p')]);
  assert.equal(gone.items[0].data, null);
  assert.equal(gone.items[0].deleted, true);
  for (const c of [initial, edit, deletion]) {
    const again = await sync(a, [c], 3);
    assert.deepEqual(again.applied, [c.op]);
    assert.deepEqual(again.items, gone.items);
  }
  assert.deepEqual(summary(), { rev: 3, protocol: 2, live: 0, total: 1, ops: 3 });
  assert.deepEqual((await sync(a, [pet('p', 'Восстановлена', 3, 'restore')], 3)).applied, ['restore']);
  assert.equal(summary().live, 1);
});

test('Ошибка внутри транзакции откатывает пакет. Потеря ответа допускает точный повтор', async t => {
  const { a, db, DB, sync, summary, row } = await fixture(t);
  const changes = [pet(), pet('x')];
  db.exec("CREATE TRIGGER fail_second BEFORE INSERT ON sync_ops WHEN NEW.op = 'add-x' BEGIN SELECT RAISE(ABORT, 'test'); END");
  assert.equal((await sync(a, changes)).status, 500);
  assert.deepEqual(summary(), { rev: 0, protocol: 1, live: 0, total: 0, ops: 0 });
  db.exec('DROP TRIGGER fail_second');
  const original = DB.batch;
  DB.batch = async statements => {
    const result = await original(statements);
    if (statements.some(s => s.sql.includes('INSERT INTO sync_ops'))) {
      DB.batch = original;
      throw new Error('test response lost');
    }
    return result;
  };
  assert.equal((await sync(a, changes)).status, 500);
  const committed = { rev: 2, protocol: 2, live: 2, total: 2, ops: 2 };
  assert.deepEqual(summary(), committed);
  const retry = await sync(a, changes);
  assert.deepEqual(retry.applied, ['add-p', 'add-x']);
  assert.deepEqual(retry.items, [row('pet', 'p'), row('pet', 'x')]);
  assert.deepEqual(summary(), committed);
});

for (const n of [0, 999, 1000, 1001]) {
  test('Курсор при вставке после выборки из ' + n + ' строк не пропускает питомца', async t => {
    const { a, b, DB, sync, seed, row } = await fixture(t);
    seed(n);
    const original = DB.batch;
    DB.batch = async statements => {
      const result = await original(statements);
      if (statements.some(s => s.sql.includes('AS available'))) {
        DB.batch = original;
        const inserted = await sync(b, [pet()], n);
        assert.equal(inserted.cursor, n + 1);
      }
      return result;
    };
    const first = await sync(a);
    assert.equal(first.cursor, Math.min(n, 1000));
    assert.equal(first.items.length, Math.min(n, 1000));
    assert.equal(first.more, n > 1000);
    const second = await sync(a, [], first.cursor);
    assert.deepEqual(second.items.filter(r => r.kind === 'pet'), [row('pet', 'p')]);
    assert.equal(second.cursor, n + 1);
    assert.equal(first.items.length + second.items.length, n + 1);
    const empty = await sync(a, [], second.cursor);
    assert.equal(empty.cursor, n + 1);
    assert.equal(empty.more, false);
    assert.deepEqual(empty.items, []);
  });
}

test('Echo после страницы и до курсора не продвигает курсор и не дублирует строки', async t => {
  const { a, sync, seed } = await fixture(t);
  seed(1001);
  const first = await sync(a, [pet()]);
  assert.equal(first.cursor, 1000);
  assert.equal(first.more, true);
  assert.equal(first.items.length, 1001);
  assert.equal(first.items.at(-1).rev, 1002);
  const next = await sync(a, [pet(), remove('weight', 'w1', 0, 'stale')], first.cursor);
  assert.equal(next.cursor, 1002);
  assert.deepEqual(next.items.map(r => r.rev), [1001, 1002, 1]);
  assert.deepEqual(next.applied, ['add-p']);
});

test('Последнее место при двух одновременных запросах. Правки, повторы, смешанная замена и отменённое создание', async t => {
  const { a, b, sync, DB, seed, summary, row } = await fixture(t);
  seed(4999);
  // Останавливаем А после подсчёта. Б займёт место, прежде чем А продолжит.
  const original = DB.batch;
  let release, ready;
  const counted = new Promise(resolve => { ready = resolve; });
  const pause = new Promise(resolve => { release = resolve; });
  DB.batch = async statements => {
    const result = await original(statements);
    if (statements.some(s => s.sql.includes('COUNT(*) AS n FROM items'))) {
      DB.batch = original;
      ready();
      await pause;
    }
    return result;
  };
  const late = sync(a, [pet('x')], 4999);
  await counted;
  const winner = await sync(b, [pet()], 4999);
  release();
  assert.equal(winner.cursor, 5000);
  assert.deepEqual(await late, { status: 413, error: 'journal_full', index: 0 });
  assert.equal(row('pet', 'x'), undefined);
  assert.deepEqual(summary(), { rev: 5000, protocol: 2, live: 5000, total: 5000, ops: 1 });
  const edit = pet('p', 'Новое имя', 5000, 'edit');
  const rejected = await sync(a, [edit, pet('x'), remove('weight', 'w1', 0, 'stale')], 5000);
  assert.deepEqual(rejected, { status: 413, error: 'journal_full', index: 1 });
  assert.equal(row('pet', 'p').rev, 5000);
  assert.equal(row('weight', 'w1').deleted, false);
  assert.equal((await sync(b, [edit], 5000)).cursor, 5001);
  assert.equal((await sync(b, [edit], 5001)).cursor, 5001);
  const mixed = [pet('x'), remove('weight', 'w1', 1, 'free'), remove('weight', 'cancelled', 0, 'cancel')];
  const replace = await sync(a, mixed, 5001);
  assert.equal(replace.cursor, 5004);
  assert.equal(replace.items[2].deleted, true);
  assert.equal((await sync(a, mixed, 5004)).cursor, 5004);
  assert.deepEqual(summary(), { rev: 5004, protocol: 2, live: 5000, total: 5002, ops: 5 });
  const del = remove('pet', 'x', 5002, 'del-x');
  assert.equal((await sync(a, [del], 5004)).cursor, 5005);
  assert.equal((await sync(a, [del], 5005)).cursor, 5005);
  assert.equal(summary().live, 4999);
  assert.equal((await sync(a, [pet('x', 'Снова', 5005, 'restore')], 5005)).cursor, 5006);
  assert.equal(summary().live, 5000);
});

test('Старая очередь, невозможная дата и ошибочная операция не блокируют повтор после исправления', async t => {
  const { a, sync, summary, row, api } = await fixture(t);
  const visit = { id: 'rx', pet: 'p', date: day, type: 'visit', title: 'Визит',
    concl: 'x"'.repeat(750), meds: '\\я'.repeat(750), note: '\u0001'.repeat(300) };
  assert.ok(JSON.stringify(visit).length > 4000);
  const weight = { id: 'kg', kind: 'weight', data: { id: 'kg', date: day, kg: 5.1, pet: 'p' }, ts: 1, base: 0, op: 'kg' };
  const valid = record(visit, 'visit');
  for (const invalid of [
    { ...valid, data: { ...visit, date: '2026-02-29' } },
    { ...valid, data: { ...visit, sourceId: ' /' } },
    { ...valid, data: { ...visit, ts: valid.ts + 1 } },
    { ...valid, base: -1 }, { ...valid, base: 1.1 }, { ...valid, base: undefined },
    { ...valid, op: '' }, { ...valid, op: 'add-p' }, { ...valid, op: 'x'.repeat(65) },
    { ...valid, op: undefined }, { ...valid, deleted: true }, { ...valid, ts: -1 },
    pet('p', 'Дубликат', 0, 'another'),
    { ...weight, data: { ...weight.data, kg: 0 } }
  ]) {
    assert.deepEqual(await sync(a, [pet(), invalid, weight]), { status: 400, error: 'bad_change', index: 1 });
  }
  assert.deepEqual(await sync(a, [], 0, 3), { status: 400, error: 'bad_protocol' });
  assert.deepEqual(await sync(a, [], -1), { status: 400, error: 'bad_sync' });
  assert.equal((await sync(a, Array(201).fill(null))).error, 'too_many_changes');
  assert.equal((await api(a, 'POST', 'sync', { changes: [], since: 0, over: 'я'.repeat(500_000) })).error, 'too_big');
  assert.deepEqual(summary(), { rev: 0, protocol: 1, live: 0, total: 0, ops: 0 });
  const repaired = await sync(a, [pet(), valid, weight]);
  assert.equal(repaired.status, 200);
  assert.equal(repaired.cursor, 3);
  assert.deepEqual(repaired.items, [row('pet', 'p'), row('record', 'rx'), row('weight', 'kg')]);
  assert.deepEqual(row('record', 'rx').data, visit);
  assert.equal((await sync(a, [pet(), valid, weight], 3)).cursor, 3);
});

test('Двоим доступны события обоих устройств, отмена и повтор решения при одинаковых часах', async t => {
  const { a, b, sync, summary, row } = await fixture(t);
  const original = course();
  await sync(a, [pet(), record(original, 'start')]);
  const mine = structuredClone(original), theirs = structuredClone(original);
  courseAction(mine, 'take', day, 'A', 'a1', 123);
  courseAction(mine, 'take', day, 'A', 'a2', 123);
  courseAction(theirs, 'take', day, 'Б', 'b1', 123);
  const entered = await sync(a, [record(mine, 'two', 2)], 2);
  const stale = await sync(b, [record(theirs, 'one', 2)], 2);
  assert.deepEqual(stale.applied, []);
  assert.deepEqual(stale.items, entered.items);
  const merged = reconcile(original, theirs, stale.items[0].data).value;
  assert.equal(merged.events.length, 3);
  const joined = await sync(b, [record(merged, 'join', 3)], 3);
  assert.deepEqual(joined.items, [row('record', 'rx')]);
  const { reviews } = courseState(joined.items[0].data);
  assert.equal(reviews.length, 1);
  assert.equal(courseAction(merged, 'different', day, 'Б', 'decision', 124, reviews[0]), true);
  const decision = record(merged, 'confirmed', 4);
  assert.equal((await sync(a, [decision], 4)).cursor, 5);
  assert.equal((await sync(a, [decision], 5)).cursor, 5);
  assert.equal(row('record', 'rx').data.marks[day], 3);
  courseAction(merged, 'undo', day, 'Б', 'undo', 125);
  const undo = record(merged, 'undo-operation', 5);
  assert.equal((await sync(b, [undo], 5)).cursor, 6);
  assert.equal((await sync(b, [undo], 6)).cursor, 6);
  assert.deepEqual((await sync(a, [], 5)).items, [row('record', 'rx')]);
  assert.equal(row('record', 'rx').data.marks[day], 2);
  assert.equal(row('record', 'rx').data.events.length, 5);
  assert.deepEqual(summary(), { rev: 6, protocol: 2, live: 2, total: 2, ops: 6 });
});

test('События проверяются теми же правилами, что и у клиента. Старые отметки и выполнение с sourceId', async t => {
  const { a, sync, summary, row } = await fixture(t);
  const e = { id: 'take-1', day, by: '', at: 0, kind: 'take', slot: 1 };
  const same = { id: 'same', day, by: 'A', at: 100, kind: 'same', refs: ['take-1', 'take-2'] };
  const done = { id: 'done', day, by: 'Б', at: 100, kind: 'done' };
  for (const invalid of [
    [done], [null], [e, e], [{ ...e, day: '2026-02-29' }], [{ ...e, at: -1 }],
    [{ ...e, slot: undefined }], [{ ...e, slot: 2501 }], [{ ...e, refs: null }],
    [{ ...e, kind: 'unknown' }], [{ ...e, id: '/' }], [{ ...e, at: 0.1 }], [{ ...e, by: 'я'.repeat(31) }],
    [{ ...e, extra: true }], [{ ...same, refs: ['?'] }], [{ ...same, refs: Array(2501).fill('x') }],
    [{ ...same, slot: null }], Array(2501).fill(e),
    [e, same], [e, { ...same, refs: [e.id, e.id] }],
    [e, { ...e, id: 'take-2', slot: 2 }, same],
    [e, { id: 'undo', kind: 'undo', at: 1, by: '', day: '2028-03-01', refs: [e.id] }]
  ]) {
    assert.deepEqual(await sync(a, [pet(), record({ ...course(), events: invalid }, 'wrong')]),
      { status: 400, error: 'bad_change', index: 1 });
  }
  const inconsistent = record({ ...course(), events: [e], marks: {} }, 'inconsistent');
  assert.deepEqual(await sync(a, [inconsistent]), { status: 400, error: 'bad_change', index: 0 });
  const badMarks = record({ ...course(), marks: { [day]: 2501 } }, 'many');
  assert.deepEqual(await sync(a, [badMarks]), { status: 400, error: 'bad_change', index: 0 });
  const legacyMarks = record({ ...course(), marks: { [day]: 4 } }, 'legacy');
  assert.deepEqual(await sync(a, [legacyMarks]), { status: 400, error: 'bad_change', index: 0 });
  assert.equal(summary().total, 0);
  const goodCourse = record({ ...course(), events: [e, { ...e, id: 'take-2' }, same], marks: { [day]: 1 } }, 'course');
  const completion = record({ id: 'done1', type: 'groom', title: 'Уход', pet: 'p', date: day, sourceId: 'old', events: [done] }, 'done');
  const saved = await sync(a, [pet(), goodCourse, completion]);
  assert.equal(saved.status, 200);
  assert.deepEqual(row('record', 'rx').data, goodCourse.data);
  assert.deepEqual(row('record', 'done1').data, completion.data);
});

test('Лимит события в байтах UTF-8. Длинные истории читаются страницами, слишком большой echo отклоняется целиком', async t => {
  const { a, b, sync, summary, row } = await fixture(t);
  const events = Array.from({ length: 2500 }, (_, i) =>
    ({ id: 'e' + i, day, at: 0, by: 'я'.repeat(30), kind: 'take', slot: i + 1 }));
  const data = { ...course(), events, marks: { [day]: 2500 } };
  const huge = { ...data, events: events.map(e => ({ ...e, id: e.id.padStart(64, 'x') })) };
  assert.ok(Buffer.byteLength(JSON.stringify(huge)) > 480_000);
  assert.deepEqual(await sync(a, [record(huge, 'oversize')]), { status: 413, error: 'item_too_big', index: 0 });
  const count = 7;
  const deletions = [];
  for (let i = 1; i <= count; i++) {
    const id = 'rx' + i;
    const r = await sync(a, [record({ ...data, id }, 'add-' + id)], i - 1);
    assert.equal(r.cursor, i);
    assert.equal(row('record', id).data.events.length, 2500);
    deletions.push(remove('record', id, 0, 'del-' + id));
  }
  const first = await sync(b);
  assert.equal(first.more, true);
  assert.ok(first.cursor > 0 && first.cursor < count);
  const second = await sync(b, [], first.cursor);
  assert.equal(second.cursor, count);
  assert.equal(second.more, false);
  assert.equal(first.items.length + second.items.length, count);
  assert.deepEqual(await sync(b, [pet(), ...deletions], count), { status: 413, error: 'echo_too_big', index: first.cursor + 1 });
  assert.equal(summary().live, count);
  assert.equal((await sync(b, deletions.slice(0, 2), count)).items.length, 2);
});

test('Отзыв во время запроса и после него запрещает чтение и запись. Удаление чистит квитанции только этого журнала', async t => {
  const { a, b, db, DB, sync, summary, api } = await fixture(t);
  await sync(a, [pet()]);
  const other = await api(null, 'POST', 'journal', { name: 'В' });
  assert.equal((await sync(other, [pet('p', 'Другой журнал')])).cursor, 1);
  const original = DB.batch;
  DB.batch = async statements => {
    if (statements.some(s => s.sql.includes('INSERT INTO sync_ops'))) {
      DB.batch = original;
      const revoke = await api(a, 'DELETE', 'devices/' + b.deviceId);
      assert.equal(revoke.status, 200);
    }
    return original(statements);
  };
  const denied = { status: 401, error: 'session_revoked' };
  assert.deepEqual(await sync(b, [pet('blocked')]), denied);
  assert.deepEqual(await sync(b), denied);
  assert.deepEqual(await sync(b, [pet('blocked')]), denied);
  assert.deepEqual(summary(), { rev: 1, protocol: 2, live: 1, total: 1, ops: 1 });
  const ok = await sync(a, [pet('next')], 1);
  assert.equal(ok.cursor, 2);
  assert.equal(ok.members.length, 1);
  assert.equal((await api(a, 'DELETE', 'journal')).status, 200);
  assert.deepEqual(await api(a, 'DELETE', 'journal'), denied);
  assert.deepEqual(await sync(a), denied);
  for (const table of ['items', 'sync_ops', 'devices']) {
    assert.equal(db.prepare('SELECT count(*) AS n FROM ' + table + ' WHERE journal_id = ?').get(a.journalId).n, 0);
    assert.equal(db.prepare('SELECT count(*) AS n FROM ' + table + ' WHERE journal_id = ?').get(other.journalId).n, 1);
  }
  assert.equal((await sync(other)).items[0].data.name, 'Другой журнал');
  db.prepare('UPDATE sessions SET expires_at = 0 WHERE device_id = ?').run(other.deviceId);
  assert.deepEqual(await sync(other, [pet('new')]), { status: 401, error: 'session_expired' });
  assert.equal(db.prepare('SELECT count(*) AS n FROM items').get().n, 1);
});

test('Отзыв во время запроса на удаление сохраняет журнал семьи и блокирует повтор', async t => {
  const { a, b, sync, DB, summary, api, row } = await fixture(t);
  await sync(a, [pet()]);
  const original = DB.batch;
  DB.batch = async statements => {
    if (statements.some(s => s.sql.includes('DELETE FROM journals'))) {
      DB.batch = original;
      assert.equal((await api(a, 'DELETE', 'devices/' + b.deviceId)).status, 200);
    }
    return original(statements);
  };
  for (let i = 0; i < 2; i++) {
    assert.deepEqual(await api(b, 'DELETE', 'journal'), { status: 401, error: 'session_revoked' });
    assert.deepEqual(summary(), { rev: 1, protocol: 2, live: 1, total: 1, ops: 1 });
    assert.deepEqual((await sync(a)).items, [row('pet', 'p')]);
  }
});

test('Запрос старого браузера уже начался, пока другой участник перешёл на v2', async t => {
  const { a, b, sync, DB, summary, row } = await fixture(t);
  const original = DB.batch;
  DB.batch = async statements => {
    if (statements.some(s => s.sql.includes('INSERT INTO items'))) {
      DB.batch = original;
      assert.equal((await sync(a, [pet()])).cursor, 1);
    }
    return original(statements);
  };
  const legacy = { kind: 'pet', id: 'p', ts: Date.now(), data: { id: 'p', name: 'Устаревшая' } };
  assert.deepEqual(await sync(b, [legacy], 0, 1), { status: 409, error: 'update_required' });
  assert.deepEqual(summary(), { rev: 1, protocol: 2, live: 1, total: 1, ops: 1 });
  assert.equal(row('pet', 'p').data.name, pet().data.name);
});

test('Приём копии по частям не меняет живой журнал до последнего пакета', async t => {
  const {a,b,sync,api,db,summary}=await fixture(t);
  await sync(a,[pet('old')]);
  const send=(start,changes,id='copy',since=1)=>api(b,'POST','sync',{
    protocol:2,since,changes,restore:{id,start,count:3}
  });
  const first=[remove('pet','old',1,'remove-old'),pet('new')];
  const last=[record({id:'c',pet:'new',type:'visit',title:'Визит',date:day},'new-c')];
  const stage=await send(0,first);
  assert.equal(stage.status,200);
  assert.equal(stage.restored,false);
  assert.deepEqual((await sync(a)).items.map(i=>i.id),['old']);
  assert.equal(summary().rev,1);
  // Повтор после обрыва между частями.
  assert.equal((await send(0,first,'retry')).staged,2);
  assert.equal((await send(2,last,'retry')).restored,true);
  assert.deepEqual(summary(),{rev:4,protocol:2,live:2,total:3,ops:4});
  assert.equal(db.prepare('SELECT count(*) n FROM restore_parts').get().n,0);
  assert.deepEqual((await sync(a)).items.filter(i=>!i.deleted).map(i=>i.id),['new','c']);
  assert.equal((await send(0,first,'retry')).status,409);
  assert.equal(summary().rev,4);
});

test('Запись другого участника между частями блокирует замену целиком',async t=>{
  const {a,b,sync,api,summary}=await fixture(t);
  await sync(a,[pet('old')]);
  const send=(start,changes)=>api(b,'POST','sync',{protocol:2,since:1,changes,restore:{id:'stale',start,count:2}});
  assert.equal((await send(0,[remove('pet','old',1,'delete')])).staged,1);
  await sync(a,[pet('later')]);
  assert.equal((await send(1,[pet('new')])).status,409);
  assert.equal(summary().live,2);
  assert.deepEqual((await sync(a)).items.map(i=>i.id),['old','later']);
});

test('Отказ в конце замены откатывает все операции, отозванное устройство не оставляет частей',async t=>{
  const {a,b,api,db,sync,summary}=await fixture(t);
  await sync(a,[pet('old')]);
  const send=(start,changes)=>api(b,'POST','sync',{protocol:2,since:1,changes,restore:{id:'fail',start,count:2}});
  assert.equal((await send(0,[remove('pet','old',1,'delete')])).staged,1);
  db.exec("CREATE TRIGGER stop_restore BEFORE UPDATE OF rev ON journals BEGIN SELECT RAISE(ABORT,'test'); END");
  assert.equal((await send(1,[pet('new')])).status,500);
  assert.deepEqual(summary(),{rev:1,protocol:2,live:1,total:1,ops:1});
  db.exec('DROP TRIGGER stop_restore');
  assert.equal((await api(a,'DELETE','devices/'+b.deviceId)).status,200);
  assert.equal(db.prepare('SELECT count(*) n FROM restore_parts').get().n,0);
  assert.equal((await send(1,[pet('new')])).status,401);
  assert.equal(summary().rev,1);
});


test('Отключение и выход закрывают только неиспользованные приглашения этого устройства', async t => {
  const { db, api, a, b, sync } = await fixture(t);
  const own = await api(a, 'POST', 'invites');
  const other = await api(b, 'POST', 'invites');
  assert.equal(own.status, 200);
  assert.equal(other.status, 200);
  assert.equal((await api(a, 'DELETE', 'devices/' + b.deviceId)).status, 200);
  assert.equal((await sync(b)).error, 'session_revoked');
  assert.equal(db.prepare('SELECT count(*) AS n FROM invites').get().n, 1);
  assert.equal((await api(null, 'POST', 'join', { name: 'В', code: other.code })).error, 'bad_code');
  const c = await api(null, 'POST', 'join', { name: 'В', code: own.code });
  assert.equal(c.status, 200);
  assert.equal((await api(null, 'POST', 'join', { name: 'В', code: own.code })).error, 'bad_code');
  const pending = await api(c, 'POST', 'invites');
  assert.equal((await api(c, 'POST', 'leave')).status, 200);
  assert.equal(db.prepare('SELECT count(*) AS n FROM invites').get().n, 0);
  assert.equal((await api(null, 'POST', 'join', { name: 'Г', code: pending.code })).error, 'bad_code');
  assert.equal((await sync(a, [pet()])).items.length, 1);
});

test('Отзыв во время запроса не позволяет выдать приглашение и отключить владельца', async t => {
  const { db, DB, api, a, b, sync } = await fixture(t);
  const batch = DB.batch.bind(DB);
  for (const [method, target] of [['POST','invites'],['DELETE','devices/' + a.deviceId],['POST','recovery']]) {
    const current = target === 'invites' ? b : await api(null, 'POST', 'join', { name: 'Другой', code: a.recoveryKey });
    DB.batch = async statements => {
      if (statements.some(s => s.sql.includes('SELECT s.expires_at FROM sessions'))) {
        db.prepare('DELETE FROM devices WHERE id = ?').run(current.deviceId);
      }
      return batch(statements);
    };
    const result = await api(current, method, target);
    DB.batch = batch;
    assert.equal(result.status, 401);
    assert.equal(result.error, 'session_revoked');
    assert.equal((await sync(a)).members.length, 1);
    assert.equal(db.prepare('SELECT count(*) AS n FROM invites').get().n, 0);
  }
  assert.equal((await api(null, 'POST', 'join', { name: 'Другой', code: a.recoveryKey })).status, 200);
});


test('Подтверждение удаления относится к показанной семье версии журнала', async t => {
  const { a, b, sync, api, summary } = await fixture(t);
  const old = await sync(a, [pet()]);
  await sync(b, [record(course(), 'change-from-b')], old.cursor);
  const stale = await api(a, 'DELETE', 'journal', { revision: old.cursor });
  assert.equal(stale.status, 409);
  assert.equal(stale.error, 'changed_journal');
  assert.equal(summary().live, 2);
  assert.equal((await sync(b)).items.length, 2);
  const current = await sync(a);
  assert.equal((await api(a, 'DELETE', 'journal', { revision: current.cursor })).status, 200);
  assert.equal((await sync(b)).error, 'session_revoked');
});

test('Квитанции изменений подтверждают только операции своего журнала', async t => {
  const { a, b, sync, api } = await fixture(t);
  const other = await api(null, 'POST', 'journal', { name: 'Другой журнал' });
  await sync(a, [pet()]);
  const check = { protocol: 2, since: 0, changes: [], checkOps: ['add-p', 'absent'], restoreReceipt: 'add-p' };
  const yes = await api(b, 'POST', 'sync', check);
  assert.deepEqual(yes.checked, ['add-p']);
  assert.equal(yes.restoreCommitted, true);
  assert.equal(yes.pageCount, 1);
  const no = await api(other, 'POST', 'sync', check);
  assert.deepEqual(no.checked, []);
  assert.equal(no.restoreCommitted, false);
  assert.equal(no.pageCount, 0);
});

