import {addDays,addMonths,dueDate,diffDays,iso,parseIso,isFact,upcomingAt} from './calendar.js';
import {actionsFor,dayState} from './journal.js';
import {courseDay} from './clock.js';
import {dateLabel,esc} from './panel.js';

const labels={done:'✓ Выполнено',fact:'● Записано',plan:'○ По плану',now:'! Срок наступил',moved:'→ Перенесено',
  past:'– Нет отметки',review:'? Сверить',estimate:'≈ Прогноз',cancel:'× Отменено'};
const short=['Пн','Вт','Ср','Чт','Пт','Сб','Вс'];
const fmt=new Intl.DateTimeFormat('ru-RU',{month:'long',year:'numeric'});
const time=new Intl.DateTimeFormat('ru-RU',{hour:'2-digit',minute:'2-digit'});
const takeLabel=group=>group.map(e=>[e.by,e.at&&time.format(new Date(e.at))].filter(Boolean).join(' · ')).filter(Boolean).join(', ');
function projection(u,last,add) {
  if (u.d<0||(!u.months&&!u.repDays)||iso(u.next)>last) return;
  const template={months:u.months,repDays:u.repDays,season:u.season};
  // Только условные даты на ближайшие 12 месяцев после настоящего срока.
  const horizon=addMonths(u.next,12);
  for (let at=u.next;at<horizon && iso(at)<last;) {
    const next=dueDate(at,template,at);
    if (+next<=+at||next>horizon) break;
    add(iso(next),u,'estimate','Если предыдущее дело будет выполнено в срок');
    at=next;
  }
}
function courseEntries(r,from,to,today,add) {
  const end=iso(addDays(parseIso(r.date),r.days-1));
  if (end<from||r.date>to) return;
  const days=new Map(), slots=new Map(), localToday=courseDay(r,today);
  for (const e of actionsFor(r)) {
    if (!days.has(e.day)) days.set(e.day,[]);
    days.get(e.day).push(e);
  }
  for(const s of r.ext?.slots||[]) {
    if (!slots.has(s.day)) slots.set(s.day,[]);
    slots.get(s.day).push(s);
  }
  const start=parseIso(r.date<from?from:r.date),n=diffDays(parseIso(end<to?end:to),start);
  for(let i=0;i<=n;i++) {
    const day=iso(addDays(start,i)),events=days.get(day)||[],{groups,review,count}=dayState(events);
    const open=!r.stopped,when=day<localToday?'past':day===localToday?'now':'plan';
    if (!open&&!count&&!review) continue;
    if (review) {add(day,r,'review','Есть несколько отметок одного приёма');continue;}
    const table=slots.get(day);
    if (table) {
      for (const s of table) {
        const used=groups.filter(g=>g[0]?.slot===s.position);
        if (!open&&!used.length) continue;
        const desc=s.time+' · '+s.zone+(used.length?' · '+used.map(takeLabel).join(', '):'');
        add(day,r,used.length?'done':when,desc);
      }
    } else {
      const details=groups.map(takeLabel).filter(Boolean).join(', ');
      add(day,r,count>=r.perDay||!open?'done':when,[count+' из '+r.perDay,details,open?'':'Курс завершён'].filter(Boolean).join(' · '));
    }
  }
}
export function monthEntries(db,pet,day,today) {
  const map=new Map(),from=day.slice(0,7)+'-01',to=iso(addDays(addMonths(parseIso(from),1),-1));
  for (let d=parseIso(from);iso(d)<=to;d=addDays(d,1)) {map.set(iso(d),[]);if(iso(d)===to) break;}
  const add=(date,row,state,note='',title=row.title)=>{
    if (map.has(date)) map.get(date).push({date,row,state,note,title});
  };
  for (const r of db.records) {
    if (r.pet!==pet) continue;
    for (const m of r.ext?.moves||[]) if (!m.cancelledAt)
      add(m.from,r,'moved','На '+dateLabel(m.to)+(m.by?' · '+m.by:''));
    if (r.ext?.cancelled) add(r.snooze||r.date,r,'cancel','Визит отменён');
    if (!isFact(r)) continue;
    if (r.type==='course') {courseEntries(r,from,to,today,add);continue;}
    const state=['observation','expense'].includes(r.type)?'fact':'done';
    add(r.date,r,state,[r.ext?.observed||r.ext?.care?.time,r.by].filter(Boolean).join(' · '));
  }
  for (const w of db.weights) if (w.pet===pet) add(w.date,w,'fact',w.by||'','Вес · '+String(w.kg).replace('.',',')+' кг');
  for (const u of upcomingAt(db,parseIso(today),{pet})) {
    const stamp=[u.ext?.time,u.ext?.zone,u.moved?'После переноса':''].filter(Boolean).join(' · ');
    add(iso(u.next),u,u.d<=0?'now':'plan',stamp);
    projection(u,to,add);
  }
  return map;
}
const command=(name,value,label,extra='')=>`<button type="button" class="link" data-act="${name}" data-v="${esc(value)}" ${extra}>${esc(label)}</button>`;
export function monthView(db,pet,day,today,meta) {
  const days=monthEntries(db,pet,day,today),rows=days.get(day)||[],start=parseIso(day.slice(0,7)+'-01');
  const lead=(start.getDay()+6)%7,active=[...days].filter(([key,a])=>a.length||key===day||key===today);
  const number=key=>Number(key.slice(8));
  return `<section class="card pad stack month-calendar">
    <div class="month-nav">${command('calendar-step','prev','‹','aria-label="Предыдущий месяц"')}
      <h3 aria-live="polite">${esc(fmt.format(start))}</h3>${command('calendar-step','next','›','aria-label="Следующий месяц"')}</div>
    <div class="inline-tools">${command('calendar-step','today','Сегодня')}
      <label class="month-picker">Дата<input type="date" id="calendar-picker" value="${day}"></label></div>
    <div class="month-grid" role="group" aria-label="Дни месяца с понедельника">
      ${short.map(n=>`<span>${n}</span>`).join('')}${'<i></i>'.repeat(lead)}
      ${[...days].map(([key,a])=>`<button type="button" data-act="calendar-day" data-v="${key}" aria-label="${dateLabel(key)} · событий ${a.length}" aria-pressed="${day===key}" ${key===today?'aria-current="date"':''}>
        <span>${number(key)}</span>${a.length?`<small>${a.length}</small>`:''}</button>`).join('')}
    </div>
    <details class="month-list"><summary>По дням · ${active.length}</summary>${active.map(([key,a])=>command('calendar-day',key,dateLabel(key)+' · событий '+a.length,`aria-pressed="${key===day}"`)).join('')}</details>
    <div class="stack" id="calendar-events"><h4 tabindex="-1">${dateLabel(day)} · событий ${rows.length}</h4>
      ${rows.map(({row,state,note,title})=>{
        const kind=row.type?'record':'weight',local=!db.demo&&(!meta||meta.pending?.[kind+':'+row.id]);
        return `<button type="button" class="month-event" data-act="calendar-open" data-id="${row.id}" data-type="${kind}">
          <span class="small">${esc(labels[state])}${local?(meta?' · ждёт обмена':' · на устройстве'):''}</span>
          <strong>${esc(title)}</strong>${note?`<span class="small">${esc(note)}</span>`:''}</button>`;
      }).join('')||'<span class="small">На этот день записей нет.</span>'}
    </div>
    <p class="small">Прогноз зависит от выполнения дел. Он показан на 12 месяцев после ближайшего срока и не создаёт напоминаний.</p></section>`;
}
