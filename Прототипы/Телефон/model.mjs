// Модель сравнительной пробы. Здесь нет токенов, HTTP и вызовов ОС.
import {addDays,iso,parseIso} from '../../public/calendar.js';
import {quickSnapshot} from '../../public/quick.js';
import {slotsFor} from '../../public/clock.js';

export function sample(day) {
  const pets=[{id:'one',name:'Тоша',kind:'dog'},{id:'two',name:'Тоша',kind:'cat'}];
  const date=n=>iso(addDays(parseIso(day),n));
  const records=Array.from({length:18},(_,i)=>({id:'care-'+i,pet:i%2?'two':'one',date:date(-40+i),
    type:'groom',title:i%2?'Уход за шерстью':'Когти',months:0,ts:i+1}));
  const slot=slotsFor(date(1),2,['09:00'],'Europe/Moscow');
  records.push({id:'visit',pet:'one',type:'visit',title:'Осмотр',date:date(2),nextDate:date(2),ext:{planned:true},ts:19},
    {id:'course',pet:'two',type:'course',title:'Утренний приём',date:date(1),perDay:1,days:2,marks:{},ext:{zone:'Europe/Moscow',...slot},ts:20});
  return {version:1,demo:true,pets,records,weights:[]};
}
const copy=value=>JSON.parse(JSON.stringify(value));
export class Trial {
  constructor(now=Date.now()) {
    this.now=now;this.day=iso(new Date(now));this.backend=sample(this.day);
    this.device='web';this.online=true;this.allowed=true;this.permission=false;
    this.store={web:copy(this.backend),ios:null,android:null};
    this.outbox=[];this.seen=new Set();this.sender='server';this.delivered=new Set();this.signal=null;
    this.pet='';this.detailed=false;this.verified=0;this.last=null;this.serial=0;
  }
  get db(){return this.store[this.device];}
  switch(to) {
    if(!['web','ios','android'].includes(to)) return;
    this.device=to;this.verified=0;this.last=null;this.signal=null;this.permission=false;
    this.sender='server';this.detailed=false;
  }
  // Передаём снимок вместе с неподтверждёнными операциями и исходными op.
  // Реальные веб-сессии не копируются и хранилища телефона не соединяются.
  install() {
    if(!this.allowed||!this.online) return false;
    this.store[this.device]=copy(this.backend);
    for(const op of this.outbox) this.replace(this.db,op.data);
    this.verified=this.now;
    this.replan();return true;
  }
  replace(db,row) {
    if(!db) return;
    const items=row.kind?db.pets:db.records;
    const i=items.findIndex(v=>v.id===row.id);
    if(i>=0) items[i]=copy(row);
  }
  edit(photo=false) {
    if(!this.db||!this.allowed) return false;
    const id=photo?'one':'care-0';
    const item=copy((photo?this.db.pets:this.db.records).find(r=>r.id===id));
    const op='trial-'+ ++this.serial;
    if(photo) item.photo='demo-rex';else item.note='Уточнение '+this.serial;
    item.ts=this.now+this.serial;
    this.outbox.push({kind:photo?'pet':'record',op,id,base:this.serial,ts:item.ts,data:item});
    this.replace(this.db,item);return true;
  }
  sync(lost=false) {
    if(!this.online||!this.allowed||!this.db) return false;
    for(const op of this.outbox) {
      if(this.seen.has(op.op)) continue;
      this.replace(this.backend,op.data);this.seen.add(op.op);
    }
    if(lost) return false;
    this.outbox=[];this.verified=this.now;
    this.store[this.device]=copy(this.backend);
    this.replan();return true;
  }
  replan() {
    this.signal=null;
    if(!this.db||!this.permission||!this.allowed||this.device==='web'&&this.sender==='local') return;
    const course=this.db.records.find(r=>r.id==='course');
    if(!course||course.stopped) return;
    const slot=course.ext.slots.find(s=>s.at>=this.now&&!course.marks[s.day]);
    if(slot) this.signal={sender:this.sender,key:this.device+'-'+course.id+'-'+slot.day+'-'+slot.position,at:slot.at};
  }
  fire() {
    const item=this.signal;
    if(!item||!this.allowed||!this.permission||this.delivered.has(item.key)||item.sender==='server'&&!this.online) return false;
    this.delivered.add(item.key);return true;
  }
  changeCourse(stop=false) {
    const c=this.backend.records.find(r=>r.id==='course');
    if(stop) c.stopped=this.day;
    else c.ext={zone:'Europe/Moscow',...slotsFor(c.date,c.days,['11:00'],'Europe/Moscow')};
    if(this.online) this.sync();
  }
  widget() {
    return quickSnapshot({db:this.db,pet:this.pet,day:this.day,now:this.now,detailed:this.detailed,verifiedAt:this.verified,
      valid:!!this.db&&this.allowed&&this.online});
  }
  open() {
    if(!this.sync()) return null;
    const row=quickSnapshot({db:this.db,pet:this.pet,day:this.day,now:this.now,detailed:true,verifiedAt:this.verified,valid:this.allowed});
    this.last=row.pet||null;
    return this.last;
  }
  tomorrow() {
    this.now=+addDays(new Date(this.now),1);this.day=iso(new Date(this.now));
    this.verified=0;this.last=null;this.replan();
  }
  revoke() {
    this.allowed=false;this.store={web:null,ios:null,android:null};this.verified=0;this.outbox=[];
    this.signal=null;this.last=null;this.permission=false;this.pet='';this.detailed=false;
  }
}
