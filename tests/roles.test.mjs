import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture,change,pet,record,packet} from './family-fixture.mjs';
test('D02–03. Имя не определяет права, старый клиент не обходит ограничения',async t=>{
  const {a,b,api,db}=await fixture(t);
  assert.equal(a.role,'owner'); assert.equal(b.role,'family');
  assert.equal((await api(a,'sync',packet(pet,record))).cursor,2);
  assert.equal((await api(b,'sync',packet(),'POST',false)).error,'update_required');
  const w=change('weight',{id:'kg1',pet:'cat',kg:7.25,date:'2026-11-02'});
  assert.equal((await api(b,'sync',packet(w))).cursor,3);
  const wipe=packet({kind:'pet',id:'cat',deleted:true,base:1,op:'drop',ts:124});
  for(const [path,body,method] of [['journal',{},'DELETE'],['invites',{}],['recovery',{}],['devices/'+a.deviceId,{},'DELETE'],
    ['family/transfer',{participantId:b.participantId,rightsRev:1}],['sync',{...packet(w),restore:{id:'two',count:1,start:0}}],['sync',wipe]]){
    const r=await api(b,path,body,method);
    assert.equal(r.status,403,path);
  }
  assert.equal(db.prepare('SELECT count(*) n FROM items WHERE deleted=0').get().n,3);
});
test('Передача только после принятия, замена ключа и отзыв старого приглашения',async t=>{
  const {a,b,api,device}=await fixture(t);
  const more=await device(true);
  assert.equal(more.participantId,a.participantId);
  assert.equal((await api(a,'family/transfer',{participantId:b.participantId,rightsRev:1})).ok,true);
  const old=await api(a,'invites',{});
  assert.equal((await api(more,'family')).role,'owner');
  const accept={rightsRev:2,confirm:true};
  const moved=await api(b,'family/accept',accept);
  assert.equal(moved.status,200);
  assert.equal((await api(b,'family/accept',accept)).status,409);
  assert.equal((await api(more,'family')).role,'family');
  for(const code of [a.recoveryKey,old.code]) assert.equal((await api(null,'join',{code,name:'Проверка'})).error,'bad_code');
  const newer=await api(null,'join',{code:moved.recoveryKey,name:'Моё'});
  assert.equal((await api(newer,'family')).role,'owner');
  await api(b,'devices/'+a.deviceId,{},'DELETE');
  assert.equal((await api(a,'session')).error,'session_revoked');
  assert.equal((await api(more,'session')).status,200);
  await api(b,'family/remove',{participantId:a.participantId,rightsRev:3});
  assert.equal((await api(more,'session')).error,'session_revoked');
});
test('Семья до 0008 не получает владельца по порядку входа. Прежний ключ гасится',async t=>{
  const {a,b,api,key}=await fixture(t,true);
  for(const p of [b,a]) assert.equal((await api(p,'family')).role,'legacy');
  assert.equal((await api(a,'family/activate',{key,rightsRev:0})).status,400);
  const accepted=await api(b,'family/activate',{key,confirm:true,rightsRev:0});
  assert.equal(accepted.status,200);
  assert.equal((await api(a,'family')).role,'family');
  assert.equal((await api(b,'family')).role,'owner');
  assert.equal((await api(null,'join',{code:key,name:'Старый'})).status,404);
});
test('Изменения идут по позиции сервера. Прочитано до видимой границы на двух устройствах',async t=>{
  const {a,b,api,device}=await fixture(t), extra=await device(true);
  await api(b,'sync',packet(pet,record));
  await api(b,'sync',packet(pet,record));
  const read=(await api(a,'family/feed',{})).items;
  assert.equal(read.length,2);
  assert.equal((await api(b,'family/feed',{})).items.length,0);
  await api(b,'sync',packet(change('weight',{id:'new',pet:'cat',date:'2026-09-10',kg:6})));
  assert.equal((await api(a,'family/read',{through:read[0].seq})).status,200);
  assert.equal((await api(extra,'family')).unread,1);
});
test('Один исполнитель на срок. Повтор старой заявки после освобождения не забирает дело',async t=>{
  const {a,b,api}=await fixture(t);
  await api(a,'sync',packet(pet,record));
  const req=(u,op,release=false)=>api(u,'family/claim',{id:'groom',day:'',op,release});
  assert.equal((await req(b,'first')).holder.participantId,b.participantId);
  assert.equal((await req(a,'other')).holder.participantId,b.participantId);
  assert.equal((await req(b,'again',true)).holder,null);
  assert.equal((await req(b,'first')).holder,null);
  assert.equal((await req(a,'now')).holder.participantId,a.participantId);
  assert.equal((await api(a,'sync',packet())).cursor,2);
  await api(b,'sync',packet(change('record',{...record.data,id:'end',sourceId:'groom',events:[{kind:'done',id:'acted',day:'2026-10-20',at:123,by:'Участник'}]})));
  assert.deepEqual((await api(b,'family')).claims,[]);
});

test('H7-02. Временный доступ ограничен делом, датой и сессией. Повтор и исправление', async t=>{
  const now=Date.now();
  t.mock.timers.enable({apis:['Date'],now});
  const {a,b,api,db}=await fixture(t);
  const x={...record,data:{...record.data,note:'Личная заметка',cost:77}};
  await api(a,'sync',packet(pet,x,change('pet',{id:'dog',name:'Другая кличка'}),change('record',{...record.data,id:'other',title:'Закрыто'})));
  const grant={pet:'cat',tasks:['groom'],instruction:'Проверить',name:'Помощник',zone:'UTC',starts:now+60000,ends:now+120000};
  assert.equal((await api(b,'helpers',grant)).status,403);
  const preview=await api(a,'helpers',{...grant,preview:true});
  assert.equal(preview.pet,'Кошка');
  assert.equal(preview.tasks.length,1);
  assert.doesNotMatch(JSON.stringify(preview),/Другая|Личная|Закрыто|cost|note|recovery/i);
  const r=await api(a,'helpers',grant);
  assert.equal(r.status,200);
  const enter=()=>api(null,'helper/enter',{code:r.code});
  assert.equal((await enter()).status,403);
  t.mock.timers.setTime(grant.starts);
  const guest=await enter();
  assert.equal(guest.ok,true);
  assert.equal((await enter()).status,403);
  assert.equal((await api(guest,'sync',packet())).status,401);
  assert.equal((await api(guest,'members')).status,401);
  assert.equal((await api(guest,'helper/tasks')).tasks.length,1);
  const mark={op:'one',id:'groom',kind:'take'};
  assert.equal((await api(guest,'helper/mark',{...mark,id:'other'})).status,409);
  for(let i=0;i<2;i++) assert.equal((await api(guest,'helper/mark',mark)).status,200);
  assert.equal((await api(guest,'helper/receipt',{op:mark.op})).applied,true);
  assert.equal(db.prepare('SELECT count(*) n FROM helper_actions').get().n,1);
  assert.equal((await api(guest,'helper/tasks')).tasks[0].done,true);
  assert.equal((await api(guest,'helper/mark',{...mark,kind:'undo',op:'two'})).ok,true);
  assert.equal((await api(guest,'helper/tasks')).tasks[0].done,false);
  assert.equal((await api(a,'family/feed',{})).items[0].author,'Помощник');
  t.mock.timers.setTime(grant.ends);
  assert.equal((await api(guest,'helper/tasks')).status,401);
  assert.equal((await api(guest,'helper/mark',{...mark,op:'three'})).status,401);
  assert.equal(db.prepare('SELECT count(*) n FROM helper_actions').get().n,2);
});
test('Отзыв помощника останавливает открытый экран и оставляет отметку семьи',async t=>{
  const {a,api}=await fixture(t);
  const day=new Date().toISOString().slice(0,10);
  const rx=change('record',{id:'course',pet:'cat',title:'Курс',type:'course',days:1,perDay:2,date:day,marks:{}});
  await api(a,'sync',packet(pet,rx));
  const g=await api(a,'helpers',{pet:'cat',tasks:['course'],instruction:'',name:'Помощник',zone:'UTC',starts:Date.now()-1,ends:Date.now()+10000});
  const who=await api(null,'helper/enter',{code:g.code});
  assert.equal((await api(who,'helper/mark',{id:'course',op:'taken',kind:'take'})).ok,true);
  assert.equal((await api(a,'helpers',{id:g.id},'DELETE')).ok,true);
  assert.equal((await api(who,'helper/tasks')).status,401);
  const r=(await api(a,'sync',packet())).items.find(r=>r.id==='course');
  assert.equal(r.data.marks[day],1);
  assert.equal(r.data.events[0].by,'Помощник');
});

test('Помощник может отметить день по количеству до начала расписания',async t=>{
  const {a,api}=await fixture(t);
  const day=new Date().toISOString().slice(0,10),tomorrow=new Date(Date.now()+86400000).toISOString().slice(0,10);
  const rx=change('record',{id:'course',pet:'cat',title:'Курс',type:'course',days:2,perDay:1,date:day,marks:{},
    ext:{zone:'UTC',slots:[{zone:'UTC',day:tomorrow,time:'08:15',position:1,at:Date.parse(tomorrow+'T08:15:00Z')}]}});
  assert.equal((await api(a,'sync',packet(pet,rx))).status,200);
  const g=await api(a,'helpers',{pet:'cat',tasks:['course'],instruction:'',name:'Помощник',zone:'UTC',starts:Date.now()-1,ends:Date.now()+10000});
  const who=await api(null,'helper/enter',{code:g.code});
  const view=await api(who,'helper/tasks');
  assert.equal(view.tasks[0].slots,undefined);
  assert.equal((await api(who,'helper/mark',{id:'course',op:'taken',kind:'take'})).ok,true);
  const r=(await api(a,'sync',packet())).items.find(r=>r.id==='course');
  assert.equal(r.data.marks[day],1);
  assert.equal(r.data.ext.slots[0].day,tomorrow);
});


test('У близкого два устройства, отзыв снимает предложение и отменяет даже незавершённое подключение',async t=>{
  const {a,b,api,db}=await fixture(t);
  const grant={participantId:b.participantId,rightsRev:1};
  assert.equal((await api(b,'invites',grant)).status,403);
  assert.equal((await api(a,'invites',{...grant,participantId:a.participantId})).status,400);
  assert.equal((await api(a,'invites',{...grant,participantId:'absent'})).status,409);
  const add=async()=>{
    const r=await api(a,'invites',grant);
    assert.equal(r.role,'family');
    const c=await api(null,'join',{code:r.code,name:'Второй телефон'});
    assert.equal(c.participantId,b.participantId);
    return c;
  };
  const c=await add();
  assert.equal((await api(c,'session')).role,'family');
  assert.equal((await api(c,'invites',{})).status,403);
  await api(a,'devices/'+b.deviceId,{},'DELETE');
  assert.equal((await api(b,'session')).error,'session_revoked');
  assert.equal((await api(c,'session')).status,200);
  const pending=await add();
  const old=await api(a,'invites',grant);
  assert.equal((await api(a,'family/transfer',grant)).ok,true);
  assert.equal((await api(a,'invites',grant)).status,409);
  assert.equal((await api(a,'family/remove',grant)).status,409);
  assert.equal((await api(c,'session')).status,200);
  const removed=await api(a,'family/remove',{...grant,rightsRev:2});
  assert.equal(removed.rightsRev,3);
  assert.deepEqual(removed.devices,[c.deviceId]);
  assert.equal((await api(c,'session')).error,'session_revoked');
  assert.equal((await api(pending,'session')).status,401);
  assert.equal((await api(null,'join',{code:old.code,name:'Старый'})).error,'bad_code');
  const end=await api(a,'family');
  assert.equal(end.proposed,null);
  assert.equal(end.rightsRev,3);
  assert.equal(db.prepare('SELECT count(*) n FROM devices').get().n,1);
});


test('Выход владельца с последнего устройства не даёт прав семье. Ключ возвращает того же владельца',async t=>{
  const {a,b,api}=await fixture(t);
  const own=a.participantId;
  assert.equal((await api(a,'leave',{})).ok,true);
  assert.equal((await api(b,'family')).role,'family');
  assert.equal((await api(b,'family/activate',{key:a.recoveryKey,rightsRev:1,confirm:true})).status,409);
  const next=await api(null,'join',{code:a.recoveryKey,name:'После замены устройства'});
  assert.equal(next.participantId,own);
  assert.equal((await api(next,'session')).role,'owner');
  assert.equal((await api(b,'family')).role,'family');
});

test('H7-02. Суббота 09:59, 10:00 и воскресенье 18:00 по Москве',async t=>{
  const starts=Date.parse('2027-01-02T10:00:00+03:00'),ends=Date.parse('2027-01-03T18:00:00+03:00');
  t.mock.timers.enable({apis:['Date'],now:starts-60000});
  const {a,api,db}=await fixture(t);
  const x={...record,data:{...record.data,date:'2026-12-23',repDays:10}};
  const food=change('record',{id:'food',pet:'cat',title:'Закрытый запас',type:'stock',date:'2027-01-02',
    ext:{care:{unit:'г',initial:5000,threshold:2000,shared:false}}});
  assert.equal((await api(a,'sync',packet(pet,x,food))).status,200);
  const invite=await api(a,'helpers',{pet:'cat',tasks:['groom'],instruction:'Только уход',name:'Помощник',zone:'Europe/Moscow',starts,ends});
  assert.equal(invite.status,200);
  const enter=()=>api(null,'helper/enter',{code:invite.code});
  assert.equal((await enter()).status,403);
  t.mock.timers.setTime(starts);
  const who=await enter();
  assert.equal(who.status,200);
  const view=await api(who,'helper/tasks');
  assert.deepEqual(view.tasks.map(r=>r.id),['groom']);
  assert.doesNotMatch(JSON.stringify(view),/закрытый запас|food|threshold/i);
  assert.equal((await api(who,'helper/mark',{id:'food',op:'wrong',kind:'take'})).status,409);
  t.mock.timers.setTime(ends-1);
  assert.equal((await api(who,'helper/mark',{id:'groom',op:'ok',kind:'take'})).status,200);
  t.mock.timers.setTime(ends);
  assert.equal((await api(who,'helper/tasks')).status,401);
  assert.equal((await api(who,'helper/mark',{id:'groom',op:'late',kind:'undo'})).status,401);
  assert.equal(db.prepare('SELECT count(*) n FROM helper_actions').get().n,1);
  assert.equal((await api(a,'sync',packet())).items.filter(r=>r.data?.sourceId==='groom').length,1);
});

test('H8-01. Перенос личного вопроса требует владельца, общая заметка доступна семье',async t=>{
  const {a,b,api}=await fixture(t);
  const visit={id:'visit',title:'Осмотр',pet:'cat',date:'2026-10-10',type:'visit'};
  const published={...visit,ext:{visitQuestions:['Вопрос к врачу']}};
  assert.equal((await api(a,'sync',packet(pet,change('record',visit)))).cursor,2);
  const question=change('record',published,'publish',2);
  assert.equal((await api(b,'sync',packet(question))).status,403);
  assert.equal((await api(a,'sync',packet())).cursor,2);
  assert.equal((await api(a,'sync',packet(question))).cursor,3);
  assert.equal((await api(b,'sync',packet(change('record',{...published,note:'Общая заметка'},'note',3)))).cursor,4);
  const copy={...published,id:'another'};
  assert.equal((await api(b,'sync',packet(change('record',copy,'new')))).status,403);
});


test('H7-04. Договорённость до выполнения всего дня, не возвращается при отмене или новом периоде',async t=>{
  const {a,b,api}=await fixture(t);
  const {courseAction}=await import('../public/journal.js');
  const day='2027-01-21',next='2027-01-22';
  const rx={id:'rx',title:'Процедура',type:'course',pet:'cat',date:day,days:2,perDay:2,marks:{}};
  assert.equal((await api(a,'sync',packet(pet,change('record',rx)))).cursor,2);
  const claims=async()=>((await api(a,'family')).claims.map(x=>x.day).sort());
  const write=async base=>{
    assert.equal((await api(a,'sync',packet(change('record',rx,'edit'+base,base)))).cursor,base+1);
  };
  for (const date of [day,next]) {
    const result=await api(b,'family/claim',{id:rx.id,day:date,release:false,op:'take-'+date});
    assert.equal(result.holder.participantId,b.participantId);
  }
  courseAction(rx,'take',day,'А','first',101);
  await write(2);
  assert.deepEqual(await claims(),[day,next]);
  courseAction(rx,'take',day,'А','last',102);
  await write(3);
  assert.deepEqual(await claims(),[next]);
  courseAction(rx,'undo',day,'А','undo',103);
  await write(4);
  assert.deepEqual(await claims(),[next]);
  rx.days=1;
  await write(5);
  assert.deepEqual(await claims(),[]);
});
test('H7-04. При переносе ответственный сохраняется, при выключении повтора освобождается',async t=>{
  const {a,b,api}=await fixture(t);
  await api(a,'sync',packet(pet,record));
  const take=await api(b,'family/claim',{id:'groom',day:'',op:'first',release:false});
  assert.equal(take.holder.participantId,b.participantId);
  const moved={...record.data,snooze:'2026-10-25'};
  assert.equal((await api(a,'sync',packet(change('record',moved,'move',2)))).cursor,3);
  assert.equal((await api(a,'family')).claims.length,1);
  assert.equal((await api(a,'sync',packet(change('record',{...record.data,repDays:0},'off',3)))).cursor,4);
  assert.deepEqual((await api(a,'family')).claims,[]);
});
