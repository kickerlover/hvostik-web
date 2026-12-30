import {isIso,parseIso,diffDays,iso} from './calendar.js';

export function anniversary(p,year) {
  if (!isIso(p?.birth)||year<=Number(p.birth.slice(0,4))) return '';
  const day=year+p.birth.slice(4);
  if (isIso(day)) return day;
  if (p.birth.endsWith('-02-29')) return year+'-'+(p.ext?.leap==='03-01'?'03-01':'02-28');
  return '';
}
export function birthdayNear(p,today) {
  if (!isIso(p?.birth)||p.birth>today) return null;
  let year=Number(today.slice(0,4)),day=anniversary(p,year);
  if (!day||day<today) day=anniversary(p,++year);
  if (!day) return null;
  const date=parseIso(day),days=diffDays(date,parseIso(today));
  const years=year-Number(p.birth.slice(0,4));
  return days>=0&&days<=14?{date,days,years}:null;
}
export function birthdayNote(p,today) {
  const b=birthdayNear(p,today);
  if (!b||b.days!==0) return null;
  const n=b.years,word=n%100>=11&&n%100<=14?'лет':n%10===1?'год':n%10>=2&&n%10<=4?'года':'лет';
  return {day:iso(b.date),petId:p.id,pet:p.name,text:'День рождения · '+n+' '+word};
}
