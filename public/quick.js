import {addDays,parseIso,upcomingAt,iso} from './calendar.js';
import {dailyTiming} from './timing.js';
import {dateLabel,button,esc,checked,select,option} from './panel.js';
import {localKey,readLocal,writeLocal} from './drafts.js';

export const FRESH_FOR=15*60*1000;
const key=scope=>localKey(scope,'nearest');
export const choice=scope=>readLocal(key(scope))||{};
export function closestTask(db,pet,day,now=Date.now()) {
  const valid=new Set(db.pets.filter(p=>!pet||p.id===pet).map(p=>p.id));
  const pending=upcomingAt(db,parseIso(day),{pet}).filter(r=>valid.has(r.pet)).map(r=>({
    pet:r.pet,id:r.id,type:r.type,title:r.title,date:iso(r.next),time:r.ext?.time||'',zone:r.ext?.zone||''}));
  for (const c of db.records) {
    if(c.type!=='course'||c.stopped||!valid.has(c.pet)) continue;
    const timing=dailyTiming(c,day,now);
    const limit=addDays(parseIso(c.date),c.days-1);
    const end=limit.getFullYear()>9999?'9999-12-31':iso(limit);
    let date=c.date>timing.day?c.date:timing.day;
    if(timing.review&&date<=end) {pending.push({pet:c.pet,id:c.id,title:'Сверьте отметки курса',date,time:''});continue;}
    while(date<end&&(c.marks?.[date]||0)>=c.perDay) date=iso(addDays(parseIso(date),1));
    if(date>end||(c.marks?.[date]||0)>=c.perDay) continue;
    const slot=date===timing.day?timing.next:c.ext?.slots?.find(s=>s.day===date);
    pending.push({pet:c.pet,id:c.id,type:c.type,title:c.title,date,time:slot?.time||'',zone:slot?.zone||''});
  }
  return pending.sort((a,b)=>a.date.localeCompare(b.date)||a.time.localeCompare(b.time)||a.id.localeCompare(b.id))[0]||null;
}
export function quickSnapshot({db,pet='',verifiedAt,day,now=Date.now(),detailed=false,valid=false}) {
  const hidden={label:'Откройте Хвостик',neutral:true};
  if (!valid||!verifiedAt||now<verifiedAt||now-verifiedAt>=FRESH_FOR||iso(new Date(verifiedAt))!==day||day!==iso(new Date(now))) return hidden;
  const task=closestTask(db,pet,day,now);
  if(!task) return detailed?{label:'Нет ближайших дел',neutral:false,verifiedAt}:hidden;
  if(!detailed) return hidden;
  const profile=db.pets.find(t=>t.id===task.pet);
  return {label:profile.name+' · '+task.title,pet:task.pet,record:task.id,
    when:[dateLabel(task.date),task.time,task.zone].filter(Boolean).join(' · '),verifiedAt,neutral:false};
}
export function quickSettings(scope) {
  const enabled=choice(scope).enabled===true;
  return `<section class="card pad stack"><span class="title">Ближайшее дело</span>
    <p class="small">Быстрый переход в приложении. Для системного виджета потребуется отдельное приложение.</p>
    ${enabled?'<a class="btn-dark" href="#/next">Открыть ближайшее дело</a>':''}
    <button class="btn-light outline" data-act="quick-settings">Настроить на этом устройстве</button></section>`;
}
export function openQuick(p) {
  const conf=choice(p.scope);
  const items=option('','Ближайшее дело семьи',conf.pet)+p.db().pets.map((t,i)=>option(t.id,t.name+' · № '+(i+1),conf.pet)).join('');
  p.show('Быстрый переход',`<form id="quick" class="stack" novalidate>
    ${select('quick-pet','Кого показывать',items)}
    ${checked('quick-detail','Показывать название и срок после проверки доступа',conf.detailed===true)}
    <p class="small">При открытии без связи подробности скрыты. Если выбрано скрытие, откроется сразу карточка питомца. Быстрый переход не отмечает дела выполненными.</p>
    <button class="btn-dark" type="submit">Включить</button>
    ${conf.enabled?button('disable','Выключить и очистить'):''}</form>`);
  p.submit=()=>{
    if(!writeLocal(key(p.scope),{enabled:true,pet:p.val('quick-pet'),detailed:p.el('quick-detail').checked}))
      return p.error('Не удалось запомнить настройку на устройстве.');
    p.close();p.refresh();p.toast('Быстрый переход включён');
  };
  p.action=name=>{
    if(name!=='disable') return;
    if(!writeLocal(key(p.scope),null)) return p.error('Не удалось убрать настройку.');
    p.close();p.refresh();p.toast('Быстрый переход выключен');
  };
}
export function quickPage(snapshot,enabled) {
  const personal=snapshot&&!snapshot.neutral;
  return `<div class="head"><a class="link" href="#/">Мои питомцы</a></div>
    <section id="quick-card" class="card pad stack">
      <h1 class="h1">${personal?esc(snapshot.label):'Откройте Хвостик'}</h1>
      ${personal?`<span class="title">${esc(snapshot.when||'')}</span>
        <span class="small">Обновлено ${esc(new Date(snapshot.verifiedAt).toLocaleString('ru-RU'))}</span>`:''}
      ${enabled?`<button class="btn-dark" data-act="quick-go">${personal?'Открыть питомца':'Проверить и открыть'}</button>`:'<a class="btn-dark" href="#/settings">Настроить переход</a>'}
    </section>`;
}
