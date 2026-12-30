import {dateLabel,button,field,esc,select,option} from './panel.js';
import {isFact,newestFirst,iso,addDays,parseIso} from './calendar.js';
import {actionsFor,dayState} from './journal.js';
import {courseDay} from './clock.js';


import {observationOptions as observations} from './details.js';
export function observationText(r) {
  return [r.ext?.observed,...Object.keys(observations).filter(k=>r.ext?.[k])
    .map(k=>observations[k][0]+' — '+r.ext[k]),r.note].filter(Boolean).join(' · ');
}
const links=(db,s,prev,type,id,label)=>{
  const items=db.records.filter(r=>r.type===type&&r.pet===s.pet&&isFact(r)).sort(newestFirst);
  const old=prev(id);
  if (!items.length&&!old) return '';
  const fallback=old&&!items.some(r=>r.id===old)?option(old,'Предыдущая запись недоступна',old):'';
  return select(id,label,option('','Без связи',old)+fallback+items.map(r=>option(r.id,dateLabel(r.date)+' · '+r.title,old)).join(''));
};
export function observationFields(s,prev,db) {
  const d=new Date();
  const tm=[d.getHours(),d.getMinutes()].map(v=>String(v).padStart(2,'0')).join(':');
  return `${field('f-time','Время наблюдения',prev('f-time')??tm,'time')}
    <p class="small">Выберите хотя бы один показатель или напишите заметку. Пустые поля останутся пустыми.</p>
    ${Object.entries(observations).map(([id,[label,...values]])=>select('f-'+id,label,option('','Не указано',prev('f-'+id))+
      values.map(x=>option(x,x,prev('f-'+id))).join(''))).join('')}
    ${links(db,s,prev,'course','f-course-link','Связь с курсом')}`;
}
export function medicineFields(s,prev,db) {
  if (s.planned||!['visit','course'].includes(s.type)) return '';
  const isVisit=s.type==='visit';
  return `<details class="file-adjust" ${s.showMedicine?'open':''}><summary>${isVisit?'Препарат для истории':'Препарат и исходный визит'}</summary>
    <div class="stack">
    ${field('f-medicine','Название и форма препарата',prev('f-medicine')||'','text','maxlength="80"')}
    <p class="small">Для общей истории указывайте одно и то же название. ${isVisit?'Назначение не добавляет приёмов.':'Если оставить поле пустым, используем название курса.'}</p>
    ${isVisit?'':links(db,s,prev,'visit','f-visit-link','Где назначили')}</div></details>`;
}
export function medicineGroups(db,pet) {
  const map=new Map();
  for (const r of db.records.filter(r=>r.pet===pet&&isFact(r)).sort(newestFirst)) {
    if (r.type!=='course'&&!(r.type==='visit' && (r.ext?.medicine||r.meds))) continue;
    const named=r.ext?.medicine || (r.type==='course'?r.title:'');
    // Без подтверждённого названия назначение остаётся отдельной строкой.
    const key=named?'title:'+named.trim():'visit:'+r.id;
    if (!map.has(key)) map.set(key,{key,name:named||'Назначение от '+dateLabel(r.date),rows:[],count:0});
    const group=map.get(key);
    group.rows.push(r);
    if (r.type==='course') group.count+=Object.values(r.marks||{}).reduce((a,b)=>a+b,0);
  }
  return [...map.values()];
}
export function openMedicines(p) {
  let choice='',stamp='';
  const partial=()=>p.meta()?.more||p.waiting()||p.meta()?.missing?.length||p.db().repairs?.length;
  const signature=()=>JSON.stringify([p.today(),p.meta()?.cursor,!!partial(),
    p.db().records.filter(r=>r.pet===p.pet&&['course','visit','observation'].includes(r.type)).map(r=>[r.id,r.ts])]);
  const show=(keep=false)=>{
    const db=p.db(),groups=medicineGroups(db,p.pet),selected=choice?groups.find(g=>g.key===choice):groups[0];
    const expanded=keep?new Set([...p.host.querySelectorAll('[data-marks][open]')].map(el=>el.dataset.marks)):new Set();
    choice=selected?.key||choice;
    stamp=signature();
    const go=(id,label)=>button('goto',label,id,'link');
    const describe=r=>{
      const obs=db.records.filter(x=>x.pet===p.pet&&x.type==='observation'&&isFact(x)&&x.ext?.courseId===r.id).sort(newestFirst);
      if (r.type==='visit') return `<section class="card pad stack"><b>Назначено · ${dateLabel(r.date)}</b>
        <span class="para pre">${esc(r.meds||r.ext.medicine)}</span>${go(r.id,'Открыть визит')}</section>`;
      const end=iso(addDays(parseIso(r.date),r.days-1)),day=courseDay(r,p.today());
      const status=r.stopped?(r.stopped<r.date?'Отменён до начала':'Завершён '+dateLabel(r.stopped)):day<r.date?'Запланирован':end<day?'Завершён':'Идёт';
      const link=db.records.find(x=>x.pet===p.pet&&x.id===r.ext?.visitId&&x.type==='visit'&&isFact(x));
      const events=actionsFor(r);
      const marks=Object.entries(r.marks||{}).sort(([a],[b])=>a.localeCompare(b));
      const n=marks.reduce((s,[,v])=>s+v,0);
      return `<section class="card pad stack"><b>${esc(r.title)} · ${status}</b>
        <span class="small">Назначено · ${dateLabel(r.date)} — ${dateLabel(end)} · в день ${r.perDay}</span>
        ${r.note?`<span class="para pre">${esc(r.note)}</span>`:''}
        <details data-marks="${esc(r.id)}" ${expanded.has(r.id)?'open':''}><summary>Отмечено · ${n}</summary>${marks.map(([day,n])=>{
          const state=dayState(events.filter(e=>e.day===day));
          return `<p class="para">${dateLabel(day)} · ${n}${state.review?' · На сверке':''}</p>`;
        }).join('') || '<p class="small">Отметок нет</p>'}</details>
        ${go(r.id,'К записи курса')}${link?go(link.id,'К исходному визиту'):''}
        ${obs.map(o=>go(o.id,dateLabel(o.date)+' · '+observationText(o))).join('')}</section>`;
    };
    const range=selected?.rows.map(r=>r.date).sort();
    const available=partial()?'Только доступная часть истории.'+(range?.length?
      ' Даты записей с '+dateLabel(range[0])+' по '+dateLabel(range.at(-1))+'.':''):'По сохранённым записям.';
    const opts=(selected?'':option('','Выберите препарат',''))+groups.map(g=>option(g.key,g.name,choice)).join('');
    p.show('История препаратов',`<p class="small">${esc(db.pets.find(x=>x.id===p.pet)?.name)} · ${available} Похожие названия разделены.</p>
      ${groups.length?select('drug-name','Препарат',opts):''}
      ${selected?`<strong>Отмечено приёмов · ${selected.count}</strong>${selected.rows.map(describe).join('')}`:
        groups.length?'<p class="para">Прежняя запись изменилась. Выберите препарат из списка.</p>':'<p class="para">Сначала добавьте курс или назначение в визите.</p>'}`,keep);
  };
  p.onJournal=()=>{
    if (signature()===stamp) return;
    show(true);
    p.say('История обновилась.');
  };
  p.change=el=>{if(el.id==='drug-name'){choice=el.value;show();p.el('drug-name')?.focus();}};
  p.action=(act,id)=>{if(act==='goto') p.goEntry(p.pet,id,'record');};
  show();
}
