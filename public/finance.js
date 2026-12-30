import {isIso,isFact,addMonths,iso,parseIso} from './calendar.js';
import {esc,field,checked,dateLabel,button,select,option} from './panel.js';
import {categories} from './care-schema.js';
import {createRecord,updateCare} from './care-data.js';
import {charges,bounds,summary,compare,monthly,parsePrice,within,costTypes,rub,price} from './finance-data.js';
import {measurements} from './history.js';

const action=(name,label,value)=>button(name,label,value,'btn-dark');
const link=(name,label,value)=>button(name,label,value,'link');
const hint=text=>`<p class="small">${esc(text)}</p>`;
const dates=({from,to})=>dateLabel(from)+' — '+dateLabel(to);
const kg=n=>String(n).replace('.',',')+' кг';
const choices={month:'Месяц',quarter:'Квартал',year:'Год',custom:'Свои даты'};
const submit=text=>`<button class="btn-dark" type="submit">${text}</button>`;
const unitMonths={month:1,quarter:3,year:12};
const options=(items,current)=>items.map(([v,label])=>option(v,label,current)).join('');
const petName=(p,id)=>p.db().pets.find(pet=>pet.id===id)?.name||'Карточка недоступна';

export function openFinance(p) {
  const weight=p.options.area==='weight';
  const today=p.today();
  let selected={unit:'year',anchor:today,end:today,pet:p.pet||'',category:'',type:''};
  let active='',base=null,report=false,signature='';
  const range=()=>({...bounds(selected.unit,selected.anchor,today,selected.end),...selected});
  const rules=()=>`<form id="finance-filter" class="stack" novalidate>
    ${select('period-unit','Период',options(Object.entries(choices),selected.unit))}
    <div id="period-custom" ${selected.unit==='custom'?'':'hidden'}>
      ${field('period-from','С',range().from,'date',`max="${today}"`)}
      ${field('period-to','По включительно',range().to,'date',`max="${today}"`)}
      ${submit('Применить даты')}</div>
    ${!weight?`<details class="finance-filters" ${selected.category||selected.type?'open':''}><summary>Фильтры</summary>
      ${select('finance-pet','Питомец',options([['','Все питомцы'],...p.db().pets.map(t=>[t.id,t.name])],selected.pet))}
      ${select('finance-type','Вид записи',options([['','Все виды'],...Object.entries(costTypes)],selected.type))}
      ${select('finance-cat','Категория',options([['','Все категории'],...categories.map(k=>[k,k])],selected.category))}
      ${link('reset','Сбросить фильтры')}</details>`:''}</form>`;

  function axis(o) {
    const next=o.unit!=='custom'&&iso(addMonths(parseIso(o.from),unitMonths[o.unit]));
    return `<strong class="finance-dates">${esc(dates(o))}</strong>${o.unit==='custom'?'':`<div class="inline-tools">
      ${link('previous','Назад')}${link('current','Текущий период')}${button('next','Вперёд','','link',next>today?'disabled':'')}</div>`}`;
  }
  const weights=o=>{
    const ws=p.db().weights.filter(w=>w.pet===o.pet&&within(w,o));
    const {values}=measurements(ws,Infinity);
    return `${p.options.chart(ws,p.db().pets.find(r=>r.id===p.pet),Infinity)}
      ${values.length?`<table class="numbers-table"><caption>Вес по датам · ${values.length}</caption>
      <thead><tr><th scope="col">Дата</th><th scope="col">Кг</th></tr></thead><tbody>
      ${values.map(w=>`<tr><th scope="row">${link('measurement',dateLabel(w.date),w.id)}</th><td>${kg(w.kg)}</td></tr>`).join('')}
      </tbody></table>`:hint('За этот период измерений нет.')}`;
  };
  const entry=r=>`<div class="line"><span class="grow"><b>${esc(r.row.title)}</b>
    <span class="small">${esc([dateLabel(r.date),petName(p,r.pet),r.category,price(r.row)].join(' · '))}</span>
    ${r.source?link('source','Связано · '+r.source.title,r.source.id):''}</span>
    ${link(r.row.type==='expense'?'edit-expense':'source','Открыть',r.row.id)}</div>`;
  const splits=(title,rows,names)=>`<details><summary>${title}</summary>${rows.map(r=>`<div class="line"><span>${esc(names(r.key))}</span><b>${rub(r.cents)}</b></div>`).join('')}</details>`;
  function spending(o) {
    const data=charges(p.db(),today),cur=summary(data,o),prev=summary(data,{...o,from:o.prevFrom,to:o.prevTo});
    const {diff,percent}=compare(cur,prev),months=monthly(data,o),max=Math.max(1,...months.map(v=>v.cents));
    const focus=months.find(m=>m.key===active);
    const part=cur.missing||cur.issues.length||p.waiting()||p.meta()?.more||p.meta()?.missing?.length||(!navigator.onLine&&p.meta());
    const comparison=(diff>0?'+':'')+rub(diff)+(percent===null?'':' ('+String(percent).replace('.',',')+' %)');
    return `<section class="card pad stack"><b class="num" id="finance-total">${rub(cur.cents)}</b>
      ${hint((part?'По известным суммам':'Всего за период')+' · '+(o.pet?petName(p,o.pet):'Все питомцы')+
        ' · без цены '+cur.missing+' · бесплатно '+cur.free)}
      ${hint('Разница с '+dates({from:o.prevFrom,to:o.prevTo})+' · '+comparison)}
      ${p.waiting()||p.meta()&&(!navigator.onLine||p.meta().more||p.meta().missing?.length)?hint('Обмен не завершён. Итог может измениться.'):''}
      ${cur.issues.length?`<div class="stack"><b>Требуют сверки · ${cur.issues.length}</b>${hint('Эти записи не включены в итог. Проверьте похожие записи или связь с расходом.')}${cur.issues.map(entry).join('')}</div>`:''}
      ${splits('По питомцам',cur.byPet,id=>petName(p,id))}${splits('По категориям',cur.byCategory,s=>s)}
      ${splits('По видам записей',cur.byType,k=>costTypes[k])}</section>
      ${months.length?`<div class="spend-bars" role="group" aria-label="Расходы по месяцам">
        ${months.map(m=>`<button type="button" class="spend-month" data-panel="month" data-v="${m.key}" aria-pressed="${m.key===active}" aria-label="${dates(m)} · ${rub(m.cents)} · без цены ${m.missing}">
          <i aria-hidden="true" style="height:${Math.max(m.cents?2:0,Math.round(m.cents/max*100))}%"></i>
          <span>${m.key.slice(5)}.${m.key.slice(2,4)}</span></button>`).join('')}</div>
        <details><summary>Таблица по месяцам</summary><table class="numbers-table"><caption>Суммы по датам</caption>
          <thead><tr><th scope="col">Период</th><th scope="col">Сумма</th></tr></thead>
          <tbody>${months.map(m=>`<tr><th scope="row">${link('month',dates(m),m.key)}</th>
            <td>${rub(m.cents)}${m.missing?hint('Без цены '+m.missing):''}</td></tr>`).join('')}</tbody></table></details>`:''}
      <section id="finance-lines" class="stack"><strong>${focus?dates(focus)+' · '+rub(focus.cents):'Записи за период'}</strong>
      ${focus?link('all-months','Все месяцы'):''}
      ${(focus||cur).rows.map(entry).join('')||hint('В этом периоде по выбранным условиям записей нет.')}</section>`;
  }
  const stamp=()=>JSON.stringify([p.db().pets.map(t=>[t.id,t.name]),(weight?p.db().weights:p.db().records).map(r=>[r.id,r.ts]),p.waiting(),p.meta()?.more]);
  const show=(keep=false)=>{
    report=true;base=null;signature=stamp();
    const o=range();
    const expanded=p.find('.finance-filters')?.open;
    const table=p.find('.numbers-table')?.closest('details')?.open;
    const scroll=p.find('.spend-bars')?.scrollLeft;
    p.show(weight?'Вес · '+petName(p,p.pet):'Расходы',`${weight?'':action('add-expense','Добавить расход')}
      ${rules()}${axis(o)}${weight?weights(o):spending(o)}`,keep);
    if (expanded&&p.find('.finance-filters')) p.find('.finance-filters').open=true;
    if (table&&p.find('.numbers-table')?.closest('details')) p.find('.numbers-table').closest('details').open=true;
    if (scroll&&p.find('.spend-bars')) p.find('.spend-bars').scrollLeft=scroll;
  };
  p.onJournal=()=>{
    if (!report||stamp()===signature||p.el('period-unit')?.value==='custom'&&
        (p.val('period-from')!==range().from||p.val('period-to')!==range().to)) return;
    show(true);p.say('Данные обновились');
  };

  function editor(previous) {
    report=false;
    base=previous?structuredClone(previous):null;
    const pet=base?.pet||selected.pet||p.pet||p.db().pets[0]?.id;
    if (!pet) return p.error('Сначала добавьте питомца.');
    const current=base?.ext.care;
    p.show(base?'Исправить расход':'Новый расход',`<form id="expense-edit" class="stack" novalidate>
      ${base?`<strong>${esc(petName(p,pet))}</strong>`:select('expense-pet','Питомец',options(p.db().pets.map(t=>[t.id,t.name]),pet))}
      ${field('expense-title','Что оплатили',base?.title,'text','maxlength="80"')}
      ${field('expense-date','День покупки',base?.date||today,'date',`max="${today}"`)}
      ${select('expense-category','Категория',options(categories.map(k=>[k,k]),current?.category||selected.category||'Покупки'))}
      ${field('expense-value','Сумма, ₽',base?.cost?String(base.cost).replace('.',','):'','text','inputmode="decimal" maxlength="12"')}
      ${checked('expense-free','Бесплатно',!!base&&!base.cost&&base.ext.knownCost)}
      ${hint('Если цена неизвестна, оставьте сумму пустой.')}
      ${select('expense-link','Связать с записью без цены',links(pet,current?.linked||''))}
      ${hint('Связанный расход учитывается один раз, в день покупки.')}
      ${field('expense-note','Заметка',base?.note,'text','maxlength="300"')}
      ${submit('Сохранить расход')}</form>
      ${base?button('cancel-expense','Отменить расход'):''}${link('overview','К расходам')}`);
  }
  function links(pet,chosen) {
    const data=charges(p.db(),today),items=data.rows.filter(r=>r.pet===pet&&r.row.type!=='expense'&&!r.known);
    const current=p.db().records.find(r=>r.id===chosen&&r.pet===pet&&r.type!=='expense'&&isFact(r));
    if (current&&!items.some(r=>r.row.id===chosen)) items.unshift({row:current});
    return option('','Без связи',chosen)+items.map(({row:r})=>option(r.id,r.title+' · '+dateLabel(r.date),chosen)).join('');
  }
  p.submit=f=>{
    if (f.id==='finance-filter') {
      const anchor=p.val('period-from'),end=p.val('period-to');
      if(!bounds('custom',anchor,today,end)) return p.error('Проверьте обе даты. Конечная дата должна быть между начальной и сегодняшней.','period-to');
      selected={...selected,unit:'custom',anchor,end}; active='';show(true);return;
    }
    const title=p.val('expense-title'),date=p.val('expense-date'),note=p.val('expense-note'),pet=base?.pet||p.val('expense-pet');
    if (!title) return p.error('Напишите, что оплатили.','expense-title');
    if (!isIso(date)||date>today) return p.error('Введите дату не позже сегодняшнего дня.','expense-date');
    const raw=p.val('expense-value'),free=p.el('expense-free').checked,amount=parsePrice(raw);
    if ((raw&&(amount===null||amount===0&&!free))||free&&amount) return p.error('Укажите положительную сумму до копеек или оставьте поле пустым. Для нулевой цены выберите «Бесплатно».','expense-value');
    const linked=p.val('expense-link'),category=p.val('expense-category'),cost=(amount||0)/100;
    if (linked) {
      const fact=p.db().records.find(r=>r.pet===pet&&r.id===linked&&r.type!=='expense'&&isFact(r)&&!r.cost&&!r.ext?.knownCost);
      if (!fact||p.db().records.some(r=>r.id!==base?.id&&r.type==='expense'&&r.ext.care.linked===linked&&isFact(r))) return p.error('Связь изменилась. Выберите другую запись без цены.','expense-link');
    }
    const x={category,...(linked?{linked}:{})};
    const row=base?{...base,title,date,cost,note,ext:{...base.ext,care:x}}:createRecord(p,'expense',title,x,{pet,date,cost,note});
    if (raw||free) row.ext.knownCost=true;else delete row.ext.knownCost;
    if(!p.commit([{row,base}])) return p.error('Расход изменился или не хватает места. Проверьте данные.');
    const visible=within(row,range())&&(!selected.pet||pet===selected.pet)&&!selected.type&&(!selected.category||selected.category===category);
    if(!visible) selected={unit:'month',anchor:date,end:today,pet,category:'',type:''};
    active='';show();p.say('Расход сохранён'+(p.waiting()?' · ждёт обмена':''));
  };
  p.change=el=>{
    if(el.id==='expense-pet') {p.el('expense-link').innerHTML=links(el.value,'');return;}
    if(el.id==='period-unit') {
      if(el.value==='custom') {p.el('period-custom').hidden=false;p.el('period-from').focus();return;}
      selected.unit=el.value;selected.end=today;
    } else if (['finance-pet','finance-type','finance-cat'].includes(el.id)) {
      selected[{'finance-pet':'pet','finance-type':'type','finance-cat':'category'}[el.id]]=el.value;
    } else return;
    active='';show(true);p.el(el.id)?.focus({preventScroll:true});
  };
  p.action=(name,id)=>{
    switch(name) {
      case 'source':case 'measurement':{
        const weight=name==='measurement',row=(weight?p.db().weights:p.db().records).find(r=>r.id===id);
        if (row) p.goEntry(row.pet,id,weight?'weight':'record');
        return;
      }
      case 'add-expense':return editor();
      case 'edit-expense':{
        const r=p.db().records.find(r=>r.id===id&&r.type==='expense'&&isFact(r));
        return r?editor(r):show();
      }
      case 'cancel-expense':return p.show('Отменить расход?',`<strong>${esc(base.title)} · ${price(base)}</strong>
        ${hint('Сумма уйдёт из итогов. Связанная запись останется в журнале.')}
        ${action('void-expense','Подтвердить отмену')}${button('edit-expense','Назад',base.id)}`);
      case 'void-expense':
        if (!p.commit([updateCare(base,{voided:true})])) return p.error('Данные изменились, откройте расход заново.');
        active='';show();p.say('Расход отменён');return;
      case 'overview':show();return;
      case 'reset':Object.assign(selected,{pet:'',category:'',type:''});break;
      case 'month':
        active=id;show(true);p.el('finance-lines').scrollIntoView({block:'start'});
        p.find('#finance-lines button')?.focus({preventScroll:true});return;
      case 'all-months':break;
      case 'current':selected.anchor=today;break;
      case 'previous':case 'next':{
        const anchor=iso(addMonths(parseIso(range().from),(name==='next'?1:-1)*unitMonths[selected.unit]));
        if (anchor>today||!isIso(anchor)) return;
        selected.anchor=anchor;break;
      }
      default:return;
    }
    active='';show(true);
  };
  if (p.options.id) p.action('edit-expense',p.options.id);else show();
}
