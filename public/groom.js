import {addDays,parseIso,parseSeason,inSeason,seasonStart,iso,isIso,isFact,newestFirst,seriesKey,dueDate,pendingRecords} from './calendar.js';
import {esc,field,select,option,dateLabel,button} from './panel.js';
import {updateCare,createRecord} from './care-data.js';

const action=(name,label,value)=>button(name,label,value,'btn-dark');
const link=(name,label,value)=>button(name,label,value,'link');
const hint=text=>`<p class="small">${esc(text)}</p>`;
const submit=label=>`<button type="submit" class="btn-dark">${label}</button>`;
export function openMove(p) {
  const {record,save}=p.options;
  const before=iso(dueDate(parseIso(record.date),record,parseIso(p.today())));
  const season=parseSeason(record.season);
  let when='',other='';
  const form=()=>p.show('Новая дата',`<p class="title">${esc(record.title)}</p>
    ${hint('Сейчас срок '+dateLabel(before))}
    <form class="stack" novalidate>${field('move-to','На какой день',when,'date',`min="${iso(addDays(parseIso(p.today()),1))}"`)}
    ${submit('Проверить дату')}</form>`);
  p.submit=()=>{
    when=p.val('move-to');
    if (!isIso(when)||when<=p.today()) return p.error('Выберите будущий день.','move-to');
    if (when===before) return p.error('Уже назначено на этот день.','move-to');
    other=season&&!inSeason(parseIso(when),season)?iso(seasonStart(parseIso(when),season)):'';
    p.show('Перенести дело',`<b>${esc(record.title)} · ${dateLabel(before)} → ${dateLabel(when)}</b>
      ${hint(other?'Это вне сезона. Можно сделать разовое исключение или подождать до нового сезона.':'Интервал следующих повторов сохранится.')}
      ${action('choose-date','Назначить на '+dateLabel(when))}
      ${other?button('choose-season','Начало сезона · '+dateLabel(other)):''}${link('back','Другая дата')}`);
  };
  p.action=name=>{
    if (name==='back') return form();
    const opening=name==='choose-season';
    if (name!=='choose-date'&&!opening) return;
    const day=opening?other:when;
    if (!isIso(day)||day<=p.today()) return form();
    if (day===before) {p.close();p.toast('Прежний срок сохранён');return;}
    save(record,day,opening?'opening':'reschedule');
  };
  form();
}

const rule=x=>x.days?'Через '+x.days+' дн.':x.months?'Через '+x.months+' мес.':'Без повтора';
export function openTemplates(p) {
  const rows=()=>p.db().records.filter(r=>r.pet===p.pet);
  const variants=()=>rows().filter(r=>r.type==='template'&&!r.ext.care.archived);
  const source=id=>rows().find(r=>r.type==='groom'&&r.id===id);
  const facts=()=>rows().filter(r=>r.type==='groom'&&isFact(r)).sort(newestFirst);
  const latest=t=>{
    const ref=source(t.ext.care.source);
    return ref&&facts().find(r=>seriesKey(r)===seriesKey(ref));
  };
  let context={};
  const home=()=>{
    const active=variants();
    const seen=new Set(active.map(t=>source(t.ext.care.source)).filter(Boolean).map(seriesKey));
    const previous=facts().filter(r=>{
      if (seen.has(seriesKey(r))) return false;
      seen.add(seriesKey(r));return true;
    });
    p.show('Варианты ухода',`${action('new-groom','Записать процедуру')}${button('appointment','Назначить на дату')}
      ${hint('У каждой процедуры свой интервал. Цену и факт выполнения нужно подтвердить заново.')}
      ${active.map(t=>{
        const prior=latest(t), x=t.ext.care;
        return `<section class="card pad stack"><strong>${esc(t.title)}</strong>
          ${hint([rule(x),prior?'Последний раз '+dateLabel(prior.date):'Исходная запись удалена'].join(' · '))}
          ${prior?button('repeat-groom','Повторить',t.id):''}<div class="inline-tools">${link('edit-template','Изменить',t.id)}
          ${link('drop-template','Убрать вариант',t.id)}</div></section>`;
      }).join('')}
      ${previous.length?'<h4>Из прошлых процедур</h4>':''}
      ${previous.map(r=>button('remember',r.title+' · '+dateLabel(r.date),r.id)).join('')}
      ${!active.length&&!previous.length?hint('После первой процедуры здесь можно будет сохранить её как вариант.'):''}`);
  };
  const editor=(ref,base)=>{
    context=structuredClone({base,ref});
    const x=base?.ext.care || {months:ref.months,days:ref.repDays,season:ref.season};
    const unit=x.months?'month':x.days?'day':'once';
    p.show('Вариант ухода',`<form id="template" class="stack" novalidate>
      ${field('variant-title','Процедура',(base||ref).title,'text','maxlength="80"')}
      ${select('variant-unit','Интервал',[['once','Без повтора'],['day','В днях'],['month','В месяцах']].map(([k,v])=>option(k,v,unit)).join(''))}
      <div id="unit-wrap" ${unit==='once'?'hidden':''}>${field('variant-step','Через сколько',x.months||x.days||1,'number','min="1"')}</div>
      ${hint('Прошлые записи и уже назначенные сроки не изменятся.'+(x.season?' Сохранится сезон прежней процедуры.':''))}
      ${submit('Сохранить вариант')}</form>`);
  };
  p.change=el=>{if(el.id==='variant-unit') p.el('unit-wrap').hidden=el.value==='once';};
  p.submit=f=>{
    const booking=f.id==='booking', key=booking?'book-title':'variant-title',title=p.val(key);
    if (!title) return p.error('Укажите процедуру.',key);
    if (booking) {
      const day=p.val('book-day');
      if (!isIso(day)||day<p.today()) return p.error('Выберите сегодня или будущий день.','book-day');
      if (pendingRecords(p.db(),{type:'groom',pet:p.pet}).some(r=>r.title.toLowerCase()===title.toLowerCase()&&
          iso(dueDate(parseIso(r.date),r,parseIso(p.today())))===day)) return p.error('Такое дело на этот день уже есть.','book-day');
      const id=p.uid();
      if (!p.commit([{row:{id,type:'groom',title,pet:p.pet,date:day,nextDate:day,ext:{seriesId:id,booking:true}}}])) return p.error('Не удалось назначить. Проверьте данные.');
      p.close();p.toast('Назначено на '+dateLabel(day));return;
    }
    const {base,ref}=context;
    if (!ref||!source(ref.id)) return p.error('Исходная процедура удалена.');
    if (variants().some(t=>t.id!==base?.id&&latest(t)&&seriesKey(latest(t))===seriesKey(ref))) return p.error('Такой вариант уже сохранён.');
    const unit=p.val('variant-unit'),n=Number(p.val('variant-step')),max=unit==='month'?36:730;
    if (unit!=='once'&&(!Number.isInteger(n)||n<1||n>max)) return p.error('Укажите целое число от 1 до '+max+'.','variant-step');
    const x={months:unit==='month'?n:0,days:unit==='day'?n:0,source:ref.id,season:base?.ext.care.season||ref.season||''};
    if (!p.commit([base?updateCare(base,x,{title}):{row:createRecord(p,'template',title,x)}])) return p.error('Вариант изменился. Откройте его заново.');
    home();p.say('Вариант сохранён');
  };
  p.action=(name,id)=>{
    const t=variants().find(r=>r.id===id),ref=t?latest(t):source(id);
    switch (name) {
      case 'home':return home();
      case 'new-groom':return p.add('groom');
      case 'appointment':return p.show('Назначить уход',`<form class="stack" id="booking" novalidate>
        ${field('book-title','Процедура','','text','maxlength="80"')}
        ${field('book-day','Дата',p.today(),'date',`min="${p.today()}"`)}
        ${hint('Разовое дело. Оплату укажите после выполнения.')}${submit('Назначить')}</form>`);
      case 'remember':case 'edit-template':
        return ref?editor(ref,t):p.error('Исходная процедура удалена. Уберите этот вариант.');
      case 'repeat-groom':if (ref&&t) p.options.use(ref,t);else home();break;
      case 'drop-template':{
        if (!t) return home();
        const active=ref&&pendingRecords(p.db(),{type:'groom',pet:p.pet}).find(x=>x.id===ref.id);
        context=structuredClone({t,active});
        p.show('Убрать вариант?',`<strong>${esc(t.title)}</strong>${hint('Все выполненные процедуры останутся в истории.')}
          ${active?button('remove-keep','Убрать вариант и оставить повтор')+button('remove-stop','Убрать вариант и выключить повтор'):button('remove-keep','Убрать вариант')}
          ${link('home','Назад')}`);break;
      }
      case 'remove-keep':case 'remove-stop':{
        const {t,active}=context,changes=[updateCare(t,{archived:true})];
        if (name==='remove-stop'&&active) changes.push({base:active,row:{...active,months:0,repDays:0,season:'',snooze:null}});
        if (!p.commit(changes)) return p.error('Данные изменились. Проверьте расписание.');
        home();p.say('Вариант убран');break;
      }
    }
  };
  home();
}
