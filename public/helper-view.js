// Общий вид для предпросмотра и изолированной страницы помощника.
import {wall} from './clock.js';
export const escaped = value=>String(value??'').replace(/[<>"'&]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
export function dateTime(at,zone) {
  const [day,time]=wall(at,zone).split('T');
  return day.split('-').reverse().join('.')+' в '+time;
}
export function helperPanel(info, preview=false) {
  const esc=escaped, {name,pet,zone,starts,ends,instruction,tasks}=info;
  const action=(task,kind,text,slot='')=>`<button class="${kind==='take'?'btn-dark':'link'}" type="button"
    data-task="${esc(task.id)}" data-op="${kind}" data-position="${slot}" data-count="${task.count??''}"
    aria-label="${esc(task.title)}. ${text}" ${preview?'disabled':''}>${text}</button>`;
  return `<section class="stack" id="guest-tasks">
    <div><h2 class="h1">${esc(pet)}</h2><p class="para small">${esc(name)} · с ${dateTime(starts,zone)} до ${dateTime(ends,zone)} · ${esc(zone)}</p></div>
    ${instruction?`<p class="para pre">${esc(instruction)}</p>`:''}
    ${tasks.map(task=>`<section class="card pad stack"><div class="grow">
      <h3 class="title">${esc(task.title)}</h3>
      <span class="small">${task.count!==undefined?'За сегодня '+task.count+' из '+task.total+' · '+esc(task.zone):esc(task.due?.split('-').reverse().join('.'))}</span>
      </div>${task.waiting?'<p class="para">Сейчас отметка недоступна</p>':task.done?'<p class="para">Готово</p>':
        task.slots?task.slots.map(s=>s.done?`<span>${esc(s.time)} · Готово</span>`:action(task,'take','Отметить '+esc(s.time),s.position)).join(''):
        action(task,'take',task.count===undefined?'Готово':'Отметить приём')}
      ${task.undo && !task.waiting?action(task,'undo','Отменить мою отметку'):''}</section>`).join('') || '<p class="para">Дел на этот срок больше нет</p>'}
    </section>`;
}
export function grantEditor(s,pets,available) {
  const esc=escaped,d=s.fields;
  const input=(key,label,type='text',extra='')=>`<div class="field"><label for="g-${key}">${label}</label>
    <input id="g-${key}" name="${key}" type="${type}" value="${esc(d[key])}" ${extra} required></div>`;
  return `<form id="grant-form" autocomplete="off" class="stack">
    <div class="field"><label for="g-pet">Питомец</label><select name="pet" id="g-pet" required>${pets.map(p=>`<option value="${esc(p.id)}" ${p.id===d.pet?'selected':''}>${esc(p.name)}</option>`).join('')}</select></div>
    ${input('name','Имя помощника','text','maxlength="30"')}
    ${input('start','Начало','datetime-local') + input('end','Окончание','datetime-local')}
    ${input('zone','Часовой пояс','text','maxlength="80"')}
    <p class="small">Вход с начала доступа, в течение 7 дней после приглашения. Укажите регион, например Europe/Moscow.</p>
    <fieldset class="field"><legend>Доступные дела</legend>
     ${available.map(item=>`<label class="check-line"><input type="checkbox" name="tasks" value="${esc(item.id)}" ${d.tasks.includes(item.id)?'checked':''}>
      <span>${esc(item.title)} · ${esc(item.when)}</span></label>`).join('') || '<p class="para">Нет открытых дел. Добавьте напоминание или курс в карточке питомца.</p>'}
    </fieldset>
    <div class="field"><label for="g-instruction">Что важно знать</label>
      <textarea id="g-instruction" name="instruction" rows="3" maxlength="300">${esc(d.instruction)}</textarea>
      <span class="small">Эта инструкция видна помощнику. Не указывайте коды и личные данные.</span></div>
    <div class="err" role="alert" id="grant-error" hidden></div>
    <button class="btn-dark" type="submit" ${available.length?'':'disabled'}>Посмотреть как помощник</button>
    </form>`;
}
export function grantsList(items,pets) {
  const esc=escaped;
  return `<button type="button" class="btn-dark" data-act="helper-create">Выбрать дела и даты</button>
    ${items.map(g=>`<section class="stack"><div class="grow"><span class="title">${esc(g.name)} · ${esc(pets.find(p=>p.id===g.pet)?.name||'Карточка недоступна')}</span>
      <p class="small">${g.connected?'Вход выполнен':'Ожидает входа'} · ${dateTime(g.starts,g.zone)} — ${dateTime(g.ends,g.zone)} · ${esc(g.zone)}</p></div>
      <button class="btn-light outline" data-act="helper-revoke" data-id="${esc(g.id)}">Закрыть доступ</button></section>`).join('') || '<p class="para">Открытых приглашений нет</p>'}`;
}
