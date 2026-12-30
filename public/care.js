import {button,esc,field,checked,select,option,dateLabel,observePanel} from './panel.js';
import {quantity,amountLabel,stockState,stocksFor,purchases,mealState,walksFor,careText,createRecord,updateCare,formatPlanTime} from './care-data.js';
import {isIso} from './calendar.js';
import {units} from './care-schema.js';
import {wall,moments} from './clock.js';
const action=(name,label,value='')=>button(name,label,value,'btn-dark');
const link=(name,label,value='')=>button(name,label,value,'link');
const back=()=>link('home','Все дела по уходу');
const hint=text=>`<p class="small para">${esc(text)}</p>`;
const listUnits=value=>units.map(u=>option(u,u,value)).join('');
const numeric=(id,label,v='')=>field(id,label,v,'text','inputmode="decimal" maxlength="12"');
const form=(id,body,label,footer='')=>`<form class="stack" id="${id}" novalidate>${body}
 <button type="submit" class="btn-dark">${esc(label)}</button></form>${footer}`;
const when=at=>[dateLabel(at.slice(0,10)),at.slice(11,16)].join(' · ');
const clock=()=>wall(Date.now(),Intl.DateTimeFormat().resolvedOptions().timeZone||'UTC');
const menu=()=>link('stock','Все запасы');
const ownPet=(db,pet)=>db.pets.find(x=>x.id===pet);

export function careShortcut(db,pet,day) {
  const x=pet.ext||{};
  const notes=[];
  if (x.feeding) {
    const {last,next,tomorrow,conflicts}=mealState(db,pet.id,day,clock().slice(11));
    if (conflicts.length) notes.push('Сверьте кормления · '+conflicts.length);
    else if (next) notes.push([tomorrow?'Завтра':'Сегодня',next.title,next.ext.care.time].filter(Boolean).join(' · '));
    else if (last) notes.push('Кормили '+dateLabel(last.date)+' в '+last.ext.care.time);
  }
  if (x.walks) {
    const {active}=walksFor(db,pet.id);
    if (active.length>1) notes.push('Сверьте начала прогулки');
    else if (active.length) notes.push('Прогулка с '+when(wall(active[0].ext.care.start,active[0].ext.care.tz)));
  }
  return notes.length?`<button type="button" class="btn-wide care-hint" data-act="care" data-pet="${pet.id}">${esc(notes.join(' · '))}</button>`:'';
}
export function shopping(db,pet) {
  const needs=purchases(db,pet);
  return needs.length?`<section class="card pad stack"><span class="title">Покупки</span>${needs.map(({stock,amount,review})=>`<button class="link row-link" type="button" data-act="care" data-v="stock" data-pet="${pet}" data-id="${stock.id}">
    ${review?'Сверить остаток':'Купить'} · ${esc(stock.title)} · ${amountLabel(amount,stock.ext.care.unit)}</button>`).join('')}</section>`:'';
}
export function openCare(p) {
  const {pet}=p;
  const profile=()=>ownPet(p.db(),pet);
  const title=()=>esc(profile()?.name);
  const find=id=>p.db().records.find(r=>r.id===id);
  const stocks=()=>stocksFor(p.db(),pet);
  const currentMeal=()=>mealState(p.db(),pet,p.today(),clock().slice(11,16));
  const walks=()=>walksFor(p.db(),pet);
  const save=(changes,after,message='Сохранено')=>{
    if (!p.active()||!p.commit(changes)) return p.error('Записи изменились или не сохранились. Проверьте последние изменения.');
    after();p.say(message+(p.waiting()?' · ждёт обмена':''));
  };
  const track=(refresh,types=[],fields=[])=>observePanel(p,()=>JSON.stringify([
    p.today(),profile().name,profile().ext?.feeding,profile().ext?.walks,
    p.db().records.filter(r=>types.includes(r.type)&&(r.pet===pet||r.ext.care.shared||r.ext.care.stockId))
      .map(r=>[r.id,r.ts,r.ext.care])
  ]),refresh,fields);
  let context={};
  const home=()=>{
    const x=profile().ext||{};
    p.show('Ежедневные дела',`<p class="title">${title()}</p>${hint('Включите нужные разделы только для этого питомца. Изменения увидит семья.')}
      <section class="card pad stack">
        ${checked('opt-feeding','Кормление',x.feeding)}${x.feeding?action('meals','Кормления и план'):''}
        ${checked('opt-walks','Прогулки',x.walks)}${x.walks?action('walks','Журнал прогулок'):''}
      </section>
      ${button('stock','Запасы и покупки')}${button('templates','Варианты ухода')}${button('trips','Поездки')}
      ${button('expense','Расходы')}${button('clinics','Мои клиники на устройстве')}`);
    track(home);
  };
  const stockList=()=>{
    const rows=stocks();
    p.show('Запасы',`<b>${title()} и общие товары</b>
      ${action('new-stock','Добавить запас')}
      ${rows.map(r=>{
        const {review,low,amount}=stockState(p.db(),r);
        const x=r.ext.care;
        return `<section class="card pad stack"><strong>${esc(r.title)} · ${amountLabel(amount,x.unit)}</strong>
          ${hint([x.shared?'Вся семья':'Один питомец','Порог '+amountLabel(x.threshold,x.unit),x.expires?'Годен до '+dateLabel(x.expires):''].filter(Boolean).join(' · '))}
          ${link('item',review?'Сверить остаток':low?'Купить · пополнить':'Посмотреть движения',r.id)}</section>`;
      }).join('') || hint('Пока нет запасов. Корм, лекарства и расходники удобно учитывать в тех единицах, в которых вы их покупаете.')}
      ${back()}`);
    track(stockList,['stock','stockOp','meal']);
  };
  const newStock=()=>{
    p.show('Новый запас',form('stock-form',`${field('s-title','Название','','text','maxlength="80"')}
      ${select('s-scope','Для кого',option('one',profile().name,'one')+option('all','Всей семье','one'))}
      ${select('s-unit','Единица',listUnits('шт.'))}
      ${numeric('s-start','Сейчас в наличии')}${numeric('s-threshold','Пора купить при остатке')}
      ${field('s-expires','Годен до, если известно','','date')}`,'Создать запас',menu()));
  };
  const item=id=>{
    const row=stocks().find(r=>r.id===id);
    if (!row) return stockList();
    const x=row.ext.care,{amount,review,entries,low}=stockState(p.db(),row);
    context={row};
    p.show('Движение запаса',`<h4 class="title">${esc(row.title)} · ${amountLabel(amount,x.unit)}</h4>
      ${hint((x.shared?'Общий запас':'Для '+profile().name)+' · Порог '+amountLabel(x.threshold,x.unit))}
      ${review?'<p role="alert" class="err">Расходы не сходятся с остатком. Сверьте движения и укажите фактическое количество.</p>':low?'<b>Купить · достигнут порог</b>':''}
      ${form('stock-op',`${select('s-method','Движение',option('add','Пополнить')+option('use','Потратить')+option('set','Уточнить остаток'))}
        ${numeric('s-number','Количество, '+x.unit)}${select('s-op-unit','Единица товара',listUnits(x.unit))}
        ${field('s-note','Комментарий, если нужен','','text','maxlength="300"')}
        ${hint('Списывайте только известное количество. Отметка приёма лекарства сама по себе запас не меняет.')}`,'Записать движение')}
      <details class="file-adjust" open><summary>История · ${entries.length}</summary><div class="stack">
        ${entries.map(({op,change,cancelled})=>`<div class="change-line">
         <strong>${cancelled?'Отменено · ':''}${op.type==='meal'?'Кормление':({add:'Пополнение',use:'Расход',set:'Уточнение'})[op.ext.care.method]} · ${change>0?'+':''}${amountLabel(change,x.unit)}</strong>
         ${hint([dateLabel(op.date),op.by,op.note].filter(Boolean).join(' · '))}
         ${!cancelled && op.type==='stockOp'?link('void-stock','Отменить движение',op.id):''}</div>`).join('')}
        ${hint('При создании · '+amountLabel(x.initial,x.unit))}
      </div></details>${menu()}`);
    track(()=>item(id),['stock','stockOp','meal'],['s-number','s-note','s-method','s-op-unit']);
  };
  const meals=()=>{
    if(!profile().ext?.feeding) return home();
    const {open,plans,last,next,tomorrow,meals:rows,conflicts}=currentMeal();
    p.show('Кормление',`<strong>${title()}</strong>
      ${hint(last?'Последний раз · '+dateLabel(last.date)+' в '+last.ext.care.time+' · '+last.title:'Пока нет отметок')}
      ${next?hint('Ближайшее · '+(tomorrow?'завтра':'сегодня')+' · '+next.title+' · '+formatPlanTime(next)):''}
      ${conflicts.map(group=>`<div class="card pad stack"><b>Сверьте кормления · ${esc(group[0].title)}</b>
        ${group.map(row=>hint(dateLabel(row.date)+' · '+careText(row))).join('')}
        ${link('join-meals','Это одно кормление',group[0].id)}
        ${link('split-meals','Разные кормления',group[0].id)}</div>`).join('')}
      ${open.map(r=>`<div class="line"><span class="grow">${esc(r.title)} · ${formatPlanTime(r)}</span>
        ${action('feed','Уже покормили',r.id)}</div>`).join('')}
      ${action('feed','Разовое кормление')}
      <details class="file-adjust"><summary>Ежедневные приёмы пищи · ${plans.length}</summary>
        ${plans.map(r=>`<div class="line"><span class="grow">${esc(r.title)} · ${formatPlanTime(r)}</span>${link('end-plan','Убрать из плана',r.id)}</div>`).join('')}
        ${hint('Отключение плана не меняет сделанные отметки.')}</details>
      ${button('meal-plan','Добавить в ежедневный план')}
      ${rows.length?'<h4>Недавние кормления</h4>':''}
      ${rows.slice(0,20).map(r=>`<div class="change-line"><b>${esc(r.title)} · ${dateLabel(r.date)}</b>
        ${hint(careText(r))}${link('undo-meal','Отменить кормление',r.id)}</div>`).join('')}
      ${back()}`);
    track(meals,['meal','mealPlan']);
  };
  const mealForm=(id,planning=false)=>{
    if (!profile().ext?.feeding) return home();
    const plan=id?currentMeal().open.find(r=>r.id===id):null;
    if (id&&!plan) return meals();
    context={plan,planning};
    const amount=plan?.ext.care.amount, unit=plan?.ext.care.unit||'';
    p.show(planning?'Ежедневный план':id?'Уже покормили':'Разовое кормление',form('meal-form',`<b>${title()}</b>
      ${plan?`<span class="title">${esc(plan.title)}</span>`:field('meal-title','Название',planning?'':'Кормление','text','maxlength="80"')}
      ${planning||id?'':field('meal-date','Дата',p.today(),'date')}
      ${field('meal-time',planning?'Время, если нужно':'Время кормления',planning?'':clock().slice(11),'time')}
      ${numeric('meal-qty','Количество, если известно',amount?String(amount/1000).replace('.',','):'')}
      ${select('meal-unit','Единица',option('','Не указана',unit)+listUnits(unit))}
      ${field('meal-note','Заметка',plan?.note||'','text','maxlength="300"')}
      ${planning?hint('Эти значения появятся в форме кормления. План не меняет остаток запаса.'):`${select('meal-use','Списать из запаса',option('','Не списывать','')+
         stocks().map(r=>option(r.id,r.title+' · '+r.ext.care.unit)).join(''))}
       ${hint('Списание происходит только при выборе запаса. Отменить его можно вместе с кормлением.')}`}`,planning?'Сохранить план':'Подтвердить кормление',link('meals','Все кормления')));
  };
  const groupAction=(group,join,preference)=>{
    if (!group || group.length<2) return meals();
    const ordered=group.slice().sort((a,b)=>a.id.localeCompare(b.id,'en'));
    const [main,...others]=ordered;
    const signature=r=>JSON.stringify([r.note,r.ext.care.amount,r.ext.care.unit,r.ext.care.stockId]);
    if (join && !preference && ordered.some(r=>signature(r)!==signature(main))) {
      context={group:ordered.map(r=>[r.id,r.ts])};
      p.show('Какую отметку оставить?',hint('Количество, заметка или списание отличаются. Сохраним данные одной отметки и подписи всех участников.')+
        ordered.map(r=>{
          const stock=r.ext.care.stockId;
          const name=stock?'Списание · '+(find(stock)?.title||'Запас недоступен'):'Без списания';
          return button('keep-meal',careText(r)+' · '+name,r.id);
        }).join('')+link('meals','Вернуться к сверке'));
      return;
    }
    if (preference && JSON.stringify(context.group)!==JSON.stringify(ordered.map(r=>[r.id,r.ts]))) {
      meals();return p.error('Отметки изменились. Сверьте их ещё раз.');
    }
    // Основная строка выбирается одинаково на обоих устройствах.
    const chosen=ordered.find(r=>r.id===preference)||main;
    const authors=ordered.flatMap(row=>row.ext.care.authors||[row.by||'Участник']);
    const changes=join?[{base:main,row:{...main,note:chosen.note,ext:{...main.ext,care:{...chosen.ext.care,authors}}}}]:[];
    for (const other of others) {
      if (join) changes.push(updateCare(other,{duplicateOf:main.id}));
      else {
        const change=updateCare(other,{});
        delete change.row.ext.care.plan;
        changes.push(change);
      }
    }
    save(changes,meals,join?'Оставили одно кормление и его списание':'Дополнительные кормления записаны отдельно');
  };
  const walkList=()=>{
    if (!profile().ext?.walks) return home();
    const {active,closed}=walks();
    p.show('Прогулки',`<b>${title()}</b>
      ${active.length>1?'<p role="alert" class="err">В семье несколько открытых прогулок. Сверьте начало и оставьте одну.</p>':''}
      ${active.map(r=>`<div class="card pad stack">${hint(careText(r))}
       ${active.length>1?button('keep-walk','Оставить этот старт',r.id):action('finish','Завершить',r.id)}</div>`).join('')}
      ${active.length?'':action('start','Начать прогулку')}
      ${button('past','Добавить прошедшую прогулку')}
      ${hint('Маршрут и геопозиция не записываются. Начало доступно семье после обмена.')}
      ${closed.slice(0,20).map(row=>`<div class="change-line">${hint(careText(row))}${link('cancel-walk','Отменить запись',row.id)}</div>`).join('')}
      ${back()}`);
    track(walkList,['walk']);
  };
  const walkForm=row=>{
    if (!profile().ext?.walks) return home();
    const tz=row?.ext.care.tz||Intl.DateTimeFormat().resolvedOptions().timeZone||'UTC';
    context={row,tz};
    p.show(row?'Завершить прогулку':'Прошедшая прогулка',form('walk-form',`<b>${title()}</b>
      ${row?hint('Начало · '+when(wall(row.ext.care.start,tz))+' · '+(row.by||'Участник семьи')):
        field('walk-start','Начало',wall(Date.now(),tz),'datetime-local')}
      ${field('walk-end','Окончание',wall(Date.now(),tz),'datetime-local')}
      ${hint('Часовой пояс · '+tz)}
      ${field('walk-note','Заметка','','text','maxlength="300"')}`,row?'Подтвердить окончание':'Записать прогулку',link('walks','К прогулкам')));
  };
  const parseTime=(id,tz)=>{
    const value=p.val(id);
    const instants=moments(value.slice(0,10),value.slice(11),tz);
    if (instants.length===2) {
      const field=p.el(id);
      const alt=p.el(id+'-choice');
      if (!alt||!alt.value||alt.dataset.when!==value) {
        alt?.parentElement.remove();
        field.closest('.field').insertAdjacentHTML('afterend',select(id+'-choice','Дважды встречается в этот день',option('','Выберите время','')+
          instants.map((v,i)=>option(i?'1':'0',(i?'Второе':'Первое')+' · '+new Date(v).toISOString().slice(11,16)+' UTC')).join('')));
        p.el(id+'-choice').dataset.when=value;
        p.error('Выберите один из двух вариантов.',id+'-choice');return null;
      }
      return instants[Number(alt.value)];
    }
    if (!instants.length) {p.error('Проверьте дату и время. В этот момент возможен перевод часов.',id);return null;}
    return instants[0];
  };
  p.submit=f=>{
    const v=p.val;
    if (f.id==='stock-form') {
      const initial=quantity(v('s-start'),true),threshold=quantity(v('s-threshold'),true);
      if(!v('s-title')) return p.error('Назовите запас.','s-title');
      if(initial===null) return p.error('Укажите остаток числом, до трёх знаков после запятой.','s-start');
      if(threshold===null) return p.error('Укажите неотрицательный порог.','s-threshold');
      const expires=v('s-expires');
      if (expires&&!isIso(expires)) return p.error('Проверьте срок годности.','s-expires');
      const row=createRecord(p,'stock',v('s-title'),{initial,threshold,unit:v('s-unit'),shared:v('s-scope')==='all',...(expires?{expires}:{})});
      save([{row}],()=>item(row.id));
    }
    if (f.id==='stock-op') {
      const row=stocks().find(r=>r.id===context.row?.id),method=v('s-method'),amount=quantity(v('s-number'),method==='set');
      if (!row) return p.error('Запас уже недоступен. Вернитесь к списку.');
      if (amount===null) return p.error('Укажите количество в единицах товара.','s-number');
      if (v('s-op-unit')!==row.ext.care.unit) return p.error('Единицы не совпали. Выберите '+row.ext.care.unit+'.','s-op-unit');
      const op=createRecord(p,'stockOp',row.title,{stockId:row.id,unit:row.ext.care.unit,amount,method},{pet:row.pet,note:v('s-note')});
      save([{row:op}],()=>item(row.id));
    }
    if (f.id==='meal-form') {
      if (!profile().ext?.feeding) return home();
      const {plan,planning}=context;
      const title=plan?.title || v('meal-title'),time=v('meal-time');
      if (!title) return p.error('Назовите приём пищи.','meal-title');
      const stockId=v('meal-use'),unit=v('meal-unit'),amount=quantity(v('meal-qty'));
      if ((stockId||unit||v('meal-qty'))&&!amount) return p.error('Укажите положительное количество.','meal-qty');
      if (amount&&!unit) return p.error('Укажите единицу.','meal-unit');
      if (planning) return save([{row:createRecord(p,'mealPlan',title,
        {...(time?{time}:{}),...(amount?{amount,unit}:{})},{note:v('meal-note')})}],meals);
      const date=plan?p.today():v('meal-date');
      if (!isIso(date)||date>p.today()) return p.error('Укажите прошедшую дату или сегодня.','meal-date');
      if (!time||date+'T'+time>clock()) return p.error('Укажите фактическое время кормления.','meal-time');
      if (plan&&!currentMeal().open.some(r=>r.id===plan.id)) return p.error('Кормление уже отметили или отменили. Сверьте список.');
      if (stockId && stocks().find(s=>s.id===stockId)?.ext.care.unit!==unit) return p.error('Выберите единицу этого запаса.','meal-unit');
      const meal={time,...(plan?{plan:plan.id}:{}),...(amount?{amount,unit}:{}),...(stockId?{stockId}:{})};
      save([{row:createRecord(p,'meal',title,meal,{date,note:v('meal-note')})}],meals);
    }
    if (f.id==='walk-form') {
      const {row,tz}=context;
      const start=row?.ext.care.start||parseTime('walk-start',tz);
      if (!start) return;
      const end=parseTime('walk-end',tz);
      if (!end) return;
      if (end<start||end>Date.now()) return p.error('Окончание должно быть после начала и не позже текущего времени.','walk-end');
      if (!profile().ext?.walks) return home();
      const note=v('walk-note'),info={start,end,tz,endedBy:p.person()};
      if (row&&!walks().active.some(r=>r.id===row.id)) return p.error('Прогулка уже завершена. Проверьте историю семьи.');
      save([row?updateCare(row,info,{note}):{row:createRecord(p,'walk','Прогулка',info,{date:wall(start,tz).slice(0,10),note})}],walkList);
    }
  };
  p.change=el=>{
    if (!['opt-feeding','opt-walks'].includes(el.id)) return;
    const base=profile(),val=el.checked,key=el.id.slice(4);
    if (!val && key==='walks' && walks().active.length) {el.checked=true;return p.error('Сначала завершите открытую прогулку.');}
    const row={...base,ext:{...base.ext,[key]:val}};
    save([{kind:'pet',base,row}],home);
  };
  p.action=(name,id)=>{
    const row=id?find(id):null;
    switch(name) {
      case 'home':home();break;
      case 'stock':stockList();break;
      case 'new-stock':newStock();break;
      case 'item':item(id);break;
      case 'void-stock':
        if (row?.type==='stockOp'&&!row.ext.care.voided) save([updateCare(row,{voided:true})],()=>item(row.ext.care.stockId));break;
      case 'meals':meals();break;
      case 'meal-plan':mealForm(null,true);break;
      case 'feed':mealForm(id);break;
      case 'end-plan':
        if (row?.type==='mealPlan'&&row.pet===pet) save([updateCare(row,{archived:true})],meals);
        break;
      case 'join-meals':case 'split-meals':case 'keep-meal':
        groupAction(currentMeal().conflicts.find(g=>g.some(r=>r.id===id)),name!=='split-meals',name==='keep-meal'?id:null);
        break;
      case 'undo-meal':
        if (row?.pet!==pet||row.type!=='meal'||row.ext.care.voided) return meals();
        p.show('Отменить кормление?',`${hint(row.title+' · '+careText(row))}
          ${row.ext.care.stockId?`${button('refund','Отменить и вернуть в запас',id,'btn-dark')}${button('keep-spent','Отменить без возврата',id)}`:button('refund','Отменить отметку',id,'btn-dark')}
          ${link('meals','Оставить как есть')}`);break;
      case 'refund':case 'keep-spent':
        if (row?.type==='meal'&&row.pet===pet&&!row.ext.care.voided) save([updateCare(row,{voided:true,kept:name==='keep-spent'})],meals);
        break;
      case 'walks':walkList();break;
      case 'start': {
        if(walks().active.length||!profile().ext?.walks) return walkList();
        const tz=Intl.DateTimeFormat().resolvedOptions().timeZone||'UTC';
        save([{row:createRecord(p,'walk','Прогулка',{start:Math.floor(Date.now()/60000)*60000,tz})}],walkList,'Начали прогулку');break;
      }
      case 'past':walkForm(null);break;
      case 'finish':
        if(row?.pet===pet&&walks().active.length===1&&walks().active[0].id===id) walkForm(row);else walkList();break;
      case 'keep-walk': {
        const active=walks().active;
        if(!active.some(r=>r.id===id)) return walkList();
        save(active.filter(r=>r.id!==id).map(r=>updateCare(r,{voided:true})),walkList);break;
      }
      case 'cancel-walk':p.show('Отменить прогулку?',hint(row?careText(row):'Запись недоступна')+button('void-walk','Отменить запись',id,'btn-danger')+link('walks','Оставить'));break;
      case 'void-walk':
        if(row?.type==='walk'&&row.pet===pet) save([updateCare(row,{voided:true})],walkList);
        break;
      case 'templates':case 'trips':case 'expense':case 'clinics':p.options.open?.(name,pet);break;
    }
  };
  if (p.options.area==='stock') p.options.id?item(p.options.id):stockList();
  else if (p.options.area==='meals') meals();
  else if (p.options.area==='walks') walkList();
  else home();
}
