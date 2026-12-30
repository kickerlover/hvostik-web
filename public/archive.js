import {esc,button,field,checked,select,option,dateLabel} from './panel.js';
import {listFiles,getFile,removeFile,fileSize,storageState,storeFile,checkSpace} from './file-store.js';
import {inspectFile,picture,drawCrop,imageCopy,readPdf} from './file-reader.js';
import {isFact,isIso,newestFirst} from './calendar.js';

const categories=['Снимок','Паспорт','Результат анализа','Заключение','Другое'];
const toImage=r=>r.type==='jpeg';
const describe=r=>r.category+' · '+dateLabel(r.date);
const typeName=r=>r.type==='pdf'?'PDF · страниц '+r.pages:r.type==='text'?'Текст':'Фото';
const neutral=()=>({zoom:1,x:50,y:50,rotate:0});
function adjusters(key,settings) {
  return `<details class="file-adjust"><summary>Масштаб и положение</summary>
   <div class="stack">${[['zoom','Увеличение',1,5,0.05],['x','Влево и вправо',0,100,1],['y','Вверх и вниз',0,100,1]].map(([k,label,min,max,step])=>
     `<label class="field">${label}<input type="range" min="${min}" max="${max}" step="${step}" value="${settings[k]}" data-crop="${key}" data-setting="${k}"></label>`).join('')}</div>
    <div class="inline-tools">${button('rotate','Повернуть',key,'link')}${button('reset','Сбросить',key,'link')}</div></details>`;
}
function attachmentFields(p,category,date,link) {
  const events=p.db().records.filter(r=>r.pet===p.pet && isFact(r)).sort(newestFirst);
  return `<div class="field-row">
    ${select('file-type','Тип документа',categories.map(v=>option(v,v,category)).join(''))}
    ${field('file-date','Дата',date,'date')}</div>
    ${select('file-link','Связь с визитом или записью',option('','Без связи',link)+events.map(r=>option(r.id,dateLabel(r.date)+' · '+r.title,link)).join(''))}`;
}
const fileWarning=`<p class="para small">Только на этом устройстве. Документы видны в этом браузере, в общей копии их нет. При потере телефона, выходе или отзыве доступа локальный архив станет недоступен. Сохраните нужные материалы отдельно.</p>`;
let thumbs=[];
export function resetThumbs() {for (const url of thumbs) URL.revokeObjectURL(url);thumbs=[];}
export async function fillPhotos(host,scope,pet) {
  const rows=await listFiles(scope,pet);
  if (!host.isConnected) return;
  const cells=new Map([...host.querySelectorAll('[data-photos]')].map(a=>[a.dataset.photos,a]));
  const jobs=[];
  // Оставляем место под все миниатюры одним проходом. Записи выше
  // открытого месяца не должны сдвигать его по мере чтения файлов.
  const anchor=[...host.querySelectorAll('.history-entry')].find(el=>el.getBoundingClientRect().bottom>=70);
  const top=anchor?.getBoundingClientRect().top;
  for (const r of rows) {
    const cell=cells.get(r.linked);
    if (!cell||!toImage(r)) continue;
    const slot=document.createElement('span');
    slot.className='photo-pending';slot.textContent='Загружаем снимок…';
    cell.appendChild(slot);jobs.push({r,slot});
  }
  if (anchor && top<innerHeight && jobs.length) window.scrollBy(0,anchor.getBoundingClientRect().top-top);
  for (const {r,slot} of jobs) {
    const blob=await getFile(scope,pet,r.id,true).catch(()=>null);
    if (!host.isConnected) return;
    if (!blob) {slot.textContent='Снимок недоступен';continue;}
    const url=URL.createObjectURL(blob);
    thumbs.push(url);
    slot.outerHTML=`<button type="button" class="file-thumb" data-act="archive" data-pet="${esc(pet)}" data-id="${esc(r.id)}">
      <img width="64" height="64" alt="${esc(describe(r))}" src="${url}"></button>`;
  }
}
function pageView(p,pages) {
  return `<div class="page-preview">${pages.map((page,i)=>`<figure><img src="${p.url(page.blob)}" alt="Страница ${i+1}" loading="lazy">
    <figcaption class="small">Страница ${i+1} из ${pages.length}</figcaption></figure>`).join('')}</div>`;
}
const explain=e=>e instanceof DOMException?'Не удалось открыть хранилище. Проверьте свободное место и доступ к данным сайта.':e?.message||'Проверьте доступ к файлу.';
export async function openArchive(p) {
  const {scope,pet}=p;
  const name=()=>p.db().pets.find(x=>x.id===pet)?.name;
  let rows=[],selected=[],editing=null,comparing=[],currentId,capacity;
  const release=()=>{
    editing?.result?.image?.close?.();
    for(const item of comparing) item.image.close?.();
    comparing=[];editing=null;p.revoke();
  };
  p.cleanup=release;
  const list=async()=>{
    release();
    const version=p.show('Документы','<p class="small">Проверяем хранилище…</p>');
    try {capacity=await storageState(scope);}
    catch {if (p.active(version)) p.error('Локальное хранилище недоступно. Проверьте разрешения браузера или освободите место.');return;}
    if (!p.active(version)) return;
    rows=capacity.rows.filter(r=>r.pet===pet);
    selected=selected.filter(id=>rows.some(r=>r.id===id&&toImage(r)));
    const markup=`<section class="stack">
      <strong>${esc(name())} · ${rows.length}</strong>
      <span class="small">Занято в журнале ${fileSize(capacity.used)} из 100 МБ. Доступно до ${fileSize(capacity.available)}.</span>
      ${fileWarning}
      <div class="row-btns">${button('add','Добавить документ','','btn-dark')}${button('text','Только текст')}</div>
      ${rows.filter(toImage).length>=2?`<div class="inline-tools"><span class="small">Выберите два снимка</span>${button('compare','Сравнить · '+selected.length,'','link',selected.length===2?'':'disabled')}</div>`:''}
      </section>
      <section class="stack" id="archive-list">${rows.map(r=>`<div class="file-line">
        ${toImage(r)&&rows.filter(toImage).length>=2?`<label class="check-line"><input type="checkbox" value="${esc(r.id)}" data-compare aria-label="Выбрать ${esc(describe(r))}" ${selected.includes(r.id)?'checked':''}></label>`:''}
        <button type="button" class="file-row" data-panel="open" data-v="${esc(r.id)}">
        <span class="file-icon" data-mini="${esc(r.id)}">${toImage(r)?'Фото':r.type==='pdf'?'PDF':'Текст'}</span>
        <span class="grow"><b>${esc(describe(r))}</b><span class="small">${typeName(r)} · ${fileSize(r.size)}</span></span></button></div>`).join('')
        ||'<p class="para small">Добавьте снимок паспорта или результат анализа. Перед сохранением можно проверить все страницы.</p>'}</section>`;
    const index=p.show('Документы',markup);
    const map=new Map([...p.host.querySelectorAll('[data-mini]')].map(x=>[x.dataset.mini,x]));
    for(const r of rows) {
      if (!r.miniSize) continue;
      const blob=await getFile(scope,pet,r.id,true);
      if (!p.active(index)) return;
      if (blob) map.get(r.id).innerHTML=`<img src="${p.url(blob)}" alt="" loading="lazy">`;
    }
  };
  const draft=(textOnly=false)=>{
    release();
    editing={id:p.uid(),category:'Снимок',date:p.today(),link:p.options.linked||'',crop:neutral(),textOnly};
    editor();
  };
  const update=()=>{
    if (!editing||!p.el('file-form')) return;
    Object.assign(editing,{date:p.val('file-date'),category:p.val('file-type'),link:p.val('file-link')});
    if (p.el('file-text')) editing.text=p.el('file-text').value;
  };
  const editor=()=>{
    p.revoke();
    const e=editing, pdf=e.result?.type==='pdf', image=e.result?.image, extras=e.result?.extras;
    p.show('Добавить документ',`<form id="file-form" class="stack" novalidate>
      <strong>${esc(name())} · Только на этом устройстве</strong>
      ${attachmentFields(p,e.category,e.date,e.link)}
      ${e.textOnly?'':`<div class="field"><label for="archive-file">JPEG, PNG или PDF до 10 МБ</label>
        <input type="file" id="archive-file" accept="image/jpeg,image/png,application/pdf">
        <span class="small">Не более 20 страниц. Свободно до ${fileSize(capacity.available)}.</span></div>`}
      ${e.file?`<p class="small">${fileSize(e.file.size)} · ${pdf?'PDF · страниц '+e.result.pages.length:'После обрезки сохранится только этот кадр без исходных метаданных.'}</p>`:''}
      ${image?`<canvas class="file-canvas" id="crop-new" role="img" aria-label="Видимая часть снимка"></canvas>${adjusters('new',e.crop)}`:''}
      ${pdf?`${pageView(p,e.result.pages)}<details><summary>Текстовый слой</summary>
        <p class="para pre">${esc(e.result.pages.map(x=>x.text).join('\n').slice(0,20000)||'Текст не найден')}</p></details>
        <p class="para">${extras?'В PDF есть вложения или действия. Сохраните только проверенный текст.':'Это оригинал. Скрытый текст может остаться в файле. В отчёт PDF не включается.'}</p>`:''}
      ${e.textOnly?`<label class="field">Только выбранный текст<textarea maxlength="20000" id="file-text" rows="8">${esc(e.text)}</textarea></label>`:button('text-only','Сохранить только текст','','link')}
      ${e.result||e.textOnly?`${checked('file-confirm','Проверил личные данные и согласен хранить на этом устройстве')}
      <button type="submit" class="btn-dark" ${extras?'disabled':''}>Сохранить на устройстве</button>`:''}
      ${button('list','Отменить')}</form>`);
    if (image) drawCrop(image,p.el('crop-new'),e.crop,860);
  };
  const inspect=async file=>{
    update();
    const draftId=editing;
    if (!file) return;
    const stamp=++p.version;
    p.say('Читаем файл на этом устройстве…');
    const alive=()=>p.active(stamp) && editing===draftId;
    p.el('file-form').querySelector('[type=submit]')?.setAttribute('disabled','');
    try {
      const result=await inspectFile(file,{alive,onPage:(n,max)=>p.say('Проверяем страницу '+n+' из '+max)});
      if (!alive()) {result.image?.close?.();return;}
      update();
      editing.result?.image?.close?.();
      Object.assign(editing,{result,file,crop:neutral(),textOnly:false,id:p.uid()});
      editor();
      if (file.size>capacity.available) p.error('Свободного места меньше, чем занимает файл. Уменьшите кадр или сохраните текст.');
    } catch (e) {
      if (!alive()) return;
      editing.result?.image?.close?.();delete editing.result;delete editing.file;
      editor();p.error(explain(e),'archive-file');
    }
  };
  const open=async id=>{
    release();currentId=id;
    const r=rows.find(x=>x.id===id);
    const version=p.show('Документ','<p class="small">Открываем на устройстве…</p>'+button('list','К списку'));
    try {
      const file=r&&await getFile(scope,pet,id);
      if (!p.active(version)) return;
      if (!file) return p.error('Документ недоступен. Выберите другой.');
      let content;
      if (r.type==='pdf') {
        const {pages}=await readPdf(new Uint8Array(await file.arrayBuffer()),{alive:()=>p.active(version)});
        if (!p.active(version)) return;
        content=pageView(p,pages);
      } else if (r.type==='text') content=`<p class="para pre">${esc(await file.text())}</p>`;
      else content=`<img class="file-full" alt="${esc(describe(r))}" src="${p.url(file)}">`;
      if (!p.active(version)) return;
      const link=p.db().records.find(t=>t.id===r.linked&&t.pet===pet&&isFact(t));
      const format={text:'txt',jpeg:'jpg',pdf:'pdf'}[r.type];
      const saved=p.url(file);
      p.show(r.category,`<div><b>${esc(name())} · ${dateLabel(r.date)}</b>
        <p class="small">${fileSize(r.size)} · Только на этом устройстве</p></div>
        ${content}
        ${link?button('linked','К записи · '+link.title,link.id,'link'):r.linked?'<span class="small">Связанная запись недоступна</span>':''}
        <a class="link" href="${saved}" download="document-${r.date}.${format}">Сохранить отдельным файлом</a>
        <div class="inline-tools">${button('list','К списку')}${button('drop','Удалить файл',id,'link')}</div>
        <div id="drop-ask" class="stack" hidden><p>Удалить файл и миниатюру с этого устройства? Связанная запись сохранится.</p>
          ${button('delete','Да, удалить файл',id,'btn-danger')}</div>`);
    } catch (e) {if (p.active(version)) p.error(explain(e));}
  };
  p.submit=async form=>{
    if (form.id!=='file-form'||!editing) return;
    update();
    const e=editing,active=()=>p.active() && e===editing;
    if (!isIso(e.date)) return p.error('Укажите дату документа.','file-date');
    if (e.link&&!p.db().records.some(r=>r.id===e.link&&r.pet===pet)) return p.error('Запись удалена. Выберите другую.','file-link');
    if (e.textOnly&&!e.text?.trim()) return p.error('Введите текст документа.','file-text');
    if (!p.el('file-confirm')?.checked) return p.error('Сначала проверьте содержимое.','file-confirm');
    if (e.result?.extras || (!e.textOnly&&!e.result)) return;
    p.say('Сохраняем на устройстве…');
    try {
      const type=e.textOnly?'text':e.result.image?'jpeg':'pdf';
      const blob=type==='text'?new Blob([e.text.trim()],{type:'text/plain;charset=utf-8'}):type==='pdf'?new Blob([e.file],{type:'application/pdf'}):await imageCopy(e.result.image,e.crop,3200);
      if (!active()) return;
      const thumb=type==='jpeg'?await imageCopy(e.result.image,e.crop,170):null;
      if (!active()) return;
      checkSpace(capacity.used,blob.size+(thumb?.size||0),capacity.available);
      const meta=await storeFile(scope,{id:e.id,pet,date:e.date,created:Date.now(),category:e.category,type,pages:e.result?.pages.length||1,linked:e.link},blob,thumb);
      if (!active()) return;
      const saved=await getFile(scope,pet,e.id);
      if (!active()) return;
      if (!saved || saved.size!==blob.size) return p.error('Не удалось проверить сохранение. Проверьте архив до повтора.');
      rows=rows.filter(r=>r.id!==e.id).concat(meta);
      p.refresh();
      await open(e.id);
      p.say('Сохранено только на этом устройстве');
    } catch (error) {if (active()) {p.say('');p.error(explain(error));}}
  };
  const displayCompare=()=>{
    p.show('Два снимка',`<p class="small">${esc(name())} · Даты можно уточнить здесь. Оригиналы останутся прежними.</p>
      <div class="compare-pair">${comparing.map((m,i)=>`<figure class="stack">
        ${field('photo-date-'+i,'Снимок '+(i+1),m.date,'date')}
        <canvas id="crop-${i}" class="file-canvas" role="img" aria-label="Снимок ${i+1}"></canvas>
        ${adjusters(String(i),m.crop)}
      </figure>`).join('')}</div>
      <div class="inline-tools">${button('swap','Поменять местами')}${button('reset-both','Исходный вид','','link')}</div>
      ${button('list','К списку')}`);
    for(const [i,m] of comparing.entries()) drawCrop(m.image,p.el('crop-'+i),m.crop,1200);
  };
  const compare=async()=>{
    if (selected.length!==2) return p.error('Сравнить можно два снимка.');
    release();
    const v=p.show('Два снимка','<p>Открываем снимки…</p>'+button('list','Выбрать другие'));
    for (const id of selected) {
      const r=rows.find(x=>x.id===id&&toImage(x));
      try {
        const file=r&&await getFile(scope,pet,r.id);
        if (!p.active(v)) return;
        if (!file) return p.error('Снимок недоступен. Выберите другой.');
        const image=await picture(file);
        if (!p.active(v)) {image.close?.();return;}
        comparing.push({id,date:r.date,image,crop:neutral()});
      } catch {if (p.active(v)) p.error('Не удалось открыть снимок. Выберите другой.');return;}
    }
    displayCompare();
  };
  const redraw=key=>{
    const item=key==='new'?editing:comparing[Number(key)];
    const image=item?.image||item?.result?.image;
    if (image) drawCrop(image,p.el('crop-'+key),item.crop,1200);
  };
  p.input=el=>{
    if (el.dataset.crop) {
      const key=el.dataset.crop;
      const item=key==='new'?editing:comparing[Number(key)];
      item.crop[el.dataset.setting]=Number(el.value);
      redraw(key);
    }
    if (el.id.startsWith('photo-date-')) comparing[Number(el.id.at(-1))].date=el.value;
  };
  p.change=async el=>{
    if (el.id==='archive-file') await inspect(el.files?.[0]);
    if (el.hasAttribute('data-compare')) {
      if (el.checked&&selected.length>=2) {el.checked=false;p.say('Два снимка уже выбраны. Снимите одну отметку.');return;}
      selected=el.checked?[...selected,el.value]:selected.filter(id=>id!==el.value);
      const button=p.find('[data-panel="compare"]');
      button.disabled=selected.length!==2;button.textContent='Сравнить · '+selected.length;
    }
  };
  p.action=async (action,v,el)=>{
    switch(action) {
      case 'add':draft();break;
      case 'text':draft(true);break;
      case 'text-only':
        update();
        editing.text=(editing.result?.pages.map(x=>x.text||'').join('\n')||'').slice(0,20000);
        editing.result?.image?.close?.();
        Object.assign(editing,{textOnly:true,result:null,file:null,id:p.uid()});
        editor();p.el('file-text').focus();break;
      case 'list':await list();break;
      case 'open':await open(v);break;
      case 'linked':p.goEntry(pet,v,'record');break;
      case 'drop':p.el('drop-ask').hidden=false;p.el('drop-ask').scrollIntoView({block:'nearest'});break;
      case 'delete':
        if (currentId===v && !p.el('drop-ask').hidden) {
          await removeFile(scope,pet,v);
          if (!p.active()) return;
          p.refresh();
          await list();
          p.say('Файл удалён. Записи остались в журнале.');
        }
        break;
      case 'compare':await compare();break;
      case 'swap':comparing.reverse();displayCompare();break;
      case 'reset-both':
        for(const m of comparing) {m.crop=neutral();m.date=rows.find(r=>r.id===m.id).date;}
        displayCompare();break;
      case 'reset':case 'rotate': {
        const item=v==='new'?editing:comparing[Number(v)];
        if (action==='rotate') item.crop.rotate=(item.crop.rotate+90)%360;
        else {
          item.crop=neutral();
          for(const input of el.closest('details').querySelectorAll('input')) input.value=item.crop[input.dataset.setting];
        }
        redraw(v);break;
      }
    }
  };
  p.onFileRemoved=async id=>{
    if(editing||!rows.some(r=>r.id===id)) return;
    if(!p.el('archive-list') && !selected.includes(id) && currentId!==id) return;
    await list();
    p.say('Файл удалён в другой вкладке. Можно выбрать другой.');
  };
  await list();
  if (p.active() && p.options.id) await open(p.options.id);
  if (p.active() && p.options.linked && capacity) draft();
}
