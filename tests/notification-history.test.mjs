import test from 'node:test';
import assert from 'node:assert/strict';
import { deliveryRows, latestNotification, notificationHistory } from '../public/notification-history.js';

const items = [{ pet: 'Тест', petId: 'p', text: 'Визит' }];
const sent = { day: '2027-01-08', sentAt: 100, items };
const first = { day: sent.day, deviceId: 'a', me: true, status: 'accepted', attempts: 1, lastAttemptAt: 100, items };
const other = { ...first, deviceId: 'b', me: false, status: 'retryable', lastAttemptAt: 101 };

test('Общий архив не приписывается одному из участников', () => {
  const legacy = { ...sent, items: [{ pet: 'Тест', text: 'Прежняя запись' }] };
  const old = notificationHistory({ log: [legacy] });
  assert.deepEqual(old.pushLog, [legacy]);
  assert.deepEqual(deliveryRows({ pushLog: [legacy] }), []);
  assert.equal(latestNotification({ pushLog: [legacy] }), 100);
  const two = notificationHistory({ log: [legacy], deliveries: [other], coveredDays: [] });
  assert.deepEqual(two.pushLog, [legacy]);
  assert.deepEqual(deliveryRows(two), [other]);
});

test('Одно дело на двух устройствах занимает один список, статусы и время у каждого свои', () => {
  const meta = notificationHistory({ log: [sent], deliveries: [first, other], coveredDays: [sent.day] });
  assert.deepEqual(meta.pushLog, []);
  assert.deepEqual(meta.pushHistory.lists, [items]);
  assert.deepEqual(deliveryRows(JSON.parse(JSON.stringify(meta))), [other, first]);
  assert.equal(latestNotification(meta), 101);
});

test('Когда истории много, оставляем свежие полные строки и помечаем ограничение', () => {
  const large = { ...sent, items: [{ pet: 'Питомец', text: 'А'.repeat(500) }] };
  const limited = notificationHistory({ log: [large], deliveries: [other] }, 300);
  assert.deepEqual(deliveryRows(limited), [other]);
  assert.equal(limited.pushHistory.limited, true);
  assert.equal(notificationHistory({ log: [], truncated: true }).pushHistory.limited, true);
  assert.throws(() => notificationHistory({ log: null }), /incomplete/);
  assert.throws(() => notificationHistory({ log: [], deliveries: [{ ...other, status: 'bad' }] }), /incomplete/);
});
