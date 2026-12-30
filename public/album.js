import {listFiles,getFile} from './file-store.js';
import {openArchive} from './archive.js';
import {localKey,readLocal,writeLocal} from './drafts.js';
import {esc,field,checked,select,option,dateLabel,button} from './panel.js';
import {readScope,monthStats} from './insight-data.js';
import {isIso} from './calendar.js';

const action=(name,label,value)=>button(name,label,value,'btn-dark');
const link=(name,label,value)=>button(name,label,value,'link');
const note=s=>`<p class="small">${esc(s)}</p>`;
const months=['Январь','Февраль','Март','Апрель','Май','Июнь','Июль','Август','Сентябрь','Октябрь','Ноябрь','Декабрь'];
const photo=r=>r.type==='jpeg'&&r.category==='Снимок';
const asMonth=r=>Number(r.date.slice(5,7));
const tag=r=>r.date.slice(0,4);
const mk=(id,caption='')=>({id,caption});

export async function openAlbum(p) {
  const name=p.db().pets.find(t=>t.id===p.pet)?.name;
  const key=localKey(p.scope,'album',p.pet);
  const saved=()=>readLocal(key,{})||{};
  let files=[],year=p.today().slice(0,4),selection=new Set(),pages=[],cover='',lost=0,base;
  const current=()=>files.filter(r=>tag(r)===year);
  const byId=id=>current().find(r=>r.id===id);
  const heading=()=>name+' · '+year;
  const scope=()=>readScope(p.db(),p.pet,p.today());
  async function load() {
    const version=p.version;
    const all=await listFiles(p.scope,p.pet);
    if(!p.active(version)) return false;
    files=all.filter(photo).sort((a,b)=>a.date.localeCompare(b.date)||a.created-b.created);
    return true;
  }
  async function pictures(version) {
    for(const node of p.host.querySelectorAll('[data-picture]')) {
      const row=byId(node.dataset.picture);
      if(!row||!p.active(version)) continue;
      const blob=await getFile(p.scope,p.pet,row.id,!node.hasAttribute('data-large'));
      if (!p.active(version)) return;
      if (!blob) {node.replaceWith('Снимок недоступен');continue;}
      node.src=p.url(blob);
    }
  }
  const image=(id,large=false)=>`<img data-picture="${esc(id)}" ${large?'data-large':''} alt="Снимок от ${dateLabel(byId(id)?.date)}" loading="lazy">`;
  const warning=()=>lost?note('Исключено недоступных фотографий · '+lost+'. Возможно, их удалили или изменили дату и раздел архива. Подписи этих страниц в журнал не переносились.'):'';
  const restore=()=>{
    base=saved()[year];lost=0;
    pages=[];cover='';
    if(!Array.isArray(base?.pages)) return;
    for(const item of base.pages) {
      if(!item||!byId(item.id)||pages.some(r=>r.id===item.id)) {lost++;continue;}
      pages.push(mk(item.id,String(item.caption||'').slice(0,140)));
    }
    if(pages.some(x=>x.id===base.cover)) cover=base.cover;
  };
  function textYear() {
    const stats=scope(),lines=[];
    for(const [i,label] of months.entries()) {
      const value=monthStats(stats,year+'-'+String(i+1).padStart(2,'0'));
      if(!value||value.empty) continue;
      const facts=[value.visits.length&&'визитов '+value.visits.length,value.weights.values.length&&'взвешиваний '+value.weights.values.length,
        value.closed.length&&'дел '+value.closed.length].filter(Boolean);
      if(facts.length) lines.push(`<li>${label} · ${esc(facts.join(', '))}</li>`);
    }
    p.show(heading(),`<h4>По записям года</h4>${lines.length?`<ul>${lines.join('')}</ul>`:note('Для этого года пока нет событий для альбома.')}
      ${button('index','Назад')}`);
  }
  async function index() {
    p.revoke();
    if(!await load()) return;
    restore();
    const available=new Set([year,p.today().slice(0,4),...files.map(tag),...scope().records.map(tag),...scope().weights.map(tag),
      ...Object.keys(saved()).filter(y=>isIso(y+'-01-01'))]);
    const options=[...available].sort().reverse().map(y=>option(y,y,year)).join('');
    const monthsAvailable=[...new Set(current().map(asMonth))];
    selection=new Set(monthsAvailable);
    const version=p.show('Фотоальбом года',`${select('album-pet','Питомец',p.db().pets.map((t,i)=>option(t.id,t.name+' · № '+(i+1),p.pet)).join(''))}
      ${select('album-year','Год',options)}
      ${note('Подборка видна только на этом устройстве. При очистке данных сайта или отключении от журнала она пропадёт.')}
      ${warning()}${pages.length?`${action('preview','Открыть альбом · '+pages.length)}${button('edit','Порядок и подписи')}`:''}
      ${current().length?`<form id="album-choose" class="stack">
        <fieldset class="stack"><legend>Месяцы</legend>${monthsAvailable.map(i=>checked('month-'+i,months[i-1],true,`data-month="${i}"`)).join('')}</fieldset>
        <p class="small">Только раздел «Снимок». Выберите фотографии и проверьте, что в кадре нет закрытых сведений.</p>
        <div class="album-grid">${current().map(r=>`<label class="album-pick" data-in-month="${asMonth(r)}">
          ${image(r.id)}<span><input type="checkbox" class="album-photo" value="${esc(r.id)}" ${pages.some(a=>a.id===r.id)?'checked':''}> ${dateLabel(r.date)}</span></label>`).join('')}</div>
        <button type="submit" class="btn-dark">К подписям</button>
      </form>`:note('В этом году нет фотографий в разделе «Снимок». Страницы документов сюда не добавляются.')}
      ${button('text','Текстовый итог')}${link('archive','Открыть архив')}`);
    await pictures(version);
  }
  function capture() {
    for(const x of pages) {
      const field=p.el('caption-'+x.id);
      if(field) x.caption=field.value.trim();
    }
  }
  async function edit(keep=false) {
    if(!pages.length) return index();
    p.revoke();
    const version=p.show(heading(),`${note('Меняются только подписи и порядок в альбоме.')}
      ${select('album-cover','Обложка',option('','Цвет и буква',cover)+pages.map((x,i)=>option(x.id,(i+1)+'. '+dateLabel(byId(x.id).date),cover)).join(''))}
      <div class="album-pages stack">${pages.map((x,i)=>`<section class="album-panel stack">
        ${image(x.id)}${field('caption-'+x.id,(i+1)+'. '+dateLabel(byId(x.id).date),x.caption,'text','maxlength="140"')}
        <div class="inline-tools">${i>0?link('earlier','Выше',x.id):''}${i<pages.length-1?link('later','Ниже',x.id):''}${link('omit','Убрать',x.id)}</div></section>`).join('')}</div>
      ${action('save-album','Сохранить на устройстве')}${button('index','К выбору фотографий')}`,keep);
    await pictures(version);
  }
  async function preview() {
    p.revoke();
    const version=p.show(heading(),`${warning()}
      <div class="album-cover" style="--pet:${p.options.color(p.pet)}">${cover?image(cover,true):`<b>${esc(Array.from(name||'?')[0])}</b>`}</div>
      ${pages.map(x=>`<figure class="album-page">${image(x.id,true)}
        <figcaption class="stack">${esc(x.caption)}<span class="small">${dateLabel(byId(x.id).date)}</span></figcaption></figure>`).join('')}
      ${button('edit','Изменить подписи и порядок')}${link('index','Другой год')}`);
    await pictures(version);
  }
  p.onFileRemoved=async id=>{
    if(!byId(id)) return;
    capture();
    files=files.filter(r=>r.id!==id);
    const removed=pages.some(x=>x.id===id);
    if(removed) lost++;
    pages=pages.filter(x=>x.id!==id);
    if(cover===id) cover='';
    if(p.el('album-cover') && pages.length) await edit(true);
    else if(p.find('.album-cover') && pages.length) await preview();
    else {
      const checkedIds=[...p.host.querySelectorAll('.album-photo:checked')].map(e=>e.value);
      const months=new Set(selection);
      await index();
      if(!p.active()) return;
      for(const row of p.host.querySelectorAll('.album-photo')) row.checked=checkedIds.includes(row.value);
      for(const box of p.host.querySelectorAll('[data-month]')) {
        box.checked=months.has(Number(box.dataset.month));p.change(box);
      }
    }
    p.say('Снимок удалён в другой вкладке.');
  };
  p.submit=()=>{
    const chosen=[...p.host.querySelectorAll('.album-photo:checked')].map(e=>e.value)
      .filter(id=>byId(id)&&selection.has(asMonth(byId(id))));
    if(!chosen.length) return p.error('Выберите фотографии из отмеченных месяцев.');
    const saved=pages.length>0;
    pages=[...pages.filter(x=>chosen.includes(x.id)),...chosen.filter(id=>!pages.some(x=>x.id===id)).map(id=>mk(id,dateLabel(byId(id).date)))];
    if(!chosen.includes(cover)) cover=saved?'':chosen[0];
    return edit();
  };
  p.change=el=>{
    if(el.id==='album-pet') return p.start(openAlbum,p.options,el.value);
    if(el.id==='album-year') {year=el.value;return index();}
    if(el.id==='album-cover') cover=el.value;
    if(el.dataset.month) {
      const m=Number(el.dataset.month);
      if(el.checked) selection.add(m);else selection.delete(m);
      for(const row of p.host.querySelectorAll('[data-in-month]')) row.hidden=!selection.has(Number(row.dataset.inMonth));
    }
  };
  p.action=async(name,id)=>{
    if(name==='index') return index();
    if(name==='preview') return preview();
    if(name==='edit') return edit();
    if(name==='text') return textYear();
    if(name==='archive') return p.start(openArchive,{});
    capture();
    if(name==='save-album') {
      if(!await load()) return;
      const all=saved();
      if(JSON.stringify(all[year])!==JSON.stringify(base)) return p.error('Альбом изменён в другой вкладке. Откройте свежую подборку.');
      if(pages.some(x=>!byId(x.id))) return p.error('Один из снимков недоступен. Вернитесь к выбору фотографий.');
      const item={cover,pages:structuredClone(pages)};
      if(!writeLocal(key,{...all,[year]:item})) return p.error('Не удалось сохранить. Освободите место и повторите.');
      base=item;lost=0;
      await preview();p.say('Альбом сохранён на устройстве');return;
    }
    const i=pages.findIndex(x=>x.id===id);
    if(i===-1) return;
    if(name==='omit') {pages.splice(i,1);if(cover===id) cover='';}
    else {
      const j=name==='earlier'?i-1:i+1;
      if(!pages[j]) return;
      [pages[i],pages[j]]=[pages[j],pages[i]];
    }
    await edit(true);
  };
  await index();
}
