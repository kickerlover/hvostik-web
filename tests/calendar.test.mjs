import test from 'node:test';
import assert from 'node:assert/strict';
import { addDays, addMonths, diffDays, dueDate, iso, parseIso, upcomingAt } from '../public/calendar.js';

const day = parseIso;
const due = (r, when) => iso(dueDate(day(r.date), r, day(when)));
const winter = { date: '2027-01-28', months: 1, season: '11-2' };

test('При повторе берём последний возможный день короткого месяца', () => {
  for (const [from, n, expected] of [['2026-01-31',1,'2026-02-28'], ['2028-01-31',1,'2028-02-29'],
    ['2028-02-29',12,'2029-02-28'], ['2026-12-31',2,'2027-02-28']]) {
    assert.equal(iso(addMonths(day(from), n)), expected);
  }
  assert.equal(iso(addDays(day('2026-12-31'),1)), '2027-01-01');
});

test('День календаря при переводе часов в обе стороны', () => {
  const prior = process.env.TZ;
  try {
    process.env.TZ = 'America/New_York';
    for (const date of ['2027-03-13','2027-11-06']) {
      const current = day(date);
      assert.equal(diffDays(addDays(current, 1), current), 1);
    }
  } finally { if (prior === undefined) delete process.env.TZ; else process.env.TZ = prior; }
});

test('Новый сезон не возрождает старую просрочку', () => {
  assert.equal(due(winter, '2027-02-28'), '2027-02-28');
  for (const now of ['2027-03-01','2027-07-04','2027-10-31','2027-11-01','2028-01-05']) {
    assert.equal(due(winter, now), '2027-11-01');
  }
  assert.equal(due({date:'2027-10-30',months:3,season:'3-11'},'2027-11-10'), '2028-03-01');
  assert.equal(due({date:'2027-06-15',months:3,season:'3-11'},'2027-07-14'), '2027-09-15');
});

test('Разовое исключение и перенос на новый сезон дают разные даты', () => {
  const opening = {...winter, snooze:'2027-11-01'}, once = {...winter, snooze:'2027-03-01'};
  for (const now of ['2027-02-28', '2027-03-01','2027-03-04']) {
    assert.equal(due(once, now), '2027-03-01');
    assert.equal(due(opening, now), '2027-11-01');
  }
  assert.equal(due(once, '2027-11-01'), '2027-11-01');
  assert.equal(due({...winter, date:'2028-01-31'}, '2028-02-28'), '2028-02-29');
});

test('Одноимённые визиты независимы, закрытие относится только к своему назначению', () => {
  const v = { pet:'a', type:'visit', title:'Осмотр', date:'2026-12-30' };
  const db = { pets:[{id:'a'},{id:'b'}], records:[
    {...v,id:'a1',nextDate:'2027-01-07'}, {...v,id:'a2',nextDate:'2027-01-09'},
    {...v,id:'a3',date:'2026-12-31',title:'Анализы'}, {...v,id:'b1',pet:'b',nextDate:'2027-01-03'}
  ] };
  const ids = () => upcomingAt(db, day('2026-12-31'), {pet:'a'}).map(u=>u.id);
  assert.deepEqual(ids(), ['a1','a2']);
  db.records.push({...v,id:'completion',sourceId:'a1',date:'2026-12-31'});
  assert.deepEqual(ids(), ['a2']);
  assert.deepEqual(upcomingAt(db, day('2026-12-31')).map(u=>u.id), ['b1','a2']);
});

test('Регулярные процедуры берут последнюю запись независимо от порядка загрузки', () => {
  const r = { pet:'a', type:'treatment', title:'Уход', date:'2026-12-31' };
  const db = { pets:[{id:'a'}], records:[
    {...r,id:'b',created:2,repDays:10}, {...r,id:'a',created:1,repDays:3}
  ] };
  for (let i=0; i<2; i++) {
    db.records.reverse();
    const list = upcomingAt(db,day('2026-12-31'));
    assert.equal(list.length,1);
    assert.equal(iso(list[0].next),'2027-01-10');
  }
  db.records.push({...r, id:'c',created:3,repDays:0});
  assert.equal(upcomingAt(db,day('2026-12-31')).length,0);
});
