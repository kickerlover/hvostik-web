import {isIso,isFact,iso,addDays,parseIso} from './calendar.js';
import {parsePrice} from './finance-data.js';
import {reportRows,passportRows,findExisting} from './scan-data.js';
import {localKey,readLocal,writeLocal} from './drafts.js';
import {esc,field,checked,select,option,dateLabel,button} from './panel.js';

const note=s=>`<p class="small">${esc(s)}</p>`;
const source=s=>`<blockquote class="source-text">${esc(s)}</blockquote>`;
const submit=label=>`<button type="submit" class="btn-dark">${esc(label)}</button>`;
const area=(id,label,v)=>`<div class="field"><label for="${id}">${esc(label)}</label><textarea rows="4" id="${id}" maxlength="1500">${esc(v)}</textarea></div>`;
const yes=(p,id)=>!!p.el(id)?.checked;
const titled=(id,label,title)=>field(id,label,title,'text','maxlength="80"');
const day=(id,label,date)=>field(id,label,date,'date');
const positive=(v,max)=>/^\d+$/.test(v)&&Number(v)>0&&Number(v)<=max;
const label={visit:'Визит',course:'Курс',follow:'Повторный визит',vaccine:'Прививка'};
const fields={date:'Дата',title:'Название',concl:'Заключение',meds:'Назначения'};

async function fingerprint(p,row) {
  if(!globalThis.crypto?.subtle) return null;
  const bytes=new TextEncoder().encode(JSON.stringify([p.scope,p.pet,row.kind,row.source]));
  const hash=await crypto.subtle.digest('SHA-256',bytes);
  return localKey(p.scope,'line',p.pet,Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,'0')).join(''));
}
export async function openScanImport(p) {
  const {passport,parse,load,crop,read,init,rotate,manual}=p.options;
  const pets=p.db().pets, index=pets.findIndex(t=>t.id===p.pet);
  const petName=pets[index].name;
  const name=petName+(pets.some((t,i)=>i!==index&&t.name===petName)?' · № '+(index+1):'');
  let candidates=[],review=null,locked=false;
  const heading=passport?'Прививки из паспорта':'Разобрать заключение';
  const launch=()=>{
    p.doc=null;
    p.show(heading,`<strong>${esc(name)}</strong>
      ${note('Выделите только нужные строки без данных владельца. Снимок и отложенные строки существуют только в этой форме.')}
      ${field('import-photo','Выбрать снимок','','file','accept="image/jpeg,image/png"')}
      <details class="paste-import"><summary>Ввести текст вручную</summary>
      <form class="stack" id="import-text" novalidate>
        <div class="field"><label for="raw-lines">Строки документа</label><textarea rows="6" maxlength="16000" id="raw-lines"></textarea></div>
        ${submit('Разобрать текст')}</form></details>
      ${note('До явного подтверждения в семейном журнале ничего не изменится.')}`);
  };
  p.cleanup=()=>{p.doc=null;candidates=[];review=null;};
  const frame=()=>{
    p.show('Выделите строки',`<p class="small">Потяните рамку за углы. Стрелки перемещают её, Shift со стрелками меняет размер.</p>
      <div class="doc-crop" id="doc-crop"><canvas id="doc-view" role="img" aria-label="Страница для сверки"></canvas>
      <div class="doc-sel" id="doc-sel" tabindex="0" role="group" aria-label="Рамка распознавания"><i data-h="nw"></i><i data-h="ne"></i><i data-h="sw"></i><i data-h="se"></i></div></div>
      ${button('rotate','Повернуть')}${button('recognize','Распознать выделенное','','btn-dark')}${button('launch','Другой снимок')}`);
    init();
  };
  const existing=(x)=>p.db().records.filter(r=>r.pet===p.pet&&r.type===(x.kind==='follow'?'visit':x.kind)&&
    (x.kind==='follow'?r.ext?.planned&&!r.ext?.cancelled:isFact(r)));
  const selectRow=(x,i)=>{
    const rows=existing(x),found=rows.find(r=>r.id===x.match);
    const chosen=found?found.id:'';
    const current=`<section class="card pad stack candidate" data-candidate="${i}">
      ${checked('choose-'+i,(i+1)+'. '+label[x.kind],false)}
      ${x.source?source(x.source):''}
      ${found?note('Возможное совпадение · '+found.title+' · '+dateLabel(found.date)+'. Повторно не добавим.'):''}
      ${rows.length?select('match-'+i,'Как учесть строку',option('','Новая запись',chosen)+rows.map(r=>option(r.id,
        'Уже есть · '+r.title+' · '+dateLabel(r.date),chosen)).join('')):''}`;
    const when=day('scan-date-'+i,x.kind==='course'?'Начало курса':'Дата',x.date);
    const title=titled('scan-title-'+i,label[x.kind],x.title);
    const extra=x.kind==='visit'?`${review.touched.length?note('Есть ручной ввод. Проверьте отличия от бланка.'):''}
      ${Object.entries(fields).map(([k,l])=>`<div class="field-seen">${note(l+' в документе · '+(review.detected[k]||'нет данных'))}
        ${k==='date'?when:k==='title'?title:area('scan-'+k+'-'+i,l,x[k])}
        ${k==='meds'?checked('keep-meds-'+i,'Сохранить текст назначений в визите. Для курса выберите его отдельно.',review.touched.includes('meds')):''}</div>`).join('')}
        ${manual?.note?field('scan-note-'+i,'Ваша заметка',manual.note,'text','maxlength="300"'):''}
        ${manual?.clinic?field('scan-clinic-'+i,'Ваша клиника',manual.clinic,'text','maxlength="120"'):''}
        ${manual?.medicine?titled('scan-medicine-'+i,'Проверенное название',manual.medicine):''}
        ${manual?.cost?field('scan-cost-'+i,'Ваша сумма, ₽',manual.cost,'text','maxlength="12" inputmode="decimal"'):''}`:
      `${title}${when}
        ${x.kind==='course'?`${field('scan-days-'+i,'Сколько дней',x.days,'number','min="1" max="120"')}
          ${field('scan-count-'+i,'Раз в день',x.perDay,'number','min="1" max="6"')}
          ${note('Количество приёмов без заданных часов. Сверьте каждое поле с документом. Часы включаются отдельно.')}`:''}
        ${x.kind==='vaccine'?field('scan-note-'+i,'Дополнительные сведения',x.note,'text','maxlength="300"'):''}`;
    return current+extra+`<div class="small" role="status" id="import-result-${i}"></div></section>`;
  };
  async function parseText(raw) {
    const version=p.show(heading,note('Сверяем с журналом…'));
    const text=raw.slice(0,16000);
    if(passport) {
      review=passportRows(text,petName);
      candidates=review.rows.map(x=>({...x,kind:'vaccine'}));
    } else {
      review=reportRows(text,parse(text,petName),manual,petName);
      if (manual?.next) review.follow={date:manual.next,source:'Вы указали '+dateLabel(manual.next)+(review.follow?' · В документе '+review.follow.source:'')};
      candidates=review.lines.length?[
        {...review.visit,source:review.lines.join('\n'),kind:'visit'},
        ...review.appointments.map(x=>({...x,kind:'course'})),
        ...(review.follow?[{...review.follow,title:'Повторный визит',kind:'follow'}]:[])
      ]:[];
    }
    const truncated=candidates.length>60||text.length<raw.length;
    candidates=candidates.slice(0,60);
    await Promise.all(candidates.map(async x=>{
      x.key=await fingerprint(p,x);
      if(!p.active(version)) return;
      const previous=x.key&&readLocal(x.key);
      const rows=existing(x);
      x.match=rows.find(r=>r.id===previous)?.id||findExisting(rows,{...x,pet:p.pet,type:x.kind==='follow'?'visit':x.kind,ext:{planned:x.kind==='follow'}})?.id;
    }));
    if(!p.active(version)) return;
    p.show('Сверьте с документом',`<strong>${esc(name)} · ${candidates.length}</strong>
      ${note(passport?'Добавятся только выбранные факты без повторов. Прошлые и будущие сроки останутся прежними.':
        'Визит, каждый курс и повтор выбираются отдельно. Пустое поле нужно заполнить по документу. Не переносите данные владельца.')}
      ${truncated?note('Показана только первая часть. Остальные строки распознайте отдельно.'):''}
      ${review.excluded.length?`<details class="scan-text"><summary>Отложено для проверки · ${review.excluded.length}</summary>
        ${note('Эти строки не сохраняются.')}${review.excluded.map(note).join('')}</details>`:''}
      ${candidates.length?`<form id="import-rows" class="stack" novalidate>
        ${candidates.map(selectRow).join('')}
        ${checked('import-pet','Проверил питомца и выбранные факты · '+name)}
        ${passport?'':checked('import-schedule','Отдельно проверил расписание новых курсов и повторных визитов')}
        ${submit('Сохранить выбранное')}</form>`:note('Нужные строки не найдены. Проверьте выделенную область или введите текст вручную.')}
      ${button('launch','Другой документ')}`);
  }
  async function commit() {
    if (locked) return;
    const changes=[],done=[],rows=p.db().records;
    let visit=review?.visitId;
    if (visit && !existing({kind:'visit'}).some(row=>row.id===visit))
      return p.error('Связанный визит изменён или удалён. Откройте разбор заново.');
    if (!yes(p,'import-pet')) return p.error('Проверьте питомца и каждую выбранную строку.','import-pet');
    for(let i=0;i<candidates.length;i++) {
      if(!yes(p,'choose-'+i)||candidates[i].saved) continue;
      const x=candidates[i],kind=x.kind,chosen=p.val('match-'+i);
      if(chosen) {
        const match=existing(x).find(r=>r.id===chosen);
        if(!match) return p.error('Связанная запись изменилась. Сверьте строку ещё раз.','match-'+i);
        if(kind==='visit') visit=match.id;
        done.push({i,id:match.id,matched:true});continue;
      }
      const date=p.val('scan-date-'+i), title=p.val('scan-title-'+i),id=p.uid();
      if(!title||title.length>80) return p.error('Уточните название, до 80 символов.','scan-title-'+i);
      if(!isIso(date)||date<'1900-01-01'||(kind==='follow'?date<=p.today():kind!=='course'&&date>p.today()))
        return p.error(kind==='follow'?'Уточните будущую дату повторного визита.':'Укажите точную дату с четырёхзначным годом.','scan-date-'+i);
      const row={title,date,id,pet:p.pet,type:kind==='follow'?'visit':kind};
      if(kind==='visit') {
        row.concl=p.val('scan-concl-'+i);
        if(yes(p,'keep-meds-'+i)) row.meds=p.val('scan-meds-'+i);
        if (row.concl.length>1500 || (row.meds||'').length>1500)
          return p.error('Оставьте до 1 500 знаков в каждом поле.','scan-'+(row.concl.length>1500?'concl-':'meds-')+i);
        const clinic=p.val('scan-clinic-'+i),medicine=p.val('scan-medicine-'+i);
        if (clinic) row.ext={clinic};
        if (medicine) row.ext={...row.ext,medicine};
        if (p.val('scan-note-'+i)) row.note=p.val('scan-note-'+i);
        if (p.val('scan-cost-'+i)) {
          const cents=parsePrice(p.val('scan-cost-'+i).replace(/(?:₽|р\.?)$/i,'').trim());
          if (cents===null) return p.error('Проверьте сумму в рублях.','scan-cost-'+i);
          row.cost=cents/100;
          if (!cents) row.ext={...row.ext,knownCost:true};
        }
      }
      if(kind==='vaccine') {row.ext={seriesId:id};row.note=p.val('scan-note-'+i);}
      if(kind==='course') {
        if (date>iso(addDays(parseIso(p.today()),30))) return p.error('Начало курса можно указать на ближайшие 30 дней.','scan-date-'+i);
        const days=p.val('scan-days-'+i),count=p.val('scan-count-'+i);
        if(!positive(days,120)) return p.error('Сверьте длительность с документом. Нужен срок от 1 до 120 дней.','scan-days-'+i);
        if(!positive(count,6)) return p.error('Сверьте частоту с документом. Укажите от 1 до 6 раз.','scan-count-'+i);
        Object.assign(row,{days:Number(days),perDay:Number(count),marks:{},ext:{medicine:title,...(visit?{visitId:visit}:{})}});
      }
      if(kind==='follow') {row.nextDate=date;row.ext={planned:true,...(visit?{followOf:visit}:{})};}
      const match=findExisting([...rows,...changes.map(c=>c.row)],row);
      if (match) {
        const prior=match.id;
        done.push({i,id:prior,matched:true});
        if(kind==='visit') visit=prior;
        continue;
      }
      if (kind==='course'||kind==='follow') {
        if(!yes(p,'import-schedule')) return p.error('Отдельно подтвердите новые напоминания.','import-schedule');
      }
      if(kind==='visit') visit=id;
      changes.push({row});done.push({i,id,matched:false});
    }
    if (!done.length) return p.error('Отметьте хотя бы одну ещё не проверенную строку.');
    locked=true;
    try {
      if(changes.length&&!p.commit(changes)) return p.error('Сохранение не завершилось. Проверьте данные и свободное место. Выбор остался в форме.');
      review.visitId=visit;
      let kept=true;
      for(const {i,id,matched} of done) {
        const x=candidates[i];x.saved=true;
        if (x.kind==='visit' && !matched && p.options.onVisit?.(id,p.val('scan-clinic-'+i))===false) kept=false;
        if(x.key&&!writeLocal(x.key,id)) kept=false;
        const el=p.el('choose-'+i);el.checked=false;
        for(const node of el.closest('.candidate').querySelectorAll('input,textarea,select')) node.disabled=true;
        p.el('import-result-'+i).textContent=matched?'Уже есть в журнале. Повтор не создан.':'Сохранено';
      }
      p.el('import-pet').checked=false;
      if(p.el('import-schedule')) p.el('import-schedule').checked=false;
      p.el('panel-error').hidden=true;
      const result='Добавлено записей · '+changes.length+'. Уже есть · '+(done.length-changes.length)+'.';
      p.say(result+(kept?'':' Не удалось сохранить метку сверки. Проверьте совпадения при повторе.'));
      p.el('panel-status').scrollIntoView({block:'center'});
    } finally {locked=false;}
  }
  p.submit=f=>{
    if (f.id==='import-rows') return commit();
    if (!p.val('raw-lines')) return p.error('Вставьте строки документа.','raw-lines');
    return parseText(p.val('raw-lines'));
  };
  p.change=async el=>{
    if (el.id!=='import-photo') return;
    const file=el.files?.[0],version=p.version;
    if(!file) return;
    if(!['image/jpeg','image/png'].includes(file.type)||file.size>10000000) return p.error('Выберите JPEG или PNG до 10 МБ.','import-photo');
    try {
      const src=await load(file);
      if(!p.active(version)) return;
      p.doc={src,rect:{x:.04,y:.04,w:.92,h:.92}};
      frame();
    } catch {if(p.active(version)) p.error('Не удалось открыть снимок. Попробуйте другое фото.','import-photo');}
  };
  p.action=async name=>{
    if(name==='launch') return launch();
    if(name==='rotate') {rotate();init();return;}
    if(name==='recognize'&&p.doc) {
      const image=crop();
      p.doc=null;
      const version=p.show(heading,note('Распознаём на устройстве…')+button('launch','Отмена'));
      try {
        const ocr=await read();
        if(!p.active(version)) return;
        const {data}=await ocr.recognize(image);
        if(p.active(version)) await parseText(data.text||'');
      } catch {
        if (p.active(version)) {launch();p.error('Не удалось распознать. Можно ввести текст вручную.');}
      }
    }
  };
  if (p.options.text) await parseText(p.options.text);else launch();
}
