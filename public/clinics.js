// Сведения организации и связь с визитом живут в локальной области журнала.
import {readLocal,writeLocal,localKey} from './drafts.js';
import {fold} from './history.js';
import {field,select,option,button,esc} from './panel.js';

const key=scope=>localKey(scope,'clinics');
const validId=id=>typeof id==='string'&&/^[a-zA-Z0-9-]{1,64}$/.test(id);
const read=scope=>{
  const data=readLocal(key(scope),[]);
  if (!Array.isArray(data)) return [];
  return data.filter(r=>r&&validId(r.id)&&['name','address','hours','phone','notes'].every(k=>typeof r[k]==='string')&&Number.isFinite(r.updated));
};
const linkKey=(scope,id)=>localKey(scope,'visit-clinic',id);
export function linkedClinic(scope,id) {
  const ref=readLocal(linkKey(scope,id));
  return validId(ref)?read(scope).find(r=>r.id===ref):null;
}
export function attachClinic(scope,visit,id) {
  if (!id && readLocal(linkKey(scope,visit))===null) return true;
  return writeLocal(linkKey(scope,visit),id||null);
}
const label=r=>[r.name,r.address,r.archived?'В архиве':''].filter(Boolean).join(' · ');
const hint=text=>`<p class="small">${esc(text)}</p>`;
export function clinicField(scope,id,name) {
  const rows=read(scope).filter(r=>!r.archived||r.id===id);
  return `${rows.length?select('f-branch','Филиал на этом устройстве',
    option('','Без привязки',id)+rows.map(r=>option(r.id,label(r),id)).join('')):''}
    ${field('f-clinic','Клиника, если известна',name,'text','maxlength="120"')}
    ${hint('Семья увидит только название, которое вы здесь укажете. Адрес и телефон остаются в вашем справочнике.')}`;
}
export function selectClinic(scope,id) {
  return read(scope).find(r=>r.id===id);
}
export function clinicLink(scope,r) {
  if (r.type!=='visit') return '';
  const c=linkedClinic(scope,r.id);
  return c?`<button type="button" class="link" data-act="care" data-pet="${esc(r.pet)}" data-v="clinics" data-id="${esc(c.id)}">Контакты клиники${c.archived?' · архив':''}</button>`:'';
}
const number=v=>v.replace(/[ ()\-]/g,'');
const phone=v=>/^\+?\d{3,18}$/.test(number(v));
export function openClinics(p) {
  let base=null;
  const list=()=>{
    base=null;
    const rows=read(p.scope).sort((a,b)=>a.name.localeCompare(b.name,'ru'));
    const items=archived=>rows.filter(r=>!!r.archived===archived).map(r=>button('branch',label(r),r.id)).join('');
    p.show('Мои клиники',`${hint('Только на этом устройстве. Добавляйте общедоступные контакты организации, без личных номеров и имён сотрудников.')}
      ${button('create-branch','Добавить клинику','','btn-dark')}${items(false)}
      ${rows.some(r=>r.archived)?`<details><summary>Архив</summary><div class="stack">${items(true)}</div></details>`:''}`);
  };
  const display=id=>{
    const c=selectClinic(p.scope,id);
    if (!c) return list();
    base=structuredClone(c);
    p.show(c.name,`${c.archived?hint('Клиника в архиве'):''}
      <strong>${esc(c.address)}</strong>
      ${c.hours?hint('Часы работы · '+c.hours):''}
      ${c.phone?`<p class="title">${esc(c.phone)}</p>${phone(c.phone)?`<a class="btn-dark" href="tel:${number(c.phone)}">Позвонить в клинику</a>`:''}`:''}
      ${c.notes?`<p class="para">${esc(c.notes)}</p>`:''}${hint('Обновлено вручную · '+new Date(c.updated).toLocaleDateString('ru-RU'))}
      ${button('edit-branch','Изменить')}${button('hide-branch',c.archived?'Вернуть из архива':'В архив')}
      ${button('all-branches','Все клиники','','link')}`);
  };
  const editor=c=>{
    base=c;
    p.show(c?'Изменить клинику':'Новая клиника',`<form class="stack" novalidate>
      ${field('clinic-name','Название',c?.name,'text','maxlength="120"')}
      ${field('clinic-address','Адрес филиала',c?.address,'text','maxlength="240"')}
      ${field('clinic-phone','Публичный телефон',c?.phone,'tel','maxlength="32" autocomplete="off"')}
      ${field('clinic-hours','Часы работы',c?.hours,'text','maxlength="120"')}
      ${field('clinic-notes','Примечание',c?.notes,'text','maxlength="240"')}
      ${hint('Не добавляйте личные данные сотрудников. Старые визиты сохранят прежнее название клиники.')}
      <button type="submit" class="btn-dark">Сохранить на устройстве</button></form>
      ${button('all-branches','Все клиники','','link')}`);
  };
  function save(c) {
    const rows=read(p.scope);
    if (base&&rows.find(r=>r.id===base.id)?.updated!==base.updated) return p.error('Клиника изменилась в другой вкладке. Откройте её заново.');
    const duplicate=rows.find(r=>r.id!==c.id&&fold(r.name)===fold(c.name)&&fold(r.address)===fold(c.address));
    if (duplicate) {
      p.error('Такой филиал уже есть. Проверьте карточку.','clinic-address');
      p.el('panel-error').insertAdjacentHTML('beforeend',button('branch',label(duplicate),duplicate.id,'link'));
      return;
    }
    const next=[...rows.filter(r=>r.id!==c.id),{...c,updated:Date.now()}];
    if (!writeLocal(key(p.scope),next)) return p.error('Не удалось записать. Проверьте свободное место и разрешения.');
    p.refresh();display(c.id);
  }
  p.action=(name,id)=>{
    switch(name) {
      case 'create-branch':return editor(null);
      case 'edit-branch':return editor(base);
      case 'branch':return display(id);
      case 'all-branches':return list();
      case 'hide-branch':return save({...base,archived:!base.archived});
    }
  };
  p.submit=()=>{
    const fields=Object.fromEntries(['name','address','phone','hours','notes'].map(k=>[k,p.val('clinic-'+k)]));
    if (!fields.name) return p.error('Введите название организации.','clinic-name');
    if (!fields.address) return p.error('Добавьте адрес, чтобы различать филиалы.','clinic-address');
    if (fields.phone&&!phone(fields.phone)) return p.error('Проверьте номер. Допустимы цифры, пробелы, плюс в начале, скобки и дефис.','clinic-phone');
    save({id:base?.id||p.uid(),archived:!!base?.archived,...fields});
  };
  if (p.options.id) display(p.options.id);else list();
}
