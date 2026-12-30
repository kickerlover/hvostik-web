// Предметные данные бытовых дел без вложений и адресов клиник.
// Количества — тысячные доли единицы товара.
import {isIso,parseSeason} from './calendar.js';

export const careTypes={
  stock:{tab:'Запасы',one:'Запас',area:'stock'},
  stockOp:{tab:'Движение запасов',one:'Операция',area:'stock'},
  mealPlan:{tab:'Рацион',one:'Расписание',area:'meals'},
  meal:{tab:'Кормление',one:'Кормление',area:'meals'},
  walk:{tab:'Прогулки',one:'Прогулка',area:'walks'},
  trip:{tab:'Поездки',one:'Поездка',area:'trips'},
  expense:{tab:'Расходы',one:'Расход',area:'expense'},
  template:{tab:'Варианты ухода',one:'Уход',area:'templates'}
};
export const units=['г','кг','мл','л','шт.','порции','табл.','уп.'];
export const categories=['Врач','Прививки','Обработки','Лекарства','Уход','Корм','Покупки','Прогулки','Другое'];
const flag=v=>typeof v==='boolean';
const text=n=>v=>typeof v==='string'&&v.length<=n;
const id=v=>text(64)(v)&&/^[a-zA-Z0-9-]+$/.test(v);
const name=v=>text(80)(v)&&v.trim().length>0;
const int=v=>Number.isSafeInteger(v)&&v>=0&&v<=99999999999;
const positive=v=>int(v)&&v>0;
const stamp=v=>Number.isSafeInteger(v)&&v>0&&v<8640000000000000;
const array=(test,n)=>v=>Array.isArray(v)&&v.length<=n&&v.every(test);
const time=v=>text(5)(v)&&/^([01]\d|2[0-3]):[0-5]\d$/.test(v);
const unit=v=>units.includes(v);
const unique=values=>new Set(values).size===values.length;
const match=(fn,required=[])=>v=>v&&typeof v==='object'&&!Array.isArray(v)&&required.every(k=>Object.hasOwn(v,k))&&
 Object.entries(v).every(([k,x])=>Object.hasOwn(fn,k)&&fn[k](x));
const operation=match({id,name,packed:flag,done:flag},['id','name','packed','done']);
const stockFields={stockId:id,unit,amount:positive};
const definitions={
  stock:match({unit,initial:int,threshold:int,expires:isIso,shared:flag,archived:flag},['unit','initial','threshold','shared']),
  stockOp:match({...stockFields,method:v=>['add','use','set'].includes(v),amount:int,voided:flag},['stockId','unit','amount','method']),
  mealPlan:match({time,amount:positive,unit,archived:flag},[]),
  meal:match({time,plan:id,...stockFields,voided:flag,kept:flag,duplicateOf:id,authors:array(text(30),30)},['time']),
  walk:match({start:stamp,end:stamp,tz:text(64),endedBy:text(30),voided:flag},['start','tz']),
  trip:match({pets:array(id,100),end:isIso,manual:array(operation,120),packed:array(id,500),done:array(id,500),snapshot:text(100000),archived:flag},
    ['pets','end','manual','packed','done','snapshot']),
  expense:match({category:v=>categories.includes(v),linked:id,voided:flag},['category']),
  template:match({source:id,months:v=>int(v)&&v<=36,days:v=>int(v)&&v<=730,season:text(5),archived:flag},['source','months','days'])
};
export function validCare(row,validZone) {
  const x=row.ext?.care;
  if (!Object.hasOwn(definitions,row.type)) return x===undefined;
  if (!definitions[row.type](x) || row.events || row.sourceId || row.months || row.repDays || row.nextDate || row.snooze ||
      (row.type!=='expense'&&row.cost)) return false;
  switch (row.type) {
    case 'stockOp':return x.method==='set'||x.amount>0;
    case 'walk':return validZone(x.tz)&&(x.end===undefined||x.end>=x.start);
    case 'mealPlan':return !!x.amount===!!x.unit;
    case 'meal':return (!x.stockId||!!x.amount)&&!!x.amount===!!x.unit&&x.duplicateOf!==row.id;
    case 'expense':return x.linked!==row.id && Number.isFinite(row.cost) && Math.abs(100*row.cost-Math.round(100*row.cost))<0.00001;
    case 'trip':return isIso(row.date)&&x.end>=row.date&&x.pets.includes(row.pet)&&unique(x.pets)&&unique(x.manual.map(r=>r.id))
      &&unique(x.packed)&&unique(x.done);
    case 'template':return x.source!==row.id && !(x.months&&x.days) && (!x.season || !!parseSeason(x.season));
    default:return true;
  }
}
