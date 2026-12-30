import {esc,field,option,select} from './panel.js';

export function face(p,okPhoto,color) {
  const x=p.ext?.cover;
  if (x?.mode==='letter'||!okPhoto(p.photo)) return `<span class="cover empty" style="--pet:${color.bg}" aria-hidden="true"><b>${esc(Array.from(p.name||'?')[0].toUpperCase())}</b></span>`;
  const frame=x?.mode==='frame'?`;background-position:${x.x}% ${x.y}%;transform-origin:${x.x}% ${x.y}%;transform:scale(${x.zoom/100})`:'';
  return `<span class="cover" style="background-image:url(${p.photo})${frame}" aria-hidden="true"></span>`;
}
const range=(key,label,value,low=0,hi=100)=>field(key,label,value,'range',
  `name="${key}" min="${low}" max="${hi}" step="1"`);
export function frameFields(p,draft) {
  const c=p.ext?.cover||{},d=draft||{},mode=d['cover-mode']||c.mode||'photo';
  const values=[['photo','По фотографии'],['frame','Свой кадр обложки'],['letter','Цвет и буква']];
  return `<details class="cover-settings" id="appearance"><summary>Обложка и предпросмотр</summary>
    <div class="stack">
      ${select('cover-mode','Обложка',values.map(([k,label])=>option(k,label,mode)).join('')).replace('id="cover-mode"','id="cover-mode" name="cover-mode"')}
      <p class="small">Без фото показана первая буква. Обложка и цвет видны семье. Перемещение кадра не изменит фотографию профиля.</p>
      <div id="cover-params" ${mode==='frame'?'':'hidden'}>
        ${range('cover-x','По горизонтали',d['cover-x']??c.x??50)}
        ${range('cover-y','По вертикали',d['cover-y']??c.y??30)}
        ${range('cover-zoom','Масштаб кадра',d['cover-zoom']??c.zoom??115,100,220)}
      </div>
      <div id="cover-pair" class="stack" aria-label="Предпросмотр карточки и шапки"></div>
      <button type="button" class="link" data-act="reset-cover">Вернуть исходный вид</button>
    </div></details>`;
}
export function frameValue(form) {
  const number=key=>Number(form.elements.namedItem(key).value);
  const mode=form.elements.namedItem('cover-mode').value;
  if(mode==='letter') return {mode};
  if(mode==='frame') return {mode,x:number('cover-x'),y:number('cover-y'),zoom:number('cover-zoom')};
  return null;
}
export function refreshFrame(form,photo,render) {
  const host=form?.querySelector('#cover-pair');
  if(!host||!form.querySelector('#appearance')?.open) return;
  const cover=frameValue(form);
  form.querySelector('#cover-params').hidden=cover?.mode!=='frame';
  const name=form.elements.name.value.trim()||'Питомец',color=Number(form.elements.color.value)||0;
  const hero=render({name,color,photo,ext:{cover}});
  host.innerHTML=`<div class="pcard demo-cover" aria-label="Пример карточки">${hero}<div class="pc-days"><b>3</b><span>дн.</span></div>
    <div class="pc-body"><span class="pc-name">${esc(name)}</span><span class="pc-next">Пример ближайшего дела</span></div></div>
    <div class="pv-hero demo-cover" aria-label="Пример шапки">${hero}
    <div class="pv-hero-text"><strong class="h1 big">${esc(name)}</strong><span class="pv-meta">Паспорт</span></div></div>`;
}
export function resetFrame(form,defaultColor,photo,render) {
  form.elements.namedItem('cover-mode').value='photo';
  form.elements.color.value=String(defaultColor);
  for(const [k,v] of [['x',50],['y',30],['zoom',115]]) form.elements.namedItem('cover-'+k).value=String(v);
  refreshFrame(form,photo,render);
}
