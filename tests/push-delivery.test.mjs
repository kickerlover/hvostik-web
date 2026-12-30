import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import worker, { sendReminders } from '../src/worker.js';
import { localDB, seedEarlierFamily, finishMigrations } from './local-db.mjs';

const day = '2027-01-08', tomorrow = '2027-01-09';
const item = (text = 'Проверка', date = day) => ({ day: date, petId: 'p', pet: 'Тест', text });
const snapshot = ({ petId, pet, text }) => ({ petId, pet, text });
const origin = 'https://journal.test';
const time = (hhmm, date = day) => new Date(date + 'T' + hhmm + ':00Z');

// Worker.fetch работает в процессе. Разрешённый по формату адрес нужен только
// валидатору подписки. Настоящий транспорт заблокирован во всех сценариях.
async function fixture(t, { through, subscribe = true, items = [item()] } = {}) {
  const { db, DB } = localDB({ through });
  t.after(() => db.close());
  t.mock.timers.enable({ apis: ['Date'], now: +time('09:00') });
  const network = t.mock.method(globalThis, 'fetch', () => { throw new Error('Без сети'); });
  t.after(() => assert.equal(network.mock.callCount(), 0));
  async function api(session, path, body, method = body === undefined ? 'GET' : 'POST') {
    const headers = { origin };
    if (session) Object.assign(headers, { cookie: session.cookie, 'x-hvostik-device': session.deviceId });
    const res = await worker.fetch(new Request(origin + '/api/' + path,
      { method, headers, body: JSON.stringify(body) }), { DB });
    const data = await res.json();
    if (res.headers.has('set-cookie')) data.cookie = res.headers.get('set-cookie').split(';')[0];
    return { status: res.status, ...data };
  }
  let a, b;
  if (through < 7) ({ a, b } = seedEarlierFamily(db));
  else {
    a = await api(null, 'journal', { name: 'А' });
    b = await api(null, 'join', { name: 'Б', code: a.recoveryKey });
    assert.equal((await api(b, 'session')).deviceId, b.deviceId);
  }
  const syncPet = id => api(a, 'sync', { protocol: 2, since: 0, changes: [
    { kind: 'pet', id, data: { id, name: 'Тест', ts: 1 }, ts: 1, base: 0, op: 'add-' + id }
  ] });
  if (through === 5) {
    // Сервер новой версии отказывает в записи до установки полной схемы.
    assert.equal((await syncPet('p')).status,503);
    db.prepare("INSERT INTO items(journal_id,kind,id,data,ts,rev,op) VALUES(?,'pet','p',?,1,1,'add-p')")
      .run(a.journalId,JSON.stringify({id:'p',name:'Тест',ts:1}));
    db.prepare('UPDATE journals SET rev=1,sync_protocol=2 WHERE id=?').run(a.journalId);
  } else assert.equal((await syncPet('p')).cursor,1);
  const plan = (items, revision = 1) => api(a, 'push/plan', { items, revision });
  const connect = (user, label = 'a', hour = 10, tz = 'UTC') => api(user, 'push/subscribe', {
    endpoint: 'https://fcm.googleapis.com/synthetic/' + label,
    keys: { p256dh: 'x'.repeat(87), auth: 'y'.repeat(22) }, hour, tz
  });
  const history = (user = a) => api(user, 'push/log');
  const calls = [];
  const run = (hhmm, result = 201, date = day) => sendReminders({ DB }, time(hhmm, date), async (s, msg) => {
    calls.push({ id: s.device_id, hhmm, body: msg.body });
    return typeof result === 'function' ? result(s) : result;
  });
  if (subscribe) {
    assert.equal((await connect(a)).status, 200);
    assert.equal((await plan(items)).status, 200);
  }
  const count = table => db.prepare('SELECT count(*) AS n FROM ' + table).get().n;
  return { db, DB, api, a, b, connect, history, run, calls, count, plan, syncPet };
}

test('У01, У08. Разные устройства, одна общая запись и одна попытка на устройство за час', async t => {
  const { api, a, b, connect, history, run, calls, count, db } = await fixture(t);
  assert.equal((await connect(b)).status, 409);
  assert.equal((await connect(b, 'b')).status, 200);
  assert.equal((await history(null)).status, 401);
  assert.equal(count('push_subs'), 2);
  await run('10:00', s => s.device_id === a.deviceId ? 201 : 503);
  const first = await history();
  assert.deepEqual(first.subscription, { hour: 10, tz: 'UTC' });
  assert.deepEqual(first.coveredDays, [day]);
  assert.equal(first.truncated, false);
  assert.equal(first.log.length, 1);
  assert.equal(first.deliveries.length, 2);
  const row = { day, deviceId: b.deviceId, deviceName: 'Б', me: false, status: 'retryable',
    attempts: 1, lastAttemptAt: +time('10:00'), lastAttemptHour: 10, hour: 10, tz: 'UTC',
    items: [snapshot(item())] };
  assert.deepEqual(first.deliveries.find(x => !x.me), row);
  assert.deepEqual((await history(b)).deliveries.find(x => x.me), { ...row, me: true });
  assert.equal(first.deliveries.find(x => x.me).status, 'accepted');
  await api(a, 'push/unsubscribe', {});
  await connect(a, 'replacement', 11);
  await run('11:00');
  await run('12:00');
  const final = await history(b);
  assert.equal(calls.length, 3);
  assert.deepEqual(final.deliveries.find(x => x.me), { ...row, status: 'accepted', attempts: 2,
    me: true, lastAttemptAt: +time('11:00'), lastAttemptHour: 11 });
  assert.deepEqual(final.log, first.log);
  assert.equal(count('push_deliveries'), 2);
  assert.equal(db.prepare("SELECT sum(attempts) n FROM push_deliveries WHERE status='accepted'").get().n, 3);
});

test('У02. Пустая проверка и дело после 12:59 не создают попыток или ложного успеха', async t => {
  const { run, calls, count, plan, history, db } = await fixture(t, { items: [] });
  await run('10:00');
  await run('12:59');
  await plan([item()]);
  await run('13:00');
  assert.equal(calls.length, 0);
  assert.equal(count('push_deliveries'), 0);
  assert.deepEqual((await history()).log, []);
  assert.equal(db.prepare('SELECT last_day FROM push_subs').get().last_day, '');
});

test('У03. Параллельные запуски во время запроса и после ответа не превышают три попытки', async t => {
  const { run, calls, history, count } = await fixture(t);
  await run('09:59');
  for (const hour of ['10:00', '11:00', '12:00']) {
    await run(hour, async () => {
      assert.equal((await history()).deliveries[0].status, 'unknown');
      await Promise.all([run(hour), run(hour)]);
      return 503;
    });
    await Promise.all([run(hour), run(hour)]);
  }
  await run('13:00');
  assert.deepEqual(calls.map(x => x.hhmm), ['10:00', '11:00', '12:00']);
  const { deliveries } = await history();
  assert.equal(deliveries[0].attempts, 3);
  assert.equal(deliveries[0].status, 'failed');
  assert.equal(count('push_log'), 0);
});

test('У04. Потеря ответа закрывает дату без ложного принятия, завтра можно отправить', async t => {
  const { run, calls, history, count } = await fixture(t, { items: [item(), item('Ещё', tomorrow)] });
  await run('10:00', () => { throw new Error('Ответ потерян'); });
  await run('10:30');
  await run('11:00');
  assert.equal(count('push_log'), 0);
  assert.equal((await history()).deliveries[0].status, 'unknown');
  await run('10:00', 201, tomorrow);
  assert.deepEqual(calls.map(x => x.body), ['Проверка', 'Ещё']);
  assert.deepEqual((await history()).coveredDays, [tomorrow]);
});

for (const committed of [false, true]) test('У04. Сбой фиксации результата ' + (committed ? 'после' : 'до') + ' COMMIT', async t => {
  const { run, calls, history, count, DB } = await fixture(t);
  const batch = DB.batch;
  DB.batch = async statements => {
    if (committed) await batch(statements);
    throw new Error('Нет подтверждения записи');
  };
  await run('10:00');
  DB.batch = batch;
  await run('11:00');
  assert.equal(calls.length, 1);
  assert.equal(count('push_log'), committed ? 1 : 0);
  const [delivery] = (await history()).deliveries;
  assert.equal(delivery.status, committed ? 'accepted' : 'unknown');
  assert.equal(delivery.attempts, 1);
});

test('У05. После синхронизации ждём актуальную ревизию, в том числе при тех же делах', async t => {
  const { db, run, calls, plan, history, syncPet } = await fixture(t);
  await run('10:00', 503);
  assert.equal((await syncPet('p2')).cursor, 2);
  assert.deepEqual(await plan([item('Устарело')]), { status: 409, error: 'stale_plan' });
  await run('11:00');
  assert.equal(calls.length, 1);
  const stored = () => db.prepare('SELECT revision, data FROM push_plans').get();
  assert.equal(stored().revision, 1);
  assert.equal((await plan([item()], 2)).status, 200);
  assert.equal(stored().revision, 2);
  const before = db.prepare('SELECT total_changes() n').get().n;
  await plan([item()], 2);
  assert.equal(db.prepare('SELECT total_changes() n').get().n, before);
  await run('12:00');
  assert.equal(calls.length, 2);
  assert.equal((await history()).deliveries[0].status, 'accepted');
});

for (const change of ['plan', 'subscription', 'access']) test('У05, У07. Список устарел во время первой отправки — ' + change, async t => {
  const { db, run, calls, plan, connect, a, b, api, count } = await fixture(t);
  await connect(b, 'b');
  let changed;
  await run('10:00', async s => {
    const other = s.device_id === a.deviceId ? b : a;
    if (change === 'plan') changed = await plan([item('Новое')]);
    if (change === 'subscription') changed = await connect(other, 'new', 11);
    if (change === 'access') changed = await api(other, 'leave', {});
    return 201;
  });
  assert.equal(changed.status, 200);
  assert.equal(calls.length, 1);
  assert.equal(count('push_deliveries'), 1);
  await run('11:00');
  if (change === 'plan') assert.deepEqual(calls.map(x => x.body), ['Проверка', 'Новое']);
  if (change === 'subscription') assert.equal(calls.length, 2);
  if (change === 'access') {
    assert.equal(calls.length, 1);
    assert.equal(db.prepare('SELECT count(*) n FROM devices').get().n, 1);
  }
});

for (const code of [404, 410]) test('У07. Служба вернула ' + code + ' только для одной подписки', async t => {
  const { a, b, connect, history, run, calls, count } = await fixture(t);
  await connect(b, 'b');
  await run('10:00', s => s.device_id === a.deviceId ? code : 201);
  await run('11:00');
  assert.equal(calls.length, 2);
  assert.equal(count('push_subs'), 1);
  const own = await history();
  assert.equal(own.subscription, null);
  assert.equal(own.deliveries.find(x => x.me).status, 'expired');
  assert.equal(own.deliveries.find(x => !x.me).status, 'accepted');
  assert.deepEqual((await history(b)).subscription, { hour: 10, tz: 'UTC' });
});

test('У07. Запоздалый 410 не удаляет повторно созданную подписку даже по тому же адресу', async t => {
  const { a, connect, history, api, run, count } = await fixture(t);
  const responses = [];
  await run('10:00', async () => {
    responses.push((await api(a, 'push/unsubscribe', {})).status, (await connect(a)).status);
    return 410;
  });
  assert.deepEqual(responses, [200, 200]);
  assert.equal(count('push_subs'), 1);
  assert.deepEqual((await history()).subscription, { hour: 10, tz: 'UTC' });
});

test('У07. Отключение, отзыв и истечение сессии до повтора исключают отправку', async t => {
  const { a, b, db, connect, history, api, run, calls, count } = await fixture(t);
  await connect(b, 'b');
  await run('10:00', 503);
  assert.equal((await api(a, 'push/unsubscribe', {})).status, 200);
  assert.equal((await api(a, 'push/unsubscribe', {})).status, 200);
  db.prepare('UPDATE sessions SET expires_at = ? WHERE device_id = ?').run(+time('10:59'), b.deviceId);
  await run('11:00');
  assert.equal(calls.length, 2);
  assert.equal((await api(a, 'devices/' + b.deviceId, undefined, 'DELETE')).status, 200);
  assert.deepEqual(await history(b), { status: 401, error: 'session_revoked' });
  await run('12:00');
  assert.equal(calls.length, 2);
  assert.equal(count('push_subs'), 0);
  assert.equal((await history()).deliveries.find(x => !x.me).deviceName, null);
});

test('После удаления журнала запоздалый успех не восстанавливает его историю', async t => {
  const { api, a, run, calls, count } = await fixture(t);
  let removed;
  await run('10:00', async () => {
    removed = await api(a, 'journal', { revision: 1 }, 'DELETE');
    return 201;
  });
  assert.deepEqual(removed, { status: 200, ok: true });
  assert.equal(calls.length, 1);
  for (const table of ['journals', 'push_subs', 'push_plans', 'push_log', 'push_deliveries']) assert.equal(count(table), 0);
});

for (const action of ['history', 'subscribe']) test('У07. Отзыв между проверкой сеанса и обращением к базе — ' + action, async t => {
  const { db, DB, a, b, connect, history, run, count } = await fixture(t);
  await run('10:00');
  const batch = DB.batch;
  DB.batch = async statements => {
    db.prepare('DELETE FROM devices WHERE id = ?').run(b.deviceId);
    return batch(statements);
  };
  const result = action === 'history' ? await history(b) : await connect(b, 'b');
  DB.batch = batch;
  assert.deepEqual(result, { status: 401, error: 'session_revoked' });
  assert.equal(count('push_subs'), 1);
  assert.equal((await history(a)).deliveries[0].status, 'accepted');
});

test('У09. 0005 → 0006 сохраняет прежнюю подписку, план, историю и закрытый день', async t => {
  const { a, api, history, db, run, calls, count, b, connect } = await fixture(t, { through: 5, subscribe: false });
  assert.deepEqual(await api(null, 'health'), { status: 503, error: 'db_unavailable' });
  const old = [{ pet: 'Тест', text: 'Ранее' }];
  db.prepare('INSERT INTO push_log VALUES(?,?,?,?)').run(a.journalId, day, JSON.stringify(old), +time('09:00'));
  db.prepare('INSERT INTO push_plans VALUES(?,?,?)').run(a.journalId, JSON.stringify([item()]), +time('09:30'));
  db.prepare("INSERT INTO push_subs VALUES('local',?,?, '', '', 10, 'UTC', ?, 1)").run(a.deviceId, a.journalId, day);
  db.exec(readFileSync(new URL('../migrations/0006_push_deliveries.sql', import.meta.url), 'utf8'));
  assert.deepEqual(await api(null, 'health'), { status: 503, error: 'db_unavailable' });
  db.exec(readFileSync(new URL('../migrations/0007_privacy.sql', import.meta.url), 'utf8'));
  finishMigrations(db,7);
  assert.deepEqual(await api(null, 'health'), { status: 200, ok: true });
  await run('10:00');
  assert.equal(calls.length, 0);
  assert.equal(count('push_deliveries'), 0);
  assert.equal(db.prepare('SELECT revision FROM push_plans').get().revision, 1);
  await connect(b, 'b');
  await run('11:00');
  assert.equal(calls.length, 1);
  const saved = await history();
  assert.deepEqual(saved.log, [{ day, sentAt: +time('09:00'), items: old }]);
  assert.deepEqual(saved.coveredDays, []);
  assert.equal(saved.deliveries[0].deviceId, b.deviceId);
  assert.deepEqual(saved.subscription, { hour: 10, tz: 'UTC' });
});

for (const before of [true, false]) test('У01, У09. Отключение и новый адрес после закрытия дня старым сервером ' + (before ? 'до' : 'после') + ' 0006', async t => {
  const { a, b, connect, api, db, run, calls, count, history } = await fixture(t, { through: 5, subscribe: false });
  const items = [item(), item('Ещё одно', tomorrow)];
  db.prepare('INSERT INTO push_plans VALUES(?,?,?)').run(a.journalId, JSON.stringify(items), +time('09:30'));
  db.prepare("INSERT INTO push_subs VALUES('local',?,?, '', '', 10, 'UTC', '', 1)").run(a.deviceId, a.journalId);
  const migrate = () => db.exec(readFileSync(new URL('../migrations/0006_push_deliveries.sql', import.meta.url), 'utf8'));
  if (!before) migrate();
  // Две записи прежнего обработчика, включая общую строку принятой отправки.
  db.prepare("UPDATE push_subs SET last_day = ? WHERE endpoint = 'local'").run(day);
  db.prepare('INSERT INTO push_log VALUES(?,?,?,?)').run(a.journalId, day, JSON.stringify([snapshot(item())]), +time('10:00'));
  if (before) migrate();
  db.exec(readFileSync(new URL('../migrations/0007_privacy.sql', import.meta.url), 'utf8'));
  finishMigrations(db,7);
  await run('10:15');
  assert.equal((await api(a, 'push/unsubscribe', {})).status, 200);
  assert.equal(count('push_subs'), 0);
  assert.equal((await connect(a, 'new-address', 11)).status, 200);
  await run('11:00');
  assert.equal(calls.length, 0);
  assert.equal(count('push_deliveries'), 0);
  assert.equal((await history()).log.length, 1);
  assert.equal(db.prepare('SELECT last_day FROM push_subs').get().last_day, day);
  assert.equal((await connect(b, 'other-device', 12)).status, 200);
  await run('12:00');
  assert.deepEqual(calls.map(c => c.id), [b.deviceId]);
  await run('11:00', 201, tomorrow);
  assert.deepEqual(calls.map(c => c.id), [b.deviceId, a.deviceId]);
  assert.equal(calls[1].body, 'Ещё одно');
});

for (const removed of [true, false]) test('У05. Переход на 0006 после ' + (removed ? 'удаления' : 'переименования') + ' питомца до обновления плана', async t => {
  const { a, api, db, run, calls, plan, syncPet } = await fixture(t, { through: 5, subscribe: false });
  const old = JSON.stringify([item('Ранее')]);
  db.prepare('INSERT INTO push_plans VALUES(?,?,?)').run(a.journalId, old, +time('09:10'));
  db.prepare("INSERT INTO push_subs VALUES('local',?,?, '', '', 10, 'UTC', '', 1)").run(a.deviceId, a.journalId);
  const change = removed ? { deleted: true } : { data: { id: 'p', name: 'Новое', ts: 2 } };
  const result = await api(a, 'sync', { protocol: 2, since: 1, changes: [
    { kind: 'pet', id: 'p', base: 1, ts: 2, op: 'change-p', ...change }
  ] });
  assert.equal(result.status,503);
  db.prepare("UPDATE items SET data=?,deleted=?,ts=2,rev=2,op='change-p' WHERE journal_id=? AND id='p'")
    .run(removed?null:JSON.stringify(change.data),Number(removed),a.journalId);
  db.prepare('UPDATE journals SET rev=2 WHERE id=?').run(a.journalId);
  db.exec(readFileSync(new URL('../migrations/0006_push_deliveries.sql', import.meta.url), 'utf8'));
  const saved = db.prepare('SELECT data, revision FROM push_plans').get();
  assert.equal(saved.data, old);
  assert.equal(saved.revision, null);
  db.exec(readFileSync(new URL('../migrations/0007_privacy.sql', import.meta.url), 'utf8'));
  finishMigrations(db,7);
  await run('10:00');
  assert.equal(calls.length, 0);
  // The skipped check must not consume this device's opportunity to send the next valid plan.
  assert.equal((await syncPet('p2')).cursor, 3);
  assert.equal((await plan([{ ...item('Актуально'), petId: 'p2' }], 3)).status, 200);
  await run('11:00');
  assert.deepEqual(calls.map(c => c.body), ['Актуально']);
});

test('Окончательный отказ и неизвестный ответ не разрешают автоматический повтор', async t => {
  const { a, b, connect, history, run, calls, count } = await fixture(t);
  await connect(b, 'b');
  await run('10:00', s => s.device_id === a.deviceId ? 403 : 0);
  await run('11:00');
  assert.equal(calls.length, 2);
  assert.equal(count('push_log'), 0);
  assert.deepEqual((await history()).deliveries.map(x => x.status).sort(), ['failed', 'unknown']);
});

test('История ограничена по объёму, строки своего устройства сохранены, чужой журнал не виден', async t => {
  const { a, db, run, history, api, count } = await fixture(t);
  await run('10:00');
  db.prepare(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i < 270)
    INSERT INTO push_deliveries SELECT journal_id, 'local-' || i, day, attempts, last_attempt_at + i,
      last_attempt_hour, hour, tz, items, status FROM push_deliveries CROSS JOIN n`).run();
  const result = await history();
  assert.equal(result.truncated, true);
  assert.equal(result.deliveries.length, 270);
  assert.equal(result.deliveries.find(x => x.me).deviceId, a.deviceId);
  const outside = await api(null, 'journal', { name: 'Другой' });
  assert.deepEqual(await history(outside), { status: 200, log: [], deliveries: [], coveredDays: [],
    subscription: null, truncated: false });
  await run('10:00', 201, '2027-04-10');
  assert.equal(count('push_deliveries'), 0);
  assert.equal(count('push_log'), 0);
});
