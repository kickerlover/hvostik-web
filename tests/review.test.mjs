import test from 'node:test';
import assert from 'node:assert/strict';
import {choiceFor,compareChanges} from '../public/review.js';
import {validDetails} from '../public/details.js';

const visit=(date,time,zone,at)=>({id:'m',pet:'p',type:'visit',title:'План',date,nextDate:date,ext:{
  planned:true,time,zone,instant:Date.parse(at)
}});

test('Запланированный визит. При несовместимых дате, часах и поясе можно выбрать цельную версию',()=>{
  const base=visit('2027-01-03','10:15','Europe/Moscow','2027-01-03T07:15Z');
  const a=visit('2027-01-04','10:15','Europe/Moscow','2027-01-04T07:15Z');
  const b=visit('2027-01-03','14:30','Asia/Tbilisi','2027-01-03T10:30Z');
  for(const [mine,remote] of [[a,b],[b,a]]) {
    const result=compareChanges('record',base,mine,remote);
    assert.ok(result.conflict);
    for(const preferMine of [true,false]) {
      const row=choiceFor('record',base,mine,remote,result,preferMine);
      assert.equal(row.whole,true);
      assert.equal(row.invalid,false);
      assert.equal(validDetails('record',row.value),true);
      assert.deepEqual(row.value,preferMine?mine:remote);
    }
  }
});

test('Несогласованный перенос и смена времени не порождают неверный момент',()=>{
  const base=visit('2027-01-03','10:15','UTC','2027-01-03T10:15Z');
  const mine=visit('2027-01-03','11:30','UTC','2027-01-03T11:30Z');
  const remote={...base,snooze:'2027-01-04',ext:{...base.ext,instant:Date.parse('2027-01-04T10:15Z')}};
  const r=compareChanges('record',base,mine,remote);
  assert.ok(r.conflict);
  for(const local of [false,true]) assert.deepEqual(choiceFor('record',base,mine,remote,r,local).value,local?mine:remote);
});

test('Приём сохранён, разрешено поменять только будущее время',()=>{
  const plan=times=>({id:'c',pet:'p',type:'course',date:'2027-01-03',days:2,perDay:1,events:[],marks:{},ext:{
    zone:'UTC',slots:times.map((time,i)=>({time,zone:'UTC',day:'2027-01-0'+(3+i),position:1,at:Date.parse('2027-01-0'+(3+i)+'T'+time+'Z')}))
  }});
  const base=plan(['08:00','08:00']);
  const actual={...base,events:[{kind:'take',at:1,slot:1,by:'Семья',id:'t',day:base.date}],marks:{[base.date]:1}};
  for (const [first,protectedDay] of [['08:00',false],['10:00',true]]) {
    const change=plan([first,'11:00']);
    const result=compareChanges('record',base,change,actual);
    assert.equal(!!result.conflict,protectedDay);
    const value=protectedDay?choiceFor('record',base,change,actual,result,true).value:result.value;
    assert.equal(validDetails('record',value),true);
    assert.equal(value.ext.slots[0].time,'08:00');
    if(!protectedDay) assert.equal(value.ext.slots[1].time,'11:00');
    assert.deepEqual(value.events,actual.events);
  }
});
