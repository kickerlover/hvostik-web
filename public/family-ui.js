// Модуль не ходит в сеть. Видимость действий определяется подтверждёнными
// сервером правами. API повторяет проверку внутри своей транзакции.
export const roleName = role => ({owner:'Владелец',family:'Член семьи',legacy:'Прежние права'})[role] || 'Проверяем права';
export const manages = meta => !meta || ['owner','legacy'].includes(meta.family?.role);
export const accessActions = new Set(['invite','invite-self','invite-member','rotate','kick','wipe','del-pet','export','export-previous','import','backup-current','review-export','transfer','remove-participant','helper-create','helper-revoke','report-pdf']);
export function memberTools(meta, esc) {
  const x = meta.family || {};
  const roles = new Map();
  for (const m of meta.members) {
    if (!m.participantId) continue;
    if (!roles.has(m.participantId)) roles.set(m.participantId,[]);
    roles.get(m.participantId).push(m);
  }
  const action = (act,label,id='')=>`<button type="button" class="link" data-act="${act}" data-id="${esc(id)}">${label}</button>`;
  if (x.role==='legacy') return `<details class="card pad stack" data-persist="activate">
    <summary>Назначить владельца</summary>
    <p class="para small">Сейчас у всех прежние равные права. Согласуйте владельца в семье. На его устройстве укажите действующий ключ и подтвердите решение. Прежние приглашения и ключ перестанут работать. Сохраните новый ключ.</p>
    <form class="stack" id="activate-form" autocomplete="off"><label class="field">Действующий ключ восстановления<input id="owner-code" type="password" maxlength="40" autocomplete="off" required></label>
    <label class="check-line"><input id="owner-confirm" type="checkbox" required>Семья согласна, что я буду владельцем</label>
    <button class="btn-dark">Назначить меня и сменить ключ</button></form></details>`;
  if (x.role==='family') return `<section class="card pad stack">
    <span class="title">Ваши права</span>
    <p class="para small">Вы можете менять общие записи, расписание и паспорт. Управлять доступом, скачивать отчёт или весь журнал, заменять его и удалять питомца может владелец.</p>
    ${x.proposed===x.participantId?action('accept-owner','Принять права владельца'):''}</section>`;
  if (x.role!=='owner') return '<p class="small">Дождитесь проверки прав в журнале.</p>';
  const entries = [...roles].filter(([id])=>id!==x.participantId);
  return `<section class="card pad stack"><div class="inline-tools"><span class="title">Мои устройства · ${roles.get(x.participantId)?.length || 1}</span>${action('invite-self','Подключить своё устройство')}</div>
    <p class="small">Код своего устройства даёт права владельца. Используйте его только на собственном телефоне.</p>
    ${!entries.length?'':`<details data-persist="family-rights"><summary>Участники и передача прав</summary>${entries.map(([id,members])=>`<div class="member-tools"><b>${members.map(m=>esc(m.name)).join(' · ')}</b><p class="small">Устройств — ${members.length}</p>
      ${action('invite-member','Подключить ещё одно устройство',id)}
      ${x.proposed===id?action('transfer','Отменить передачу'):action('transfer','Предложить владение',id)}
      ${action('remove-participant','Исключить со всех устройств',id)}</div>`).join('')}</details>`}
    </section>`;
}
const verb = {add:'Добавлено',edit:'Изменено',delete:'Удалено',done:'Выполнено',take:'Приём отмечен',undo:'Отменено',move:'Перенесено',same:'Отметки объединены',different:'Отметки разделены'};
export function feedItems(rows,meta,db,esc) {
  const seen=meta.family?.read || 0;
  return rows.map(e=>{
    const pet=db.pets.find(p=>p.id===e.pet);
    const list=e.kind==='record'?db.records:e.kind==='weight'?db.weights:db.pets;
    const r=list.find(r=>r.id===e.id);
    const link=pet && r && e.action!=='delete';
    const title=link ? [pet.name,r.title || (r.kg?'Вес':'Карточка')].filter(Boolean).join(' · '):'Запись недоступна';
    const at=new Date(e.at).toLocaleString('ru-RU',{dateStyle:'short',timeStyle:'short'});
    return `<article class="change-line">
      <b>${esc(verb[e.action] || 'Изменение')}${e.seq>seen?' · новое':''}</b>
      <span class="small">${esc(e.author||'Участник семьи')} · ${esc(at)}${e.day?' · дата записи '+esc(e.day):''}</span>
      ${link ? `<button type="button" class="link" data-act="go-entry" data-pet="${esc(e.pet)}" data-kind="${e.kind}" data-id="${esc(e.id)}">${esc(title)}</button>` : `<span>${esc(title)}</span>`}</article>`;
  }).join('') || '<p class="small">Изменений от близких пока нет.</p>';
}
export function activityButton(meta,pet='') {
  if (!meta?.family || meta.more) return '';
  const count=meta.family.unread;
  return `<button type="button" class="btn-wide" data-act="activity" data-pet="${pet}">${pet?'Изменения по питомцу':'Что изменилось в семье'}${count&&!pet?' · '+count:''}</button>`;
}
export function claimView(meta,r,esc,day='') {
  if (!meta?.family) return '';
  const same = c=>c.id===r.id && c.day===day;
  const holder = meta.family.claims?.find(same);
  const own=holder?.participantId===meta.family.participantId;
  const pending=meta.claimQueue?.find(same);
  return `<div class="inline-tools claim"><span>${pending?'Ждёт подтверждения':holder?'Ответственный — '+esc(holder.name):'Свободно'}</span>
    ${!pending && (!holder || own) ? `<button class="link" type="button" data-act="claim" data-id="${r.id}" data-v="${day}" data-drop="${own?'1':''}">${own?'Освободить':'Беру на себя'}</button>` : ''}</div>`;
}
