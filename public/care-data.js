import {addDays,parseIso,iso,newestFirst,isFact,upcomingAt} from './calendar.js';
import {wall} from './clock.js';
import {careTypes} from './care-schema.js';
import {dateLabel} from './panel.js';

export function quantity(value,allowZero=false) {
  const clean=String(value).trim().replace(',','.');
  if (!/^\d{1,8}(?:\.\d{1,3})?$/.test(clean)) return null;
  const [whole,fraction='']=clean.split('.');
  const n=Number(whole)*1000+Number(fraction.padEnd(3,'0'));
  return n||allowZero?n:null;
}
export const amountLabel=(n,u)=>String(n/1000).replace('.',',')+' '+u;
export function stockState(db,row) {
  const x=row.ext.care,ids=new Set(),entries=[];
  let amount=x.initial,issue=false;
  const operations=db.records.filter(r=>r.ext?.care?.stockId===row.id && (x.shared||r.pet===row.pet)).sort((a,b)=>
    a.created-b.created || a.id.localeCompare(b.id));
  for (const op of operations) {
    if (ids.has(op.id)) continue;
    ids.add(op.id);
    const m=op.ext.care;
    const skip=m.duplicateOf || m.voided && !m.kept;
    if (m.unit!==x.unit) {if(!skip) issue=true;continue;}
    const change=m.method==='set'?m.amount-amount:m.method==='add'?m.amount:-m.amount;
    if (!skip) amount+=change;
    entries.push({op,change,cancelled:!!skip});
  }
  return {amount,entries:entries.reverse(),review:issue||amount<0,low:amount<=x.threshold&&!x.archived};
}
export function stocksFor(db,pet) {
  return db.records.filter(r=>r.type==='stock' && (r.pet===pet||r.ext.care.shared)&& !r.ext.care.archived);
}
export function purchases(db,pet) {
  return stocksFor(db,pet).map(stock=>({stock,...stockState(db,stock)})).filter(a=>a.low||a.review);
}
export function mealState(db,pet,day,time) {
  const rows=db.records.filter(r=>r.pet===pet);
  const plans=rows.filter(r=>r.type==='mealPlan'&&!r.ext.care.archived&&r.date<=day).sort((a,b)=>
    (a.ext.care.time||'24:00').localeCompare(b.ext.care.time||'24:00')||a.title.localeCompare(b.title));
  const meals=rows.filter(r=>r.type==='meal'&&isFact(r)).sort((a,b)=>b.date.localeCompare(a.date)||b.ext.care.time.localeCompare(a.ext.care.time)||newestFirst(a,b));
  const grouped=new Map();
  for(const meal of meals) if (meal.ext.care.plan) {
    const key=meal.ext.care.plan+':'+meal.date;
    if (!grouped.has(key)) grouped.set(key,[]);
    grouped.get(key).push(meal);
  }
  const conflicts=[...grouped.values()].filter(g=>g.length>1);
  const open=plans.filter(r=>!grouped.has(r.id+':'+day));
  const next=open.find(p=>p.ext.care.time>=time)||open[0]||plans[0];
  return {plans,meals,conflicts,open,next,tomorrow:!!next&&!open.length,last:meals[0]};
}
export function walksFor(db,pet) {
  const rows=db.records.filter(r=>r.pet===pet&&r.type==='walk'&&!r.ext.care.voided).sort((a,b)=>b.ext.care.start-a.ext.care.start);
  return {all:rows,active:rows.filter(r=>!r.ext.care.end),closed:rows.filter(r=>r.ext.care.end)};
}
export function careText(row) {
  const c=row.ext.care;
  if (row.type==='walk') {
    const at=v=>wall(v,c.tz).replace('T',' ');
    return [at(c.start),c.end?at(c.end):'Идёт',c.end?Math.round((c.end-c.start)/60000)+' мин':'',c.tz,row.by,c.endedBy,row.note].filter(Boolean).join(' · ');
  }
  if (row.type==='meal') return [c.time,c.amount&&amountLabel(c.amount,c.unit),row.note,(c.authors||[row.by]).join(', ')].filter(Boolean).join(' · ');
  if (row.type==='expense') return [c.category,row.cost?String(row.cost).replace('.',',')+' ₽':row.ext?.knownCost?'Бесплатно':'Цена не указана',row.note,row.by].filter(Boolean).join(' · ');
  return careTypes[row.type]?.one||'';
}
export function inactivePet(id,db) {return !db.pets.some(p=>p.id===id);}
export function createRecord(p,type,title,care,options={}) {
  const {date=p.today(),pet=p.pet,cost,note='',id=p.uid()}=options;
  return {id,type,title,pet,date,note,ext:{care,...(cost!=null?{knownCost:true}:{})},...(cost!=null?{cost}:{})};
}
export function updateCare(base,patch,extra={}) {
  return {base,row:{...base,...extra,ext:{...base.ext,care:{...base.ext.care,...patch}}}};
}
export const localBreakdown=(n,unit)=>amountLabel(n,unit);
export function formatPlanTime(row) {
  return row.ext.care.time||'Без времени';
}
export function tripSchedule(db,petIds,from,to,today) {
  const result=[];
  const selected=new Set(petIds),base=parseIso(today);
  const date=d=>d>=from&&d<=to;
  for (const c of db.records) {
    if (!selected.has(c.pet) || inactivePet(c.pet,db)) continue;
    if (c.type==='course') {
      if (c.stopped) continue;
      const end=iso(addDays(parseIso(c.date),c.days-1));
      if (end<from||c.date>to) continue;
      const first=c.date<from?from:c.date,last=end>to?to:end;
      result.push({row:c,day:first,last,text:dateLabel(first)+' — '+dateLabel(last)+' · курс'});
    } else if (c.type==='mealPlan' && !c.ext.care.archived && c.date<=to && db.pets.find(p=>p.id===c.pet)?.ext?.feeding) {
      const first=c.date<from?from:c.date;
      result.push({row:c,day:first,last:to,text:'Кормление · '+formatPlanTime(c)});
    }
  }
  for(const item of upcomingAt(db,base)) {
    const day=iso(item.next);
    if (!selected.has(item.pet)||!date(day)) continue;
    result.push({row:item,day,text:dateLabel(day)+(item.ext?.time?' · '+item.ext.time:'')+(item.moved?' · перенесено':'')});
  }
  result.sort((a,b)=>a.day.localeCompare(b.day)||a.row.id.localeCompare(b.row.id));
  const snapshot=JSON.stringify(result.map(({row,day,last})=>[row.id,day,last||'',row.ext?.revision||1]));
  return {result,snapshot};
}

// Общий товар и поездка физически записаны за одним из питомцев.
// При удалении его карточки сохраняем только движения общего товара
// (без личных данных кормления) и часть поездки оставшихся питомцев.
export function retainFamilyCare(db,pet) {
  const others=new Set(db.pets.filter(p=>p.id!==pet).map(p=>p.id));
  const result=[];
  if (!others.size) return result;
  const fallback=others.values().next().value;
  const shared=new Map(db.records.filter(r=>r.type==='stock' && r.ext.care.shared).map(r=>[r.id,r]));
  const removed=new Set(db.records.filter(r=>r.pet===pet).map(r=>r.id));
  for (const r of db.records) {
    const x=r.ext?.care;
    if (!x) continue;
    if (r.type==='trip' && x.pets.includes(pet)) {
      const pets=x.pets.filter(id=>others.has(id));
      if (!pets.length) continue;
      const clean=list=>list.filter(id=>!removed.has(id));
      result.push(updateCare(r,{pets,packed:clean(x.packed),done:clean(x.done),snapshot:''},
        {pet:others.has(r.pet)?r.pet:pets[0]}).row);
      continue;
    }
    if (r.pet!==pet) continue;
    if (r.type==='stock' && x.shared) result.push({...r,pet:fallback});
    const stock=shared.get(x.stockId);
    if (!stock) continue;
    const owner=others.has(stock.pet)?stock.pet:fallback;
    if (r.type==='stockOp') result.push({...r,pet:owner});
    if (r.type==='meal' && !x.duplicateOf && (!x.voided||x.kept)) {
      const care={stockId:stock.id,amount:x.amount,unit:x.unit,method:'use'};
      // Сохраняем идентификатор и время, чтобы порядок поправок не изменился.
      result.push({id:r.id,pet:owner,type:'stockOp',title:stock.title,by:r.by||'',date:r.date,
        created:r.created||0,ext:{care}});
    }
  }
  return result;
}
