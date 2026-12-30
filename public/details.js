// Список общих полей одинаков для формы, очереди, копии и протокола 2.
// Ни локальные документы, ни данные доступа в него не входят.
import { careTypes, validCare } from './care-schema.js';
import { isIso } from './calendar.js';
import { wall } from './clock.js';

const id = v => typeof v === 'string' && /^[a-z0-9-]{1,64}$/i.test(v);
const text = max => v => typeof v === 'string' && v.length <= max;
const time = v => typeof v==='string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(v);
const stamp = v => Number.isSafeInteger(v) && v>=0 && v<=8640000000000000;
const bool = v => typeof v === 'boolean';
const oneOf = (...choices)=> v => choices.includes(v);
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const match = (fields, required=[])=>v => object(v)
  && required.every(k=>Object.hasOwn(v,k)) && Object.entries(v).every(([k,x])=>Object.hasOwn(fields,k) && fields[k](x));
const list = (check, max)=>v=>Array.isArray(v)&&v.length<=max&&v.every(check);
export function validZone(v) {
  if (!text(64)(v) || !v) return false;
  try { new Intl.DateTimeFormat('ru',{timeZone:v}); return true; } catch { return false; }
}
const edit = {editor:text(30), edited:stamp, entered:stamp, revision:v=>Number.isSafeInteger(v)&&v>=1};
const cancel = {cancelledAt:stamp,cancelledBy:text(30)};
const move = match({
  id,at:stamp,by:text(30),day:isIso,from:isIso,to:isIso,original:isIso,prior:v=>!v || isIso(v),
  choice:oneOf('opening','tomorrow','reschedule'),priorDate:isIso,priorInstant:stamp,priorTime:time,priorZone:validZone,...cancel
},['id','at','by','from','to','original','choice']);
const correction = match({id,at:stamp,by:text(30),ref:id},['id','at','by','ref']);
const slot = match({day:isIso,time,position:v=>Number.isInteger(v)&&v>=1&&v<=4,zone:text(64),at:stamp},
  ['day','time','at','position','zone']);
function checkedSchedule(row,x) {
  if (!x.slots) return true;
  if (row.type!=='course' || !x.zone || !x.slots.length || !Number.isInteger(row.days) || row.days<1 || row.days>120
    || !isIso(row.date) || !Number.isInteger(row.perDay) || row.perDay<1 || row.perDay>4 || x.slots.length%row.perDay) return false;
  const first=Date.parse(row.date),planned=new Set();
  for (let i=0;i<x.slots.length;i++) {
    const s=x.slots[i], prior=x.slots[i-1];
    if (s.zone!==x.zone || s.position!==i%row.perDay+1
      || Date.parse(s.day)<first || Date.parse(s.day)>=first+row.days*86400000
      || wall(s.at,s.zone)!==s.day+'T'+s.time || s.at%60000
      || (prior && (prior.at>=s.at || (s.position===1?s.day<=prior.day:s.day!==prior.day || s.time<=prior.time)))) return false;
    planned.add(s.day);
  }
  if (row.events && (!Array.isArray(row.events) || row.events.some(e=>!e || (e.kind==='take' && planned.has(e.day) && e.slot>row.perDay)))) return false;
  return true;
}
export const observationOptions={
  appetite:['Аппетит','Как обычно','Ест меньше','Ест больше','Не ест'],
  activity:['Активность','Как обычно','Ниже обычной','Выше обычной'],
  condition:['Самочувствие','Без изменений','Лучше','Хуже']
};
const observationFields=Object.fromEntries(Object.entries(observationOptions).map(([k,a])=>[k,oneOf(...a.slice(1))]));
const records = {
  care:object, ...observationFields,observed:time,visitQuestions:list(text(300),50),medicine:text(80),visitId:id,courseId:id,
  ...edit, seriesId:v=>id(v) || (text(167)(v) && v.startsWith('legacy:')),
  previous:id, continuedBy:id, moves:list(move,500), corrections:list(correction,500),
  booking:bool, planned:bool, cancelled:bool, clinic:text(120), time, zone:validZone, instant:stamp, slots:list(slot,480), followOf:id, knownCost:bool,
};
const percent=v=>Number.isInteger(v)&&v>=0&&v<=100;
const frame=match({mode:oneOf('frame'),x:percent,y:percent,zoom:v=>Number.isInteger(v)&&v>=100&&v<=220},['mode','x','y','zoom']);
const cover=v=>frame(v)||match({mode:oneOf('letter')},['mode'])(v);
const fields = {pet:{...edit,feeding:bool,walks:bool,cover,leap:oneOf('02-28','03-01')},weight:edit,record:records};
export function validDetails(kind,row) {
  if (!Object.hasOwn(row,'ext')) return kind!=='record' || (row.type!=='observation' && !Object.hasOwn(careTypes,row.type));
  const x = row.ext;
  if (!Object.hasOwn(fields,kind) || !match(fields[kind])(x)) return false;
  if (kind!=='record') return true;
  if (!validCare(row,validZone)) return false;
  if ((x.planned || x.cancelled || x.followOf || x.time || x.clinic) && row.type!=='visit') return false;
  const signs=Object.keys(observationOptions).some(key=>!!x[key]);
  if (row.type==='observation') {
    if (!x.observed || (!signs&&!String(row.note||'').trim()) || row.months || row.repDays || row.sourceId || row.nextDate || row.cost) return false;
  } else if (signs||x.observed||x.courseId) return false;
  if (x.visitQuestions && row.type!=='visit') return false;
  if (x.visitId && row.type!=='course' || x.medicine && !['visit','course'].includes(row.type)) return false;
  if (x.booking && (row.type!=='groom'||row.cost||row.sourceId||row.months||row.repDays||row.date!==row.nextDate)) return false;
  if (x.cancelled && !x.planned) return false;
  if (x.time && !x.zone) return false;
  if (!checkedSchedule(row,x)) return false;
  if (x.instant!==undefined && (!x.planned || !x.time || x.instant%60000 || wall(x.instant,x.zone)!==(row.snooze||row.date)+'T'+x.time)) return false;
  if (x.planned && (row.cost || row.meds || row.concl || row.sourceId || row.date!==row.nextDate)) return false;
  if ((x.seriesId || x.previous || x.continuedBy) && !['treatment','groom','vaccine'].includes(row.type)) return false;
  if (x.previous===row.id || x.continuedBy===row.id || x.followOf===row.id) return false;
  if (x.corrections && (!row.sourceId || x.corrections.some(c=>!row.events?.some(e=>e.id===c.ref&&e.kind==='done')))) return false;
  for (const events of [x.moves,x.corrections]) if (events && new Set(events.map(a=>a.id)).size!==events.length) return false;
  return true;
}
export function editedDetails(base, by, at=Date.now()) {
  const x=base.ext || {};
  return {...x,editor:by,edited:at,revision:(x.revision||1)+1,...(base.kg?{entered:x.entered||base.ts||0}:{})};
}
// В копии разрешаем только проверенное расширение целиком. В повреждённых
// строках repairs неизвестные поля не должны попадать в файл.
export function backupDetails(row) {
  const kind=row.type?'record':row.pet?'weight':'pet';
  return row.ext && validDetails(kind,row) ? row.ext : undefined;
}
