import {addMonths,addDays,parseIso,isFact,iso,newestFirst,isIso} from './calendar.js';
import {fold,measurements,byMeasurement} from './history.js';
import {courseState,manualPairs} from './journal.js';
import {bounds,charges,summary,within} from './finance-data.js';
import {explicitDates,namedPets,eventKinds} from './language.js';
import {categories} from './care-schema.js';

const monthRoots=['январ','феврал','март','апрел','мая','июн','июл','август','сентябр','октябр','ноябр','декабр'];
export const factTypes={visit:'Визиты',vaccine:'Прививки',weight:'Вес',groom:'Уход',treatment:'Обработки',course:'Курсы',observation:'Наблюдения',walk:'Прогулки',meal:'Кормление',expense:'Расходы'};
export const queries={latest:'Последняя запись и дата',count:'Количество',sum:'Сумма'};
const limited=(rows,pet,period)=>rows.filter(r=>r.pet===pet&&within(r,period));

export function readScope(db,pet,today) {
  const match=db.pets.find(t=>t.id===pet);
  if (!match) return null;
  const source=db.records.filter(r=>r.pet===pet&&r.date<=today);
  const items=source.filter(r=>isFact(r)&&!(r.type==='course'&&r.stopped&&r.stopped<r.date));
  const weights=db.weights.filter(w=>w.pet===pet&&w.date<=today);
  const maybe=new Set(),done=new Set();
  for (const {second} of manualPairs(items)) maybe.add(second.id);
  for (const {second} of manualPairs(weights)) maybe.add(second.id);
  const records=items.sort(newestFirst).filter(r=>{
    if (maybe.has(r.id)||r.sourceId&&done.has(r.sourceId)) return false;
    if(r.sourceId) done.add(r.sourceId);
    return true;
  });
  const cleanWeights=weights.filter(w=>!maybe.has(w.id)).sort(byMeasurement);
  const dates=[...records,...cleanWeights].map(r=>r.date).sort();
  return {pet:match,records,weights:cleanWeights,from:dates[0]||today,to:today,uncertain:maybe.size,
    charges:charges({pets:[match],records:source},today)};
}
export function questionRange(text,today) {
  const t=fold(text),dates=explicitDates(t);
  const relatives=t.match(/(?<![а-я])(?:сегодня|позавчера|вчера)(?![а-я])/gu)||[];
  const tokens=t.match(/[а-я]+|\d+/g)||[];
  const months=tokens.map((w,index)=>({index,m:monthRoots.findIndex((root,i)=>
    i===4?/^ма[йея]$/.test(w):w.startsWith(root)&&/^[ьуеая]?$/.test(w.slice(root.length)))})).filter(w=>w.m!==-1);
  const since=/(?:^|\s)с(?:о)?\s+(?=\d|сегодня|вчера|позавчера)/.test(t);
  const past=/прошл|предыдущ/.test(t);
  const unit=t.includes('квартал')?'quarter':t.includes('месяц')?'month':/(^| )год(?:а|у|ом)?(?![а-я])/.test(t)?'year':'';
  const single=d=>d&&isIso(d)&&d<=today?{from:d,to:since?today:d}:null;
  // Не расширяем неясный день до целого месяца или нескольких лет.
  if (/недел|(?:^| )(?:дней|дн[яе]|день|сутки|суток)(?![а-я])|позапрошл|будущ|следующ(?:его|ий|ем) (?:год|месяц|квартал)/.test(t)) return null;
  if (dates.length) {
    const rest=t.replace(/\d{4}-\d{2}-\d{2}|\d{1,2}[./]\d{1,2}[./]\d{4}/g,'');
    if (dates.length>2||dates.includes(null)||dates[0]>today||relatives.length||months.length||/\d/.test(rest)||
        dates.length===2&&(dates[1]<dates[0]||dates[1]>today||/ или /.test(t))) return null;
    return dates.length===2?{from:dates[0],to:dates[1]}:single(dates[0]);
  }
  const numbers=tokens.filter(w=>/^\d+$/.test(w)),years=numbers.filter(w=>/^(?:19|20)\d{2}$/.test(w));
  if (relatives.length) {
    if (numbers.length||unit||months.length||relatives.length!==1) return null;
    return single(iso(addDays(parseIso(today),-['сегодня','вчера','позавчера'].indexOf(relatives[0]))));
  }
  const y=years[0];
  if(years.length>1||months.length>1||past&&y) return null;
  const n=numbers.length-years.length;
  if (months.length) {
    if (unit==='quarter'||past) return null;
    const {index,m}=months[0],d=tokens[index-1],numDay=/^\d{1,2}$/.test(d);
    if (n!==Number(numDay)) return null;
    const year=Number(y||today.slice(0,4))-(!y&&m>=Number(today.slice(5,7))?1:0);
    const start=iso(new Date(year,m,1,12));
    return numDay?single(start.slice(0,8)+d.padStart(2,'0')):bounds('month',start,today);
  }
  if (!unit&&!y) return n||past?null:{from:'',to:today};
  let anchor=y?y+'-01-01':today;
  if (unit==='quarter') {
    const ordinal=['перв','втор','трет','четверт'];
    const word=tokens[tokens.findIndex(w=>w.startsWith('квартал'))-1]||'';
    const digit=/(?:^|\s)([1-4])(?:-?[йм])?\s+квартал/.exec(t)?.[1];
    const q=digit||ordinal.findIndex(root=>word.startsWith(root))+1;
    if(n!==Number(!!digit)||past&&q||y&&!q) return null;
    if(q) anchor=iso(new Date(Number(y||today.slice(0,4)),(Number(q)-1)*3,1,12));
  } else if(n||unit==='month'&&y) return null;
  if(past) anchor=iso(addMonths(parseIso(anchor),-({month:1,year:12,quarter:3})[unit]));
  return bounds(unit||'year',anchor,today);
}
export function parseQuestion(text,pets,today) {
  const t=fold(text),match=namedPets(t,pets),range=questionRange(t,today);
  const blocked=/удал|сотри|измени|поменяй|отмени|назнач|дозиров|посовет|порекоменд|лечить|диагноз|экспорт|отправ|покажи все данные/.test(t);
  const sum=/расход|потрат|обошл|стои(?:л|м)|сумм|рубл|покупк|оплат/.test(t);
  const what=sum?'sum':/сколько весит|когда|дат[ауые]|последн/.test(t)?'latest':/сколько|количеств|число/.test(t)?'count':'';
  const kinds=eventKinds(t);
  for(const [kind,re] of Object.entries({walk:/прогул|гулял/,meal:/кормлен/,course:/курс|лекарств/,observation:/наблюден/}))
    if(re.test(t)) kinds.push(kind);
  let type=kinds.length===1?kinds[0]:'',category='';
  if (sum) {
    const specific=/(?:^|\s)корм(?:а|у|е|ом|ов|ы)?(?![а-я])/.test(t)?'Корм':
      /прогул/.test(t)?'Прогулки':/покупк/.test(t)?'Покупки':/лекарств/.test(t)?'Лекарства':'';
    const conflict=specific==='Корм'&&kinds.length||kinds.length>1;
    if(conflict || ['meal','weight','observation'].includes(type)) type='';
    else if(!kinds.length||specific&&['walk','course'].includes(type)) {
      type='expense';category=specific;
    }
  }
  return {blocked,type,what,category,pet:match.length===1?match[0].id:'',ambiguous:match.length>1,range};
}
export function query(source,what,type,period,category='') {
  if (!source || !Object.hasOwn(queries,what)||!Object.hasOwn(factTypes,type)) return null;
  const id=source.pet.id;
  const range={from:period?.from||source.from,to:period?.to||source.to};
  if (!isIso(range.from)||!isIso(range.to)||range.from>range.to||range.to>source.to) return null;
  if (what==='sum') {
    if(category&&!categories.includes(category)||!['expense','visit','groom','treatment','course','vaccine'].includes(type)) return null;
    const result=summary(source.charges,{...range,type:type==='expense'?'':type,category});
    return {range,rows:result.rows.map(r=>r.row),money:result};
  }
  const rows=type==='weight'?limited(source.weights,id,range).reverse():
    limited(source.records,id,range).filter(r=>r.type===type);
  return {range,rows:what==='latest'?rows.slice(0,1):rows};
}

export function monthStats(source,month) {
  if (!source||!/^\d{4}-\d{2}$/.test(month)) return null;
  const range=bounds('month',month+'-01',source.to);
  if (!range) return null;
  const pet=source.pet.id,weights=measurements(limited(source.weights,pet,range),Infinity);
  const visits=limited(source.records,pet,range).filter(r=>r.type==='visit');
  const closed=limited(source.records,pet,range).filter(r=>['groom','vaccine','treatment','walk','meal'].includes(r.type));
  const money=summary(source.charges,range);
  const doses=[],check=[];
  for(const row of source.records) if(row.type==='course') {
    const {marks,reviews}=courseState(row);
    for(const [date,n] of Object.entries(marks)) {
      if(!within({date},range)) continue;
      if(reviews.some(r=>r.day===date)) {check.push(row);continue;}
      doses.push({row,date,n});
    }
    if(reviews.some(r=>within({date:r.day},range))&&!check.includes(row)) check.push(row);
  }
  const taken=doses.reduce((n,it)=>n+it.n,0);
  const partial=iso(addDays(addMonths(parseIso(range.from),1),-1))!==range.to;
  return {range,partial,weights,visits,closed,money,doses,taken,check,empty:!weights.values.length&&!visits.length&&!closed.length&&!money.rows.length&&!doses.length&&!check.length};
}
