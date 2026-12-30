import {parseQuestion,readScope,query,monthStats,factTypes,queries} from './insight-data.js';
import {esc,field,button,select,option,dateLabel} from './panel.js';
import {isIso} from './calendar.js';
import {price,rub,costTypes} from './finance-data.js';
import {categories} from './care-schema.js';

const action=(text)=>`<button type="submit" class="btn-dark">${esc(text)}</button>`;
const link=(name,label,value)=>button(name,label,value,'link');
const note=s=>`<p class="small">${esc(s)}</p>`;
const dates=({from,to})=>dateLabel(from)+' — '+dateLabel(to);
const kg=n=>String(n).replace('.',',')+' кг';
const empty='В журнале нет такой записи';
const list=(dictionary,current)=>option('','Выберите',current)+Object.entries(dictionary).map(([v,l])=>option(v,l,current)).join('');
const picker=(p,id)=>select('insight-pet','Питомец',option('','Выберите питомца',id)+p.db().pets.map((r,i)=>
  option(r.id,r.name+' · '+(r.breed||({cat:'Кошка',dog:'Собака'}[r.kind]||'Питомец'))+' · № '+(i+1),id)).join(''));
const amountOptions={expense:'Все расходы',...Object.fromEntries(Object.keys(costTypes).filter(k=>k!=='expense').map(k=>[k,'Вид записи · '+factTypes[k]])),
  ...Object.fromEntries(categories.map(c=>['cat-'+c,'Категория · '+c]))};
const factName=r=>r.kg?kg(r.kg):r.title;
const sourceLink=(row,caption)=>link(row.type?'record':'weight',caption||dateLabel(row.date)+' · '+factName(row),row.id);
const details=(title,rows)=>rows.length?`<details class="insight-part"><summary>${esc(title)}</summary>
  <div class="stack">${rows.join('')}</div></details>`:'';
const watermark=p=>JSON.stringify([p.db().records.map(r=>[r.id,r.ts]),p.db().weights.map(w=>[w.id,w.ts]),
  p.db().pets.map(t=>[t.id,t.ts]),p.meta()?.cursor,p.today()]);
const warnings=(p,scope)=>{
  const m=p.meta();
  const messages=[];
  if(m?.more||m?.missing?.length||m?.upgrading||m?.restoring||m&&!navigator.onLine) {
    messages.push('Показана только загруженная часть журнала с '+dateLabel(scope.from)+'.'+
      (m.lastReceived?' Последний обмен '+new Date(m.lastReceived).toLocaleString('ru-RU')+'.':' Обмен ещё не завершён.'));
  }
  if(p.waiting()) messages.push('Есть изменения, которые ещё не получила семья.');
  if(scope.uncertain) messages.push('Есть похожие записи. До сверки учитывается только одна.');
  return messages.map(note).join('');
};
export function openInsights(p) {
  let phrase='',last=null,stamp='',stale=false;
  function show(title,body,report=false) {
    stamp=report?watermark(p):'';stale=false;
    p.show(title,`<div id="insight-stale" class="stack" hidden role="status">Данные изменились. Обновите сводку или ответ.${button('refresh','Обновить')}</div>${body}`);
  }
  p.onJournal=()=>{
    const visible=id=>p.db().pets.some(pet=>pet.id===id);
    if(last?.pet&&!visible(last.pet)) return p.close();
    for(const item of p.host.querySelectorAll('#insight-pet option')) {
      if(item.value&&!visible(item.value)) item.remove();
    }
    if(!stamp||stale||stamp===watermark(p)) return;
    stale=true;
    const message=p.el('insight-stale');
    if(message) {message.hidden=false;message.scrollIntoView({block:'nearest'});}
  };
  const lookup=()=>show('Спросить у журнала',`${note('Ищу по вашим записям на этом устройстве. Могу назвать дату, количество и сумму.')}
    <form class="stack" id="ask-form" novalidate>
      <div class="field"><label for="ask">Ваш вопрос</label><textarea rows="3" id="ask" maxlength="300" placeholder="Когда Рекс был у врача в последний раз?">${esc(phrase)}</textarea></div>
      ${action('Найти ответ')}</form>${button('filters','Выбрать вручную')}${link('summary','Сводка за месяц')}`);
  function clarify(data={},message='Уточните, что посчитать. Можно выбрать условия вручную.') {
    const {pet='',type='',what='',range,category=''}=data;
    let amount=category?'cat-'+category:what==='sum'?type:'expense';
    if (!Object.hasOwn(amountOptions,amount)) amount='';
    show('Уточнить вопрос',`${note(message)}${range===null?note('Не удалось однозначно определить период. Уточните даты.'):''}
      <form class="stack" id="query-filter" novalidate>${picker(p,pet)}
        ${select('query-action','Что показать',list(queries,what))}
        <div id="query-row" ${what==='sum'?'hidden':''}>${select('query-type','Вид записи',list(factTypes,type))}</div>
        <div id="amount-row" ${what==='sum'?'':'hidden'}>${select('query-amount','Какие расходы',list(amountOptions,amount))}</div>
        ${field('query-from','С какой даты, если нужно',range?.from||'','date')}
        ${field('query-to','По какое число',range===null?'':range?.to||p.today(),'date')}
        ${action('Показать')}</form>${link('lookup','Другой вопрос')}`);
  }
  function answer(task) {
    const scope=readScope(p.db(),task.pet,p.today());
    const result=query(scope,task.what,task.type,task.range,task.category);
    if(!result) return clarify(task,'Проверьте питомца, тип записи и период.');
    last=task;
    const {money,rows,range}=result;
    const text=!rows.length?empty:money?rub(money.cents):task.what==='count'?'Количество · '+rows.length:
      dateLabel(rows[0].date)+' · '+factName(rows[0]);
    const links=rows.map(r=>sourceLink(r,money?dateLabel(r.date)+' · '+r.title+' · '+price(r):''));
    const subject=money?amountOptions[task.category?'cat-'+task.category:task.type]:factTypes[task.type];
    show('По записям журнала',`${note([scope.pet.name,subject,dates(range)].join(' · '))}
      <p class="title" id="answer" role="status">${esc(text)}</p>
      ${money&&rows.length?note('По известным суммам · без цены '+money.missing+' · на сверке '+money.issues.length):''}
      ${warnings(p,scope)}
      ${links.length?`<div class="stack insight-links"><h4>По каким записям</h4>${links.join('')}</div>`:''}
      ${button('refine','Изменить условия')}${link('lookup','Другой вопрос')}${link('summary','Сводка за месяц')}`,true);
  }
  function chooseMonth(id=p.pet||'',month=p.today().slice(0,7)) {
    show('Сводка за месяц',`<form class="stack" id="summary-form" novalidate>
      ${picker(p,id)}${field('summary-month','Месяц',month,'month',`max="${p.today().slice(0,7)}"`)}
      ${action('Собрать сводку')}</form>${link('lookup','Задать вопрос')}`);
  }
  function report(id,month) {
    const scope=readScope(p.db(),id,p.today());
    const data=monthStats(scope,month);
    if(!data) return chooseMonth();
    last={pet:id,month};
    const {money,visits,weights,doses,taken,closed,range,check}=data;
    const weightText=weights.values.length>1?kg(weights.first.kg)+' → '+kg(weights.last.kg):weights.first?kg(weights.first.kg):'';
    const priced=money.rows.filter(r=>r.known);
    show('Сводка за месяц',`<strong>${esc(scope.pet.name)} · ${dates(range)}</strong>
      ${data.partial?note('Месяц ещё не закончился. Учтены факты по сегодня включительно.'):''}
      ${warnings(p,scope)}${data.empty?note('За этот месяц нет записей для сводки.'):''}
      <section id="month-facts" class="stack">
        ${details('Вес · '+weightText,weights.values.map(w=>sourceLink(w)))}
        ${details('Визиты · '+visits.length,visits.map(r=>sourceLink(r)))}
        ${details('Выполненные дела · '+closed.length,closed.map(r=>sourceLink(r)))}
        ${details('Приёмы курса · '+taken,doses.map(d=>sourceLink(d.row,dateLabel(d.date)+' · '+d.row.title+' · '+d.n)))}
        ${details('Отметки на сверке',check.map(r=>sourceLink(r)))}
        ${details('Расходы · '+rub(money.cents)+' · записей '+priced.length,priced.map(r=>sourceLink(r.row,dateLabel(r.date)+' · '+r.row.title+' · '+price(r.row))))}
        ${details('Без цены · '+money.missing,money.rows.filter(r=>!r.known).map(r=>sourceLink(r.row)))}
        ${details('Расходы на сверке',money.issues.map(r=>sourceLink(r.row)))}
      </section>${button('adjust-month','Другой месяц или питомец')}${link('lookup','Задать вопрос')}`,true);
  }
  p.submit=f=>{
    if (f.id==='ask-form') {
      phrase=p.val('ask');
      if(!phrase) return p.error('Напишите вопрос или выберите условия поиска.','ask');
      const task=parseQuestion(phrase,p.db().pets,p.today());
      if (task.blocked) return p.error('Здесь можно только искать факты в журнале. Изменения и медицинские советы недоступны.','ask');
      if(!task.pet||!task.what||!task.type||!task.range) return clarify(task,task.ambiguous?'Нашлось несколько питомцев с этой кличкой. Выберите карточку.':
          !task.pet?'Укажите питомца из доступных карточек.':undefined);
      return answer(task);
    }
    const pet=p.val('insight-pet');
    if (!p.db().pets.some(t=>t.id===pet)) return p.error('Выберите питомца.','insight-pet');
    if(f.id==='summary-form') {
      const month=p.val('summary-month');
      if(!isIso(month+'-01')||month>p.today().slice(0,7)) return p.error('Укажите текущий или прошедший месяц.','summary-month');
      return report(pet,month);
    }
    const what=p.val('query-action'),amount=p.val('query-amount');
    if (!what) return p.error('Что хотите узнать?','query-action');
    if (what==='sum'&&!Object.hasOwn(amountOptions,amount)) return p.error('Уточните, какие расходы учесть.','query-amount');
    const category=what==='sum'&&amount.startsWith('cat-')?amount.slice(4):'';
    const type=what==='sum'?(category?'expense':amount):p.val('query-type');
    if (!type) return p.error('Укажите вид записи.','query-type');
    const from=p.val('query-from'),to=p.val('query-to');
    if(!isIso(to)||to>p.today()||from&&(!isIso(from)||from>to)) return p.error('Проверьте границы периода.','query-to');
    return answer({pet,what,type,category,range:{from,to}});
  };
  p.change=el=>{
    if (el.id!=='query-action') return;
    p.el('query-row').hidden=el.value==='sum';
    p.el('amount-row').hidden=el.value!=='sum';
  };
  p.action=(name,id)=>{
    switch(name) {
      case 'refine':return clarify(last);
      case 'filters':return clarify({pet:p.pet||''});
      case 'lookup':return lookup();
      case 'adjust-month':return chooseMonth(last.pet,last.month);
      case 'summary':return chooseMonth(last?.pet||p.pet||'');
      case 'refresh':return last.month?report(last.pet,last.month):answer(last);
      case 'record':case 'weight':{
        const rows=name==='weight'?p.db().weights:p.db().records;
        if(!rows.some(r=>r.id===id&&r.pet===last.pet)) return p.error('Данные изменились. Обновите результат.');
        return p.goEntry(last.pet,id,name);
      }
    }
  };
  if(p.options.month) chooseMonth();else lookup();
}
