import {addDays,addMonths,diffDays,isFact,isIso,iso,parseIso,newestFirst} from './calendar.js';
import {manualPairs} from './journal.js';

export const costTypes={visit:'Врач',vaccine:'Прививки',treatment:'Обработки',course:'Лекарства',groom:'Уход',expense:'Отдельный расход'};
const priced=r=>!!(r.cost||r.ext?.knownCost);
export function parsePrice(value) {
  const clean=String(value).trim().replace(/[ \u00a0\u202f]/g,'').replace(',','.');
  if (!/^\d{1,7}(?:\.\d{1,2})?$/.test(clean)) return null;
  const [whole,part='']=clean.split('.');
  return Number(whole)*100+Number(part.padEnd(2,'0'));
}
export const rub=cents=>new Intl.NumberFormat('ru-RU',{maximumFractionDigits:2}).format(cents/100)+' ₽';
export const price=r=>r.cost?rub(Math.round(r.cost*100)):r.ext?.knownCost?'Бесплатно':'Цена не указана';
export const within=(r,o)=> (!o.from||r.date>=o.from)&&(!o.to||r.date<=o.to);
const earlier=(a,b)=>a<b?a:b;
export function bounds(unit,anchor,today,end=today) {
  if (!isIso(anchor)||anchor>today||!isIso(end)||end<anchor||end>today) return null;
  const date=parseIso(anchor);
  const n=({month:1,quarter:3,year:12})[unit];
  if (!n) {
    const days=diffDays(parseIso(end),date)+1;
    return {from:anchor,to:end,prevFrom:iso(addDays(date,-days)),prevTo:iso(addDays(date,-1))};
  }
  const first=new Date(date.getFullYear(),Math.floor(date.getMonth()/n)*n,1,12);
  const last=iso(addDays(addMonths(first,n),-1)),to=earlier(last,today);
  const previous=addMonths(first,-n),prevEnd=iso(addDays(first,-1));
  return {from:iso(first),to,prevFrom:iso(previous),prevTo:to===last?prevEnd:earlier(prevEnd,iso(addDays(previous,diffDays(parseIso(to),first))))};
}

// Связанный платёж занимает место факта без цены. При конфликте после
// автономной работы оставляем одну сумму и показываем, что нужно сверить.
export function charges(db,today) {
  const pets=new Set(db.pets.map(p=>p.id));
  const records=db.records.filter(r=>pets.has(r.pet)&&isFact(r)&&Object.hasOwn(costTypes,r.type)&&r.date<=today);
  const facts=new Map(records.filter(r=>r.type!=='expense').map(r=>[r.id,r]));
  const duplicates=new Set(),alias=new Map(),claimed=new Set(),issues=[],rows=[];
  for(const {first,second} of manualPairs(records)) {duplicates.add(second.id);alias.set(second.id,first.id);}
  const sourceIds=new Set();
  const entry=(r,source)=>({row:r,source,date:r.date,type:source?.type||r.type,pet:r.pet,
    category:r.ext?.care?.category||costTypes[r.type],known:priced(r),cents:Math.round((r.cost||0)*100)});
  const ordered=[...records].sort((a,b)=>a.id.localeCompare(b.id,'en'));
  const paid=ordered.filter(r=>r.type==='expense');
  for(const r of paid) {
    const linked=r.ext.care.linked;
    const source=linked&&facts.get(alias.get(linked)||linked);
    if (duplicates.has(r.id)||(linked&&(!source||source.pet!==r.pet||priced(source)||claimed.has(source.id)))) {
      issues.push(entry(r));continue;
    }
    if (source) claimed.add(source.id);
    rows.push(entry(r,source));
  }
  for(const row of ordered) {
    if (row.type==='expense') continue;
    if (duplicates.has(row.id)||row.sourceId&&sourceIds.has(row.sourceId)) {issues.push(entry(row));continue;}
    if (row.sourceId) sourceIds.add(row.sourceId);
    if (!claimed.has(row.id)) rows.push(entry(row));
  }
  return {rows:rows.sort((a,b)=>newestFirst(a.row,b.row)),issues};
}
const group=(rows,key)=>{
  const sums=new Map();
  for (const r of rows) sums.set(r[key],(sums.get(r[key])||0)+r.cents);
  return [...sums].map(([key,cents])=>({key,cents})).sort((a,b)=>b.cents-a.cents);
};
export function summary(data,range={}) {
  const match=r=>within(r,range)&&(!range.pet||range.pet===r.pet)&&(!range.type||r.type===range.type)&&(!range.category||r.category===range.category);
  const rows=data.rows.filter(match),issues=data.issues.filter(match);
  return {rows,issues,missing:rows.filter(r=>!r.known).length,free:rows.filter(r=>r.known&&!r.cents).length,
    cents:rows.reduce((n,r)=>n+r.cents,0),byCategory:group(rows,'category'),byPet:group(rows,'pet'),byType:group(rows,'type')};
}
export function compare(cur,prev) {
  const diff=cur.cents-prev.cents;
  const partial=cur.missing||prev.missing||cur.issues?.length||prev.issues?.length;
  return {diff,percent:prev.cents&&!partial?Math.round(diff*1000/prev.cents)/10:null};
}
export function monthly(data,o) {
  const out=[],byMonth=new Map();
  if (!isIso(o.from)||!isIso(o.to)) return out;
  for (const r of summary(data,o).rows) {
    const key=r.date.slice(0,7);
    if (!byMonth.has(key)) byMonth.set(key,[]);
    byMonth.get(key).push(r);
  }
  // Длинная пользовательская выборка не должна размножать пустые
  // месяцы между редкими записями за десятки лет.
  const sparse=diffDays(parseIso(o.to),parseIso(o.from))>3653;
  const add=key=>{
    const from=o.from.slice(0,7)===key?o.from:key+'-01';
    const to=earlier(o.to,iso(addDays(addMonths(parseIso(key+'-01'),1),-1)));
    const rows=byMonth.get(key)||[];
    out.push({key,from,to,rows,cents:rows.reduce((n,r)=>n+r.cents,0),missing:rows.filter(r=>!r.known).length});
  };
  if (sparse) for (const key of [...byMonth.keys()].sort()) add(key);
  else for(let d=parseIso(o.from.slice(0,7)+'-01');iso(d)<=o.to;d=addMonths(d,1)) {add(iso(d).slice(0,7));if(d.getFullYear()>=9999&&d.getMonth()===11) break;}
  return out;
}
