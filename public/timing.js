import {wall, describeSlot, courseDay} from './clock.js';
import {actionsFor,dayState} from './journal.js';

export function courseTiming(s,prev,zone,esc) {
  const active=!!s.slotMode;
  return `<div class="stack">
    <div class="seg" role="group" aria-label="Расписание курса">
      <button type="button" data-act="slot-mode" data-v="count" aria-pressed="${!active}">Только количество</button>
      <button type="button" data-act="slot-mode" data-v="timed" aria-pressed="${active}">По времени</button>
    </div>
    ${active?`<div class="field-row">
      ${Array.from({length:Math.min(4,s.perDay)},(_,i)=>`<div class="field"><label for="f-slot-${i+1}">Приём ${i+1}</label>
      <input id="f-slot-${i+1}" type="time" value="${esc(prev('f-slot-'+(i+1)) || '')}" required></div>`).join('')}</div>
      <div class="field"><label for="f-zone">Часовой пояс курса</label>
      <input id="f-zone" type="text" maxlength="64" value="${esc(prev('f-zone') || zone)}" autocomplete="off"></div>
      <p class="small">Часы выбираете вы. Сигналы по времени включаются отдельно в «Напоминаниях».${s.base?' В начатом курсе меняем расписание с завтрашнего дня.':''}</p>`:''}
    </div>`;
}
export function dailyTiming(course,fallback,now=Date.now()) {
  const day=courseDay(course,fallback,now);
  const rows=course.ext?.slots?.filter(slot=>slot.day===day)||[];
  const events=actionsFor(course).filter(e=>e.day===day);
  const {groups,review}=dayState(events);
  if (!rows.length) return {day,slots:[],next:null,review:!!review};
  const slots=rows.map(s=>({...s,group:groups.find(g=>g[0].slot===s.position)}));
  return {day,slots,review:!!review,next:review?null:slots.find(s=>!s.group)||null};
}
export function timedControls(c,info,deviceZone,esc) {
  return `<div class="schedule-list"><span class="small">${esc(info.day.split('-').reverse().join('.'))} · Осталось ${info.slots.filter(slot=>!slot.group).length} из ${info.slots.length}</span>
    ${info.slots.map(slot=>`<div class="line"><span class="grow"><strong>${esc(describeSlot(slot,deviceZone))}</strong>
      ${slot.group?`<span class="small">Отмечено · ${esc(slot.group.map(e=>e.by||'Участник семьи').join(', '))}</span>`:''}</span>
      <button type="button" class="${slot.group?'link':'btn-dark'}" data-act="${slot.group?'untake':'take'}" data-id="${c.id}"
        data-position="${slot.position}" data-day="${slot.day}" aria-label="${slot.group?'Отменить':'Отметить'} приём ${esc(c.title)} в ${slot.time}">${slot.group?'Отменить':'Отметить'}</button>
    </div>`).join('')}</div>`;
}
export function scheduleLabel(c,fromDay) {
  const a=c.ext?.slots;
  if (!a?.length) return '';
  const begin=fromDay?a.find(s=>s.day>=fromDay)?.day:a.at(-1).day;
  if (!begin) return 'Только количество';
  return [a.filter(s=>s.day===begin).map(s=>s.time).join(', '),c.ext.zone].join(' · ');
}
export function visitTiming(r,zone) {
  if (!r.ext?.planned) return '';
  const {time,instant,clinic}=r.ext;
  const detail=time && instant?describeSlot({day:r.snooze||r.date,time,zone:r.ext.zone,at:instant},zone):[time,r.ext.zone].filter(Boolean).join(' · ');
  return [detail,clinic].filter(Boolean).join(' · ');
}
export function askTime(s,issue,host,esc) {
  const {problem,day,time,zone,next,values}=issue;
  const key=day+'T'+time;
  s.question={key,zone};
  const choice=(v,text)=>`<button type="button" class="btn-light outline" data-act="time-choice" data-v="${v}">${esc(text)}</button>`;
  const offset=t=> {
    const n=(Date.parse(key+'Z')-t)/60000;
    return 'UTC'+(n<0?'−':'+')+Math.floor(Math.abs(n)/60)+':'+String(Math.abs(n)%60).padStart(2,'0');
  };
  host.innerHTML=`<strong>Перевод часов · ${esc(day.split('-').reverse().join('.'))}</strong>
    <p>${esc(zone)} · ${esc(time)} ${problem==='gap'?'не существует в этот день. Укажите другое время или подтвердите ближайшее.':'встречается дважды. Выберите один вариант для этой даты.'}</p>
    <div class="row-btns">${problem==='gap'?(day===issue.nextDay?choice('next','Перенести на '+next):''):
       choice('first','Первое · '+offset(values[0]))+choice('last','Второе · '+offset(values[1]))}</div>`;
  host.hidden=false;
  host.focus({preventScroll:true});
  host.scrollIntoView({block:'center'});
}
export function wallChoices(base,zone,s) {
  const choices={};
  if (base?.ext?.zone===zone) {
    for (const x of base.ext.slots || []) {
      if (x.at && wall(x.at,zone)===x.day+'T'+x.time) choices[x.day+'T'+x.time]=x.at;
    }
    const {time,instant}=base.ext;
    if (time && instant) choices[(base.snooze||base.date)+'T'+time]=instant;
  }
  return {...choices,...s.selections?.[zone]};
}


const attemptLabels={unknown:'Нет подтверждения',accepted:'Служба приняла',expired:'Подписка истекла',retryable:'Временный отказ',failed:'Отказ службы',cancelled:'Отменено'};
export function activeSlots(db,at=Date.now()) {
  const planned=[];
  for(const c of db.records) {
    if (c.type!=='course' || c.stopped || !c.ext?.slots || !db.pets.some(p=>p.id===c.pet)) continue;
    const groups=new Map();
    for(const e of actionsFor(c)) {
      if (!groups.has(e.day)) groups.set(e.day,[]);
      groups.get(e.day).push(e);
    }
    const summaries=new Map([...groups].map(([day,events])=>[day,dayState(events)]));
    for (const slot of c.ext.slots) {
      const current=summaries.get(slot.day);
      if (slot.at<at || current?.review || current?.groups.some(g=>g[0].slot===slot.position)) continue;
      planned.push({...slot,id:c.id,title:c.title,pet:c.pet});
    }
  }
  return planned.sort((a,b)=>a.at-b.at || a.id.localeCompare(b.id));
}
export function timeLog(meta,db,on,esc,zone,dirty=false) {
  const items=activeSlots(db),rows=meta.timed||[],active=on && meta.timedEnabled;
  if (!items.length&&!rows.length&&!active) return '';
  const rowTime=at=>new Date(at).toLocaleString('ru-RU',{dateStyle:'short',timeStyle:'short'});
  const describe=id=>{
    const course=db.records.find(r=>r.id===id);
    const pet=db.pets.find(p=>p.id===course?.pet);
    return pet?esc(pet.name+' · '+course.title):'Запись удалена';
  };
  return `<details class="card pad stack" data-persist="clock-history">
    <summary>По времени · ${active?'включено':'выключено'}</summary>
    <p class="small para">${dirty?'Пока изменения не сохранены в семье, возможен сигнал по старому плану. ':''}
    ${active?'Служба может задержать доставку. Проверяем приём в первые пять минут, возможны повторы через 5 и 15 минут.':'Настройка действует отдельно для каждого устройства.'}</p>
    ${items.length?`<p class="title">Ближайшие приёмы · всего впереди ${items.length}</p>
    ${items.slice(0,8).map(x=>`<p class="para small">${describe(x.id)} · ${esc(x.day.split('-').reverse().join('.'))} · ${esc(describeSlot(x,zone))} · ${active?'Ждёт отправки':'Запланировано'}</p>`).join('')}`:''}
    ${rows.length?`<p class="title">Попытки отправки по времени</p>
      ${rows.map(r=>`<div class="change-line"><b>${esc(attemptLabels[r.status]||'Нет подтверждения')}${r.cancelledAt?' · Отменено':''}</b>
      <span>${r.me?'Это устройство':esc(r.deviceName||'Прежнее устройство')} · ${describe(r.recordId)}</span>
      <span class="small">По плану ${esc(rowTime(r.due))} · попытка ${Number(r.attempt)} · ${esc(rowTime(r.triedAt))}</span></div>`).join('')}
      <p class="small">Время указано для этого устройства. Подтверждение службы не гарантирует показ на экране.${meta.timedLimited?' Видна только часть истории.':''}</p>`:'<p class="small">Попыток пока нет.</p>'}
  </details>`;
}
