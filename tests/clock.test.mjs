import test from 'node:test';
import assert from 'node:assert/strict';
import {moments,resolveWall,slotsFor,wall} from '../public/clock.js';
import {slotAction} from '../public/journal.js';
test('Время курса — выбор при переводе часов, пропуск, часовой пояс устройства',()=>{
  const zone='Europe/Berlin';
  assert.equal(moments('2026-10-25','02:15',zone).length,2);
  assert.equal(resolveWall('2026-10-25','02:15',zone).problem,'fold');
  assert.equal(resolveWall('2026-03-29','02:15',zone).next,'03:00');
  const at=resolveWall('2026-03-29','02:15',zone,'next').at;
  assert.equal(wall(at,zone),'2026-03-29T03:00');
  assert.equal(wall(at,'UTC'),'2026-03-29T01:00');
  assert.equal(slotsFor('2026-12-30',1,['08:15','08:15'],zone).problem,'duplicate');
  assert.equal(slotsFor('2026-10-25',1,['02:15'],zone,{'2026-10-25T02:15':'last'}).slots.length,1);
});
test('Раздельные приёмы и отмена вечерней отметки',()=>{
  const day='2026-12-30',rx={perDay:2,type:'course',marks:{},ext:slotsFor(day,7,['20:45','08:15'],'UTC')};
  assert.equal(rx.ext.slots.length,14);
  assert.equal(slotAction(rx,'take',day,2,'Б','first'),true);
  assert.equal(slotAction(rx,'take',day,2,'А','repeat'),false);
  assert.equal(slotAction(rx,'take',day,1,'Б','second'),true);
  assert.equal(rx.marks[day],2);
  assert.equal(slotAction(rx,'undo',day,2,'Б','undo'),true);
  assert.deepEqual(rx.events.find(e=>e.kind==='undo').refs,['first']);
  assert.equal(rx.marks[day],1);
});

import {arrangeSlots} from '../public/clock.js';
import {validDetails} from '../public/details.js';
import {dailyTiming} from '../public/timing.js';
test('Полный курс на 120 дней и границы редактирования. Ошибочные данные не принимаются',()=>{
  const zone='Europe/Moscow',date='2026-12-30',now=Date.parse(date+'T22:00Z');
  const times=['07:45','11:30','16:45','21:00'];
  const plan=arrangeSlots(null,date,120,times,zone,{},now);
  const c={id:'a',type:'course',date,perDay:4,days:120,marks:{},ext:{zone,slots:plan.slots}};
  assert.equal(plan.slots.length,480);
  assert.equal(validDetails('record',c),true);
  assert.equal(dailyTiming(c,date,now).day,'2026-12-31');
  const edited=arrangeSlots(c,date,120,[...times.slice(0,3),'21:10'],zone,{},now);
  assert.equal(edited.slots[7].time,'21:00');
  assert.equal(edited.slots[11].time,'21:10');
  for(const extra of [{at:0},{day:'2022-01-01'},{position:2},{time:'23:55'},{token:'bad'}]) {
    const bad=structuredClone(c);
    Object.assign(bad.ext.slots[0],extra);
    assert.equal(validDetails('record',bad),false);
  }
});
