import test from 'node:test';
import assert from 'node:assert/strict';
import worker, { sendReminders } from '../src/worker.js';
import { localDB } from './local-db.mjs';

const origin = 'https://journal.test';
const reminder = day => ({ day, petId: 'p2', pet: 'Тест', text: 'Обработка' });

async function fixture(t) {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-31T23:00Z') });
  const { db, DB } = localDB();
  t.after(() => db.close());
  async function api(session, path, body) {
    const headers = { origin };
    if (session) Object.assign(headers, { cookie: session.cookie, 'x-hvostik-device': session.deviceId });
    const res = await worker.fetch(new Request(origin + '/api/' + path,
      { method: body ? 'POST' : 'GET', headers, body: JSON.stringify(body) }), { DB });
    const result = await res.json();
    if (res.headers.has('set-cookie')) result.cookie = res.headers.get('set-cookie').split(';')[0];
    return { status: res.status, ...result };
  }
  const a = await api(null, 'journal', { name: 'А' });
  const b = await api(null, 'join', { name: 'Б', code: a.recoveryKey });
  assert.equal((await api(b, 'session')).deviceId, b.deviceId);
  const sync = (session, changes) => api(session, 'sync', { protocol: 2, since: 0, changes });
  const add = id => ({ kind: 'pet', id, data: { id, name: 'Тест', ts: 1 }, ts: 1, base: 0, op: 'add-' + id });
  const { cursor, items } = await sync(a, [add('p1'), add('p2')]);
  assert.equal(cursor, 2);
  const rename = () => sync(b, [{ ...add('p2'), op: 'rename', base: items.find(i => i.id === 'p2').rev,
    data: { id: 'p2', name: 'Новое', ts: 1 } }]);
  const upload = (session, items, revision = cursor) => api(session, 'push/plan', { revision, items });
  const stored = () => db.prepare('SELECT data, updated_at FROM push_plans').get();
  return { db, DB, api, a, b, upload, stored, rename };
}

test('Потеря ответа и повтор дают одну запись. Ошибка в одном пункте не стирает весь план', async t => {
  const { db, DB, api, a, b, upload, stored, rename } = await fixture(t);
  const items = ['2028-02-28', '2028-02-29', '2028-03-03', '2028-03-07'].map(reminder);
  const changes = () => db.prepare('SELECT total_changes() AS n').get().n;
  const before = changes();
  const batch = DB.batch;
  DB.batch = async statements => {
    await batch(statements);
    throw new Error('Ответ потерян после COMMIT');
  };
  assert.equal((await upload(a, items)).status, 500);
  DB.batch = batch;
  assert.deepEqual(JSON.parse(stored().data), items);
  const snapshot = stored();
  t.mock.timers.tick(1000);
  const response = await upload(a, items);
  assert.deepEqual(response, { status: 200, ok: true, count: 4, revision: 2 });
  assert.deepEqual(stored(), snapshot);
  assert.deepEqual(await upload(b, items), response);
  assert.equal(changes(), before + 1);
  assert.equal((await api(a, 'push/plan', { items })).status, 400);
  for (const bad of [null, { day: '2027-02-29' }, { petId: 'p3' }, { petId: undefined },
    { pet: 'Чужой' }, { text: ' ' }, { text: 'a'.repeat(161) }]) {
    const result = await upload(a, [items[0], bad && { ...items[1], ...bad }]);
    assert.equal(result.status, 400);
    assert.equal(result.error, 'bad_plan');
  }
  assert.equal((await upload(a, Array(401).fill(items[0]))).status, 400);
  assert.equal((await upload(a, [], -1)).status, 400);
  assert.equal((await upload(a, [], 3)).status, 409);
  assert.equal((await rename()).cursor, 3);
  assert.deepEqual(await upload(a, []), { status: 409, error: 'stale_plan' });
  assert.deepEqual(stored(), snapshot);
  assert.equal((await upload(b, items, 3)).status, 400);
  assert.equal((await upload(b, Array(400).fill({ ...items[0], pet: 'Новое' }), 3)).count, 400);
  assert.equal(JSON.parse(stored().data).length, 400);
  assert.equal((await upload(b, [], 3)).count, 0);
  assert.deepEqual(JSON.parse(stored().data), []);
});

test('Запоздалый план не проходит, если журнал изменился между проверкой и записью', async t => {
  const { db, DB, a, upload, stored } = await fixture(t);
  await upload(a, [reminder('2027-01-01')]);
  const snapshot = stored();
  const batch = DB.batch;
  DB.batch = statements => {
    db.exec('UPDATE journals SET rev = rev + 1');
    return batch(statements);
  };
  assert.deepEqual(await upload(a, []), { status: 409, error: 'stale_plan' });
  assert.deepEqual(stored(), snapshot);
});

for (const order of ['АБ', 'БА']) test('Один журнал, два местных дня, загрузка ' + order, async t => {
  const { db, DB, api, a, b, upload, stored, rename } = await fixture(t);
  const moscow = '2027-01-01', west = '2026-12-31';
  // В памяти, без сетевого транспорта. Адреса — метки устройств для заглушки.
  const subscribe = (session, tz, hour) => db.prepare(`INSERT INTO push_subs
    (endpoint, device_id, journal_id, p256dh, auth, hour, tz, created_at) VALUES (?, ?, ?, '', '', ?, ?, 0)`)
    .run(tz, session.deviceId, a.journalId, hour, tz);
  subscribe(a, 'Europe/Moscow', 8);
  subscribe(b, 'America/Los_Angeles', 22);
  for (const device of order) {
    const days = device === 'А' ? [west, moscow] : ['2026-12-30', west, moscow];
    assert.equal((await upload(device === 'А' ? a : b, days.map(reminder))).status, 200);
  }
  assert.deepEqual(JSON.parse(stored().data).slice(-2), [west, moscow].map(reminder));
  const sent = [];
  const run = time => sendReminders({ DB }, new Date(time), async (s, msg) => {
    sent.push([s.tz, msg.tag]);
    return 201;
  });
  await run('2027-01-01T05:30Z');
  assert.deepEqual(sent, [['Europe/Moscow', 'hvostik-' + moscow]]);
  await run('2027-01-01T06:30Z');
  await run('2027-01-01T07:30Z');
  assert.deepEqual(sent, [['Europe/Moscow', 'hvostik-' + moscow], ['America/Los_Angeles', 'hvostik-' + west]]);
  assert.equal((await rename()).cursor, 3);
  const { log } = await api(b, 'push/log');
  assert.deepEqual(log.map(r => r.day), [moscow, west]);
  assert.deepEqual(log.map(r => r.sentAt), ['2027-01-01T05:30Z', '2027-01-01T06:30Z'].map(Date.parse));
  for (const row of log) assert.deepEqual(row.items, [{ petId: 'p2', pet: 'Тест', text: 'Обработка' }]);
  assert.equal(db.prepare('SELECT count(*) AS n FROM push_log').get().n, 2);
  const legacy = { pet: 'Тест', text: 'Ранее' };
  db.prepare('UPDATE push_plans SET data = ?').run(JSON.stringify([{ ...legacy, day: '2027-01-02' }]));
  await run('2027-01-02T05:30Z');
  assert.deepEqual((await api(b, 'push/log')).log[0].items, [legacy]);
});
