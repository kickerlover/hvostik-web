import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { sendReminders } from '../src/worker.js';
import { localDB } from './local-db.mjs';

// Real SQLite, synthetic subscriptions and an in-process transport. No outgoing requests.
const day = '2027-01-08';
const tomorrow = '2027-01-09';
const item = (text = 'Обработка', date = day) => ({ day: date, text, petId: 'p', pet: 'Тест' });

function setup(t, start = 8) {
  const { db, DB } = localDB();
  t.after(() => db.close());
  t.mock.method(globalThis, 'fetch', () => { throw new Error('Внешняя отправка запрещена'); });
  const calls = [];
  db.exec("INSERT INTO journals (id,created_at,recovery_hash) VALUES ('j',0,'test')");
  const add = id => {
    db.prepare("INSERT INTO devices (id, journal_id, token_hash, name, created_at, last_seen) VALUES (?, 'j', ?, ?, 0, 0)").run(id, id, id);
    db.prepare("INSERT INTO sessions(token_hash,device_id,expires_at) VALUES (?,?,?)").run(id, id, Date.parse('2029-01-01'));
    db.prepare(`INSERT INTO push_subs (endpoint,device_id,journal_id,p256dh,auth,hour,tz,created_at)
      VALUES (?,?,'j','','',?,'UTC',0)`).run('local-' + id, id, start);
  };
  add('a');
  const plan = items => db.prepare("INSERT OR REPLACE INTO push_plans(journal_id,data,updated_at) VALUES('j',?,1)")
    .run(JSON.stringify(items));
  const run = (time, result = 201, date = day) => sendReminders({ DB }, new Date(date + 'T' + time + ':00Z'),
    async (s, msg) => {
      calls.push({ device: s.device_id, time, body: msg.body });
      return typeof result === 'function' ? result(s, msg) : result;
    });
  const accepted = () => db.prepare("SELECT day,items FROM push_log WHERE journal_id = 'j' ORDER BY day").all();
  return { db, calls, add, plan, run, accepted };
}

test('Скрытый текст доходит до показа в Service Worker без клички и дела', async t => {
  const { db, add, plan, run } = setup(t);
  add('b');
  db.exec("UPDATE devices SET hide_details=1 WHERE id='b'");
  plan([item('Название дела')]);
  // Запускаем обработчик push без браузерного разрешения и системной отправки.
  const listeners = {}, shown = new Map();
  await run('08:00', async (sub, message) => {
    const self = {
      addEventListener(type, cb) { listeners[type] = cb; },
      registration: { async showNotification(title, options) {
        shown.set(sub.device_id, { title, ...options });
      } }
    };
    runInNewContext(readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8'), { self });
    let task;
    listeners.push({ data: { json: () => message }, waitUntil(promise) { task = promise; } });
    await task;
    return 201;
  });
  assert.equal(shown.size, 2);
  assert.equal(shown.get('a').title, 'Тест');
  assert.equal(shown.get('a').body, 'Название дела');
  assert.equal(shown.get('b').title, 'Напоминание');
  assert.equal(shown.get('b').body, 'Подробности в приложении.');
  assert.doesNotMatch(JSON.stringify(shown.get('b')), /Тест|Название дела/);
  assert.equal(shown.get('a').data.url,'/#/notice/p');
  assert.equal(shown.get('b').data.url,'/#/notice');
});

test('Переход из уведомления ведёт к проверке прав и не меняет открытую форму', async () => {
  const handlers={},opened=[];
  const self={clients:{async openWindow(url){opened.push(url);}},addEventListener(key,fn){handlers[key]=fn;}};
  runInNewContext(readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8'), { self });
  let closed=0,task;
  for (const url of ['/#/notice/two','/#/notice','/#/pet/old','https://invalid.example','/#/notice/../secret',undefined]){
    handlers.notificationclick({notification:{close(){closed++;},data:{url}},waitUntil(p){task=p;}});
    await task;
  }
  assert.equal(closed,6);
  assert.deepEqual(opened,['/#/notice/two','/#/notice','/#/notice/old','/#/notice','/#/notice','/#/notice']);
});

test('Временный отказ, успех и следующий запуск дают две попытки и одно подтверждение', async t => {
  const { plan, run, calls, accepted } = setup(t);
  plan([item()]);
  await run('08:00', 503);
  assert.equal(accepted().length, 0);
  await run('08:30');
  assert.equal(calls.length, 1);
  await run('09:00');
  await run('10:00');
  assert.deepEqual(calls.map(x => x.time), ['08:00', '09:00']);
  assert.equal(accepted().length, 1);
  assert.deepEqual(JSON.parse(accepted()[0].items), [{ petId: 'p', pet: 'Тест', text: 'Обработка' }]);
});

test('Пустой запуск оставляет окно для дела, добавленного позже', async t => {
  const { plan, run, calls, accepted } = setup(t);
  await run('08:00');
  plan([item('Визит')]);
  await run('09:00');
  await run('10:00');
  assert.deepEqual(calls.map(x => x.time), ['09:00']);
  assert.equal(accepted().length, 1);
});

test('При повторе берётся свежий план, отменённое дело не отправляется', async t => {
  const { plan, run, calls } = setup(t);
  plan([item('Старое')]);
  await run('08:00', 503);
  plan([]);
  await run('09:00');
  plan([item('Новое')]);
  await run('10:00');
  assert.deepEqual(calls.map(x => x.body), ['Старое', 'Новое']);
});

test('Успех одного устройства не мешает другому повторить отправку', async t => {
  const { add, plan, run, calls } = setup(t);
  add('b');
  plan([item()]);
  await run('08:00', s => s.device_id === 'a' ? 201 : 503);
  await run('09:00');
  assert.deepEqual(calls.map(x => x.device + x.time).sort(), ['a08:00', 'b08:00', 'b09:00']);
});

test('В последнем часу суток не расходуем ни первый, ни второй час нового дня', async t => {
  const { plan, run, calls } = setup(t, 23);
  plan([item(), item('Завтра', tomorrow)]);
  await run('23:00', 503);
  await run('00:00', 201, tomorrow);
  await run('01:00', 201, tomorrow);
  await run('23:00', 201, tomorrow);
  assert.deepEqual(calls.map(x => x.body), ['Обработка', 'Завтра']);
});
