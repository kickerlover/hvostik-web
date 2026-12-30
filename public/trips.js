import {isIso} from './calendar.js';
import {esc,field,checked,dateLabel,button,observePanel} from './panel.js';
import {createRecord,updateCare,tripSchedule} from './care-data.js';
import {listFiles} from './file-store.js';
import {openArchive} from './archive.js';

const action=(name,label,value)=>button(name,label,value,'btn-dark');
const link=(name,label,value)=>button(name,label,value,'link');
const hint=text=>`<p class="small">${esc(text)}</p>`;
const dates=r=>dateLabel(r.date)+' — '+dateLabel(r.ext.care.end);
const status=p=>{
  const last=p.meta()?.lastReceived;
  return !p.meta()?'Только на этом устройстве':(last?'Обмен с семьёй '+new Date(last).toLocaleString('ru-RU'):'Первый обмен ещё не завершён')+
    (p.waiting()?' · изменения ждут отправки':'')+(!navigator.onLine?' · без связи':'');
};

export function openTrips(p) {
  let base=null, docs=[], schedule;
  p.onFileRemoved=id=>{
    const host=p.el('trip-files');
    if(!host||!docs.some(r=>r.id===id)) return;
    docs=docs.filter(r=>r.id!==id);
    for(const node of host.querySelectorAll('button')) if(node.dataset.v===id) node.remove();
    if(!docs.length) host.textContent='Документов для этих питомцев на устройстве нет.';
  };
  const title=id=>p.db().pets.find(pet=>pet.id===id)?.name||'Карточка недоступна';
  const all=()=>p.db().records.filter(r=>r.type==='trip'&&r.ext.care.pets.includes(p.pet)&&!r.ext.care.archived);
  const message=()=>`<p class="small" id="trip-sync">${esc(status(p))}</p>`;
  const refreshStatus=()=>{p.el('trip-sync').textContent=status(p);};
  function list() {
    base=null;
    const rows=all().sort((a,b)=>a.date.localeCompare(b.date));
    p.show('Поездки',`${action('new-trip','Собрать список')}${message()}
      ${rows.map(r=>button('trip',r.title+' · '+dates(r),r.id)).join('') || hint('Выберите даты, чтобы увидеть встречи, курсы и дела на время поездки.') }
      ${hint('Здесь только ваши записи. Уточните требования к поездке и документам самостоятельно.')}`);
    observePanel(p,()=>JSON.stringify(all().map(r=>[r.id,r.title,r.date,r.ext.care.end])),list,[],refreshStatus);
  }
  function editor(previous) {
    base=previous?structuredClone(previous):null;
    const pets=base?.ext.care.pets||[p.pet],anchor=base?.pet||p.pet;
    p.show(base?'Изменить поездку':'Новая поездка',`<form id="trip-form" class="stack" novalidate>
      ${field('trip-name','Название',base?.title||'Поездка','text','maxlength="80"')}
      ${field('trip-from','Первый день',base?.date||p.today(),'date')}
      ${field('trip-to','Последний день включительно',base?.ext.care.end||base?.date||p.today(),'date')}
      <fieldset class="stack"><legend>Кто едет</legend>${p.db().pets.map(pet=>checked('travel-'+pet.id,pet.name,pets.includes(pet.id),
        `data-travel="${esc(pet.id)}" ${pet.id===anchor?'disabled':''}`)).join('')}</fieldset>
      ${hint('Дела обновятся по календарю. Вещи и ваши отметки сохранятся.')}
      <button type="submit" class="btn-dark">${base?'Обновить список':'Собрать список'}</button>${link('trips','Назад')}</form>`);
  }
  const toggles=(id,label,packed,done,manual=false)=>`<div class="inline-tools">
    ${[['packed','Взяли',packed],['done','Выполнено',done]].map(([k,l,on])=>button((manual?'manual-':'trip-')+k,(on?'✓ ':'')+l,id,
        'btn-light outline',`aria-pressed="${on}" aria-label="${esc(l+' · '+label)}"`)).join('')}</div>`;
  async function view(id,keep=false) {
    const row=all().find(t=>t.id===id);
    if (!row) return list();
    base=structuredClone(row);docs=[];
    const x=row.ext.care;
    schedule=tripSchedule(p.db(),x.pets,row.date,x.end,p.today());
    const changed=schedule.snapshot!==x.snapshot;
    const index=p.show(row.title,`<div class="stack"><b>${esc(dates(row))}</b>
      ${hint(x.pets.map(title).join(' · '))}${message()}
      <div class="inline-tools">${link('trip-edit','Изменить даты и состав')}${link('trip','Обновить',row.id)}</div></div>
      ${changed?`<section class="card pad stack"><strong>Расписание изменилось</strong>
        ${hint('Список обновлён по текущим делам. Проверьте изменения.')}${button('confirm-plan','Проверили расписание')}</section>`:''}
      <h4>По календарю</h4>${hint('Обе отметки относятся только к поездке. Для приёма или списания откройте нужное дело.')}
      ${schedule.result.map(({row:r,text})=>{
        const name=title(r.pet)+' · '+r.title;
        return `<section class="card pad stack trip-event"><strong>${esc(name)}</strong>${hint(text)}
          ${toggles(r.id,name,x.packed.includes(r.id),x.done.includes(r.id))}
          ${link('event','К делу',r.id)}</section>`;
      }).join('')||hint('В эти дни в календаре нет дел.')}
      <h4>Вещи в дорогу</h4>
      ${x.manual.map(m=>`<section class="card pad stack trip-thing"><strong>${esc(m.name)}</strong>
        ${toggles(m.id,m.name,m.packed,m.done,true)}${link('forget-item','Убрать из списка',m.id)}</section>`).join('')}
      <form class="stack" id="trip-item" novalidate>${field('item-name','Что взять с собой','','text','maxlength="80"')}
        <button type="submit" class="btn-dark">Добавить вещь</button></form>
      <h4>Документы на этом устройстве</h4>${hint('В семейный список не отправляются.')}
      <div class="stack" id="trip-files" role="status">Ищем в архиве…</div>
      ${button('trips','Все поездки')}${link('archive-trip','Завершить поездку')}`,keep);
    observePanel(p,()=>{
      const current=all().find(t=>t.id===id);
      if(!current) return null;
      const {pets,end}=current.ext.care;
      const plan=tripSchedule(p.db(),pets,current.date,end,p.today());
      return JSON.stringify([current,pets.map(title),plan.snapshot,plan.result.map(item=>[item.row.title,item.text])]);
    },()=>view(id,true),['item-name'],refreshStatus);
    try {
      const files=await listFiles(p.scope);
      if (!p.active(index)) return;
      docs=files.filter(f=>x.pets.includes(f.pet)&&p.db().pets.some(pet=>pet.id===f.pet));
      p.el('trip-files').innerHTML=docs.map(d=>button('document',[title(d.pet),d.category,dateLabel(d.date)].join(' · '),d.id)).join('')||hint('Документов для этих питомцев на устройстве нет.');
    } catch {if(p.active(index)) p.el('trip-files').textContent='Локальный архив не открылся.';}
  }
  async function save(change,notice) {
    if (!p.commit([change])) return p.error('Поездка изменилась или не хватает места. Обновите список и проверьте его перед повтором.');
    await view(change.row.id,!!base);p.say(notice);
  }
  p.submit=f=>{
    if (f.id==='trip-form') {
      const date=p.val('trip-from'),end=p.val('trip-to'),title=p.val('trip-name');
      if (!title) return p.error('Назовите поездку.','trip-name');
      if (!isIso(date)) return p.error('Укажите первый день.','trip-from');
      if (!isIso(end)||end<date) return p.error('Конец поездки не может быть раньше начала.','trip-to');
      const pets=[...p.host.querySelectorAll('[data-travel]:checked')].map(e=>e.dataset.travel);
      if (!pets.length||pets.some(id=>!p.db().pets.some(pet=>pet.id===id))) return p.error('Проверьте выбранных питомцев.');
      const {snapshot}=tripSchedule(p.db(),pets,date,end,p.today());
      const x={end,pets,snapshot};
      return save(base?updateCare(base,x,{title,date}):{row:createRecord(p,'trip',title,{...x,manual:[],packed:[],done:[]},{date})},'Список собран');
    }
    const name=p.val('item-name'),manual=base.ext.care.manual;
    if (!name) return p.error('Напишите, что добавить.','item-name');
    if (manual.length>=120) return p.error('В списке уже 120 вещей.','item-name');
    return save(updateCare(base,{manual:[...manual,{id:p.uid(),name,packed:false,done:false}]}),'Вещь добавлена');
  };
  p.action=(name,id)=>{
    switch (name) {
      case 'trips':return list();
      case 'trip':return view(id);
      case 'new-trip':return editor();
      case 'trip-edit':return editor(base);
      case 'confirm-plan':return save(updateCare(base,{snapshot:schedule.snapshot}),'Расписание проверено');
      case 'archive-trip':return p.show('Завершить поездку?',`${hint('Список исчезнет из текущих поездок. Записи в журнале сохранятся.')}
        ${action('finish-trip','Завершить')}${button('trip','Вернуться',base.id)}`);
      case 'finish-trip':return save(updateCare(base,{archived:true}),'Поездка завершена');
      case 'document':{
        const doc=docs.find(d=>d.id===id);
        if(doc) return p.start(openArchive,{id},doc.pet);
        break;
      }
      case 'event':{
        const r=schedule.result.find(s=>s.row.id===id)?.row;
        if (!r) return;
        return r.type==='mealPlan'?p.options.open('meals',r.pet,r.id):p.goEntry(r.pet,id,'record');
      }
      case 'manual-packed':case 'manual-done':case 'forget-item':{
        const k=name.slice(7);
        const manual=base.ext.care.manual.filter(m=>name!=='forget-item'||m.id!==id)
          .map(m=>m.id===id?{...m,[k]:!m[k]}:m);
        return save(updateCare(base,{manual}),'Список обновлён');
      }
      case 'trip-packed':case 'trip-done':{
        const k=name.slice(5),v=base.ext.care[k];
        if (!schedule.result.some(d=>d.row.id===id)) return;
        return save(updateCare(base,{[k]:v.includes(id)?v.filter(x=>x!==id):[...v,id]}),'Изменён только список поездки');
      }
    }
  };
  return p.options.id?view(p.options.id):list();
}
