// Сопоставление настенного времени с моментом по базе часовых поясов
// браузера. Все даты без часов по-прежнему живут в calendar.js.
import {addDays,iso,isIso,parseIso} from './calendar.js';
const formats=new Map();
export function wall(at,zone) {
  let formatter=formats.get(zone);
  if (!formatter) {
    formatter=new Intl.DateTimeFormat('en-CA',{timeZone:zone,calendar:'gregory',numberingSystem:'latn',year:'numeric',month:'2-digit',
      day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
    if (formats.size>=32) formats.clear();
    formats.set(zone,formatter);
  }
  const p=Object.fromEntries(formatter.formatToParts(new Date(at)).map(v=>[v.type,v.value]));
  return p.year+'-'+p.month+'-'+p.day+'T'+p.hour+':'+p.minute;
}
const minute=60000,dayMs=86400000;
export const validClock=v=>typeof v==='string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(v);
export function moments(date,time,zone) {
  if (!isIso(date)||!validClock(time)) return [];
  const input=date+'T'+time, nominal=Date.parse(input+'Z');
  const offsets=new Set();
  for (const t of [nominal-dayMs,nominal,nominal+dayMs]) offsets.add(Date.parse(wall(t,zone)+'Z')-t);
  return [...offsets].map(d=>nominal-d).filter(at=>wall(at,zone)===input).sort((a,b)=>a-b);
}
export function resolveWall(day,time,zone,choice) {
  const values=moments(day,time,zone);
  if (values.length===1) return {at:values[0],day,time,zone};
  if (values.length===2) {
    if (values.includes(choice)) return {at:choice,day,time,zone};
    if (['first','last'].includes(choice)) return {at:choice==='first'?values[0]:values[1],day,time,zone};
    return {problem:'fold',values,day,time,zone};
  }
  if (!isIso(day)||!validClock(time)) return {problem:'invalid'};
  let t=Date.parse(day+'T'+time+'Z');
  for(let i=0;i<1440;i++) {
    t+=minute;
    const label=new Date(t).toISOString();
    const d=label.slice(0,10), tm=label.slice(11,16);
    const valid=moments(d,tm,zone);
    if (!valid.length) continue;
    if (choice==='next' && d===day) return {at:valid[0],day:d,time:tm,zone};
    return {problem:'gap',day,time,zone,next:tm,nextDay:d};
  }
  return {problem:'invalid'};
}
export function slotsFor(date,days,times,zone,choices={}) {
  if (days<1 || days>120 || !Number.isInteger(days) || !times.length || times.length>4 || times.some(t=>!validClock(t))) return {problem:'invalid'};
  if (new Set(times).size!==times.length) return {problem:'duplicate'};
  const slots=[];
  const ordered=[...times].sort();
  for (let i=0;i<days;i++) {
    const d=iso(addDays(parseIso(date),i));
    for (let position=1;position<=ordered.length;position++) {
      const t=ordered[position-1],key=d+'T'+t;
      const slot=resolveWall(d,t,zone,choices[key]);
      if (slot.problem) return {...slot,key};
      if (slots.length && slot.at<=slots.at(-1).at) return {problem:'duplicate',day:d};
      slots.push({...slot,position});
    }
  }
  return {slots};
}
export function describeSlot(slot, deviceZone) {
  const local=wall(slot.at,deviceZone);
  return slot.time+' · '+slot.zone+(local===slot.day+'T'+slot.time?'':' · здесь '+local.replace('T',' '));
}


// Дата без часов остаётся календарной датой устройства. У курса с часами
// группа отметок открывается по дате в его поясе.
export function courseDay(c, fallback, now=Date.now()) {
  return c.ext?.slots ? wall(now,c.ext.zone).slice(0,10) : fallback;
}
export function arrangeSlots(old, date, days, times, zone, choices, now=Date.now()) {
  const prior=old?.ext?.slots||[];
  const byDay=old?.ext?.zone||zone;
  const today=wall(now,byDay).slice(0,10);
  const started=old && old.date<=today;
  const unchangedStart=old && old.date===date;
  const boundary=started && unchangedStart?iso(addDays(parseIso(today),1)):date;
  const keep=prior.filter(slot=>slot.day<boundary || old?.marks?.[slot.day]);
  const last=iso(addDays(parseIso(date),days-1));
  if (keep.some(slot=>slot.day<date || slot.day>last)) return {problem:'locked'};
  if (!times.length) return {slots:keep,applies:boundary};
  const start=boundary>date?boundary:date;
  const count=(Date.parse(last)-Date.parse(start))/dayMs+1;
  if (count<=0) {
    const current=keep.slice(-times.length);
    if (current.length!==times.length || current.some((s,i)=>s.time!==[...times].sort()[i]||s.zone!==zone)) return {problem:'locked'};
    return {slots:keep,applies:boundary};
  }
  const plan=slotsFor(start,count,times,zone,choices);
  if (plan.problem) return plan;
  const slots=[...keep,...plan.slots.filter(slot=>!old?.marks?.[slot.day])].sort((a,b)=>a.day.localeCompare(b.day)||a.position-b.position);
  return {slots,applies:boundary};
}
