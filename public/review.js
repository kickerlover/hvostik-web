// Сверка групп взаимозависимых полей. Например, момент визита зависит от
// даты, переноса, местного времени и пояса. Случайная комбинация двух
// корректных редакций не обязана быть корректной.
import {actionsFor,equivalent,reconcile,validEventLinks} from './journal.js';
import {validDetails} from './details.js';

const period=['date','days','perDay'];
const activity=course=>actionsFor(course).filter(e=>e.kind==='take');
const sameCycle=(a,b)=>period.every(k=>a[k]===b[k]);
const onDay=(course,day)=>course.ext?.slots?.filter(slot=>slot.day===day)||[];
function protects(plan,source) {
  const events=activity(source);
  if (!events.length) return true;
  if (!sameCycle(plan,source)) return false;
  const days=new Set(events.map(e=>e.day));
  for (const day of days) if (!equivalent(onDay(plan,day),onDay(source,day))) return false;
  return true;
}
function withSchedule(row,schedule) {
  const next={...row},ext={...row.ext};
  for (const k of period) next[k]=schedule[k];
  for (const k of ['slots','zone']) {
    if (schedule.ext?.[k]!==undefined) ext[k]=schedule.ext[k];
    else delete ext[k];
  }
  if (Object.keys(ext).length) next.ext=ext;else delete next.ext;
  return next;
}
export function compareChanges(kind,base,mine,remote) {
  const r=reconcile(base,mine,remote);
  const merged=r.merged||r.value;
  if (!mine||!remote||!merged) return r;
  const fields=r.fields||[];
  if (mine.type==='course' && remote.type==='course') {
    // Если один телефон уже отметил приём по прежнему расписанию, защитим
    // его день и позицию, даже если на втором правили только дату курса.
    if (!protects(merged,mine)||!protects(merged,remote)) {
      const choice=[mine,remote].find(row=>protects(row,mine)&&protects(row,remote));
      if (choice) return {conflict:true,fields,merged,protectedBy:choice===mine?'mine':'remote'};
      return {conflict:true,fields,merged,whole:true};
    }
  }
  if (!r.conflict && !validDetails(kind,merged)) return {conflict:true,fields,merged,whole:true};
  return r;
}
function extend(both,selected,base,mine,remote) {
  const ext={...selected.ext};
  const keys=new Set([...Object.keys(mine.ext||{}),...Object.keys(remote.ext||{}),...Object.keys(base.ext||{})]);
  for (const field of keys) {
    const left=mine.ext?.[field],right=remote.ext?.[field];
    if (equivalent(left,right) || equivalent(left,base.ext?.[field])) ext[field]=right;
    else if (equivalent(right,base.ext?.[field])) ext[field]=left;
    if (ext[field]===undefined) delete ext[field];
  }
  if (both.cost) delete ext.knownCost;
  if (Object.keys(ext).length) both.ext=ext;else delete both.ext;
}

export function choiceFor(kind,base,mine,remote,result,preferMine) {
  const value=preferMine?mine:remote;
  if (!result.merged||!value) return {value};
  const both={...result.merged};
  for (const key of result.fields) {
    if(value[key]===undefined) delete both[key];else both[key]=value[key];
  }
  if (result.fields.includes('ext')&&base) extend(both,value,base,mine,remote);
  const plan=result.protectedBy==='mine'?mine:result.protectedBy==='remote'?remote:null;
  const isCourse=mine.type==='course'&&remote.type==='course';
  const trial=plan?withSchedule(both,plan):both;
  const fits=candidate=>validDetails(kind,candidate)&&(!candidate.events||validEventLinks(candidate.events));
  if(!result.whole&&fits(trial)&&(!isCourse||protects(trial,mine)&&protects(trial,remote))) return {value:trial};
  // Если независимые правки несовместимы, показываем это до нажатия
  // и предоставляем цельную версию, не выбрасывая объединённые отметки.
  let intact={...value};
  if(both.events) {
    intact.events=both.events;
    if(isCourse) intact.marks=both.marks;
  }
  if(plan) intact=withSchedule(intact,plan);
  return {value:intact,whole:true,invalid:!fits(intact)};
}
