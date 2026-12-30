import test from 'node:test';
import assert from 'node:assert/strict';
import {anniversary,birthdayNote,birthdayNear} from '../public/birthday.js';
import {change,fixture,packet} from './family-fixture.mjs';
import {sendReminders} from '../src/worker.js';

test('возраст, ближайшие две недели, правило 29 февраля',()=>{
  const pet={id:'cat',name:'Кошка',birth:'2024-02-29'};
  assert.equal(anniversary(pet,2025),'2025-02-28');
  assert.equal(anniversary({...pet,ext:{leap:'03-01'}},2025),'2025-03-01');
  assert.equal(anniversary(pet,2028),'2028-02-29');
  assert.equal(birthdayNear({...pet,birth:'2022-01-03'},'2026-12-30').days,4);
  assert.equal(birthdayNote({...pet,birth:''},'2025-02-28'),null);
  for (const [age,label] of [[1,'год'],[2,'года'],[5,'лет'],[11,'лет']]) {
    assert.equal(birthdayNote(pet,anniversary(pet,2024+age)).text,'День рождения · '+age+' '+label);
  }
});
test('поздравление только при согласии, приватность и одно сообщение на сутки',async t=>{
  const date=new Date('2027-03-01T08:01:00Z');
  t.mock.timers.enable({apis:['Date'],now:+date});
  const noNetwork=t.mock.method(globalThis,'fetch',()=>{throw new Error('Без сети');});
  const {DB,api,a,b}=await fixture(t);
  const c=change('pet',{id:'cat',name:'Синтетик',birth:'2024-02-29',ext:{leap:'03-01'}});
  assert.equal((await api(a,'sync',packet(c))).cursor,1);
  assert.equal((await api(a,'push/plan',{items:[],revision:1})).status,200);
  const calls=[];
  const send=()=>sendReminders({DB},date,async(s,m)=>{calls.push([s.device_id,m]);return 201;});
  assert.equal((await api(a,'push/birthday',{enabled:true})).status,409);
  for (const [who,tag] of [[a,'a'],[b,'b']]) {
    const sub=await api(who,'push/subscribe',{endpoint:'https://fcm.googleapis.com/synthetic/'+tag,
      keys:{p256dh:'t'.repeat(87),auth:'k'.repeat(22)},tz:'UTC',hour:8,hideDetails:who===b});
    assert.equal(sub.status,200);
  }
  await send();assert.deepEqual(calls,[]);
  assert.equal((await api(b,'push/birthday',{enabled:true})).enabled,true);
  const without=change('pet',{id:'cat',name:'Синтетик',birth:''},'clear-day',1);
  assert.equal((await api(a,'sync',packet(without))).cursor,2);
  assert.equal((await api(a,'push/plan',{items:[],revision:2})).status,200);
  await send();assert.deepEqual(calls,[]);
  assert.equal((await api(a,'sync',packet(change('pet',c.data,'restore-day',2)))).cursor,3);
  assert.equal((await api(a,'push/plan',{items:[],revision:3})).status,200);
  await send();await send();assert.equal(calls.length,1);
  assert.equal(calls[0][0],b.deviceId);
  assert.doesNotMatch(JSON.stringify(calls[0][1]),/Синтетик|рождения|лет|год/);
  assert.equal((await api(a,'push/birthday',{enabled:true})).enabled,true);
  await send();assert.equal(calls.length,2);
  assert.match(calls[1][1].body,/рождения · 3 года/);
  assert.equal(noNetwork.mock.callCount(),0);
});
