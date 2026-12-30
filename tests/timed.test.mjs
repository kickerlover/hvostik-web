import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture,change,pet,packet} from './family-fixture.mjs';
import {sendTimed,nextAttempt} from '../src/timed.js';
import {sendReminders} from '../src/worker.js';
import {slotsFor} from '../public/clock.js';
import {slotAction} from '../public/journal.js';

const day='2027-01-21';
const at=hh=>new Date(day+'T'+hh+':00Z');
async function boot(t,times=['08:15','20:45'],days=2) {
  t.mock.timers.enable({apis:['Date'],now:+at('07:00')});
  const noNetwork=t.mock.method(globalThis,'fetch',()=>{throw new Error('Без сети');});
  t.after(()=>assert.equal(noNetwork.mock.callCount(),0));
  const f=await fixture(t),{a,b,api,db,DB}=f;
  const c={id:'rx',title:'Список',type:'course',pet:'cat',date:day,days,perDay:times.length,marks:{},
    ext:{zone:'UTC',...slotsFor(day,days,times,'UTC')}};
  const res=await api(a,'sync',packet(pet,change('record',c)));
  assert.equal(res.cursor,2,JSON.stringify([res.status,res.error]));
  assert.equal(db.prepare('SELECT count(*) n FROM timed_slots').get().n,times.length*days);
  const connect=async(user,tag,hideDetails=false)=>{
    const r=await api(user,'push/subscribe',{endpoint:'https://fcm.googleapis.com/synthetic/'+tag,
      keys:{p256dh:'t'.repeat(87),auth:'k'.repeat(22)},tz:'UTC',hour:8,hideDetails});
    assert.equal(r.status,200);
  };
  const enabled=async(user,enabled=true)=>assert.equal((await api(user,'push/timed',{enabled})).enabled,enabled);
  const plan=async(items,revision=2)=>api(a,'push/plan',{revision,items});
  const calls=[];
  const tick=(time,result=201,daily=false)=>(daily?sendReminders:sendTimed)({DB},at(time),async(sub,m)=>{
    calls.push({who:sub.device_id===a.deviceId?'A':'B',m,time,daily});
    return typeof result==='function'?result(sub):result;
  });
  const edit=async(c,op='change',base=2)=>api(a,'sync',packet(change('record',c,op,base)));
  await connect(a,'A');await connect(b,'B',true);
  assert.equal((await api(a,'push/log')).timedEnabled,false);
  return {...f,c,connect,enabled,tick,calls,edit,plan};
}
test('Два устройства, две отметки по времени, отдельная сводка, смена адреса и текстового режима',async t=>{
  const {a,b,api,enabled,tick,calls,connect,plan}=await boot(t);
  await tick('08:15');
  assert.equal(calls.length,0);
  for (const who of [a,b]) await enabled(who);
  const it={day,petId:'cat',pet:'Кошка',text:'Иное дело'};
  assert.equal((await plan([it])).status,200);
  await tick('08:00',201,true);
  await tick('08:00',201,true);
  assert.equal(calls.length,2);
  await Promise.all([tick('08:15'),tick('08:15')]);
  assert.equal(calls.length,4);
  assert.equal(calls.find(x=>x.who==='A'&&!x.daily).m.petId,'cat');
  assert.doesNotMatch(JSON.stringify(calls.find(x=>x.who==='B'&&!x.daily).m),/cat|Список|Кошка/);
  await connect(a,'second',true);
  await tick('08:19');
  assert.equal(calls.length,4);
  await tick('20:45');
  assert.equal(calls.length,6);
  assert.equal(calls.filter(x=>x.who==='A'&&x.time==='20:45')[0].m.title,'Напоминание');
  for(const who of [a,b]) {
    const h=await api(who,'push/log');
    assert.equal(h.timed.filter(r=>r.me&&r.status==='accepted').length,2);
    assert.equal(h.deliveries.filter(r=>r.me).length,1);
  }
});
test('Только временный отказ на Б даёт повторы через 5 и 15 минут. Неизвестный ответ закрывает повтор',async t=>{
  const {a,b,api,tick,enabled,calls}=await boot(t);
  await enabled(a);await enabled(b);
  await tick('08:15',s=>s.device_id===b.deviceId?503:201);
  await tick('08:19');
  await tick('08:20',429);
  await tick('08:21');
  await tick('08:30',()=>{throw new Error('Подтверждения нет');});
  await tick('08:31');
  assert.deepEqual(calls.map(x=>x.who).sort(),['A','B','B','B']);
  assert.deepEqual((await api(b,'push/log')).timed.filter(r=>r.me).map(x=>x.status),['unknown','retryable','retryable']);
});
test('Закрытый курс, принятый приём и истёкшая сессия исключены до вызова',async t=>{
  const {a,b,db,tick,enabled,calls,edit,c}=await boot(t);
  await enabled(a);await enabled(b);
  db.prepare('UPDATE sessions SET expires_at=0 WHERE device_id=?').run(b.deviceId);
  slotAction(c,'take',day,1,'А','ok',+at('08:10'));
  assert.equal((await edit(c)).cursor,3);
  await tick('08:15');
  assert.equal(calls.length,0);
  await tick('20:45',503);
  assert.deepEqual(calls.map(x=>x.who),['A']);
  c.stopped=day;
  assert.equal((await edit(c,'end',3)).cursor,4);
  await tick('20:50');
  assert.equal(calls.length,1);
  assert.ok(db.prepare('SELECT cancelled_at FROM timed_attempts').get().cancelled_at);
});
test('Порог 400 и 401 в сводке, все 480 времён индексируются, совпадение не дублируется',async t=>{
  const {a,b,enabled,tick,calls,plan}=await boot(t,['08:00','10:00','16:00','22:00'],120);
  const item={pet:'Кошка',petId:'cat',text:'Список',day,courseId:'rx'};
  assert.equal((await plan(Array(401).fill(item))).status,400);
  assert.equal((await plan(Array(400).fill(item))).status,200);
  await enabled(a);
  await tick('08:00',201,true);
  await tick('08:00');
  assert.deepEqual(calls.map(x=>[x.who,x.daily]),[['B',true],['A',false]]);
});
test('Повтор до следующего времени, окончание суток, истечение подписки',async t=>{
  const {a,tick,enabled,calls,api}=await boot(t,['08:15','08:19','23:59']);
  await enabled(a);
  await tick('08:15',503);
  await tick('08:19',410);
  await tick('08:20');
  assert.equal(calls.length,2);
  assert.equal((await api(a,'push/log')).timedEnabled,false);
  assert.equal(nextAttempt(+at('08:21'),+at('08:15')),0);
  assert.equal(nextAttempt(+at('08:20'),+at('08:15'),{attempt:1,status:'unknown'}),0);
});

test('Два курса на одну минуту не заменяют уведомления друг друга и не повторяются',async t=>{
  const {a,c,enabled,tick,calls,api}=await boot(t);
  await enabled(a);
  const added=await api(a,'sync',packet(change('record',{...c,id:'second',title:'Другой курс'})));
  assert.equal(added.status,200);
  await tick('08:15');
  assert.equal(calls.length,2);
  assert.notEqual(calls[0].m.tag,calls[1].m.tag);
  await tick('08:15');
  assert.equal(calls.length,2);
});

test('H7-06. Нагрузка в одну минуту, 401 курс, 2 устройства, повторный запуск',async t=>{
  const {c,a,b,api,enabled,tick,calls,db}=await boot(t,['08:15'],1);
  await enabled(a);
  await enabled(b);
  for(let block=0;block<2;block++){
    const more=Array.from({length:200},(_,i)=>change('record',{...c,id:'item-'+(i+block*200),title:'Запись '+(i+block*200)}));
    const reply=await api(a,'sync',packet(...more));
    assert.equal(reply.status,200,reply.error);
  }
  assert.equal(db.prepare('SELECT count(*) n FROM timed_slots').get().n,401);
  await tick('08:15');
  assert.equal(calls.length,802);
  assert.equal(calls.filter(r=>r.who==='B').length,401);
  assert.equal(new Set(calls.map(r=>r.m.tag)).size,802);
  await tick('08:15');
  await tick('08:20');
  assert.equal(calls.length,802);
  assert.equal(db.prepare("SELECT count(*) n FROM timed_attempts WHERE status='accepted'").get().n,802);
});


test('Два вхождения 02:15 при переводе часов. Отдельный выбор и повторный вход',async t=>{
  const date='2026-10-25',zone='Europe/Berlin';
  const instant=utc=>new Date(date+'T'+utc+':00Z');
  t.mock.timers.enable({apis:['Date'],now:+instant('00:00')});
  const noNetwork=t.mock.method(globalThis,'fetch',()=>{throw new Error('Без сети');});
  const {a,api,DB}=await fixture(t);
  const course=which=>{
    const draft=slotsFor(date,1,['02:15'],zone,{[date+'T02:15']:which});
    return change('record',{id:which,title:which,type:'course',pet:'cat',date,days:1,perDay:1,marks:{},ext:{zone,...draft}});
  };
  assert.equal((await api(a,'sync',packet(pet,course('first'),course('last')))).cursor,3);
  const connect=async(user,tag)=>{
    const target={endpoint:'https://fcm.googleapis.com/synthetic/'+tag,keys:{p256dh:'t'.repeat(87),auth:'k'.repeat(22)},tz:zone,hour:8};
    assert.equal((await api(user,'push/subscribe',target)).status,200);
  };
  await connect(a,'owner');
  await api(a,'push/timed',{enabled:true});
  const calls=[];
  const tick=async time=>{
    const stamp=instant(time);
    t.mock.timers.setTime(+stamp);
    await sendTimed({DB},stamp,async(s,m)=>{calls.push([s.device_id,m.body.split(' ')[0]]);return 201;});
  };
  await tick('00:15');
  await tick('00:16');
  assert.deepEqual(calls,[[a.deviceId,'first']]);
  const other=await api(null,'join',{code:a.recoveryKey,name:'После возвращения'});
  assert.equal(other.role,'owner');
  await connect(other,'return');
  assert.equal((await api(other,'push/log')).timedEnabled,false);
  await tick('01:15');
  await tick('01:16');
  assert.deepEqual(calls,[[a.deviceId,'first'],[a.deviceId,'last']]);
  assert.equal(noNetwork.mock.callCount(),0);
});
