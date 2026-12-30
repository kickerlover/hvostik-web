import {Trial} from './model.mjs';
import {esc} from '../../public/panel.js';

const el=id=>document.getElementById(id);
const modes={web:'Веб-приложение',ios:'iPhone · макет',android:'Android · макет'};
let t=new Trial();

function display(message) {
  const snapshot=t.widget(),count=t.db?.records.length;
  for(const node of document.querySelectorAll('[data-to]')) node.setAttribute('aria-pressed',String(node.dataset.to===t.device));
  el('screen-name').textContent=modes[t.device];
  el('connect').textContent=!t.allowed?'Доступ закрыт':t.online?'Есть связь':'Без связи';
  el('widget').innerHTML=`<span class="mini">${t.device==='web'?'Быстрый переход':'Виджет'} <span>↗</span></span>
    <b>${esc(snapshot.label)}</b>${snapshot.verifiedAt?`<span>${esc(snapshot.when||'')}</span>
    <small>Обновлено в ${new Date(snapshot.verifiedAt).toLocaleTimeString('ru-RU',{hour:'2-digit',minute:'2-digit'})}</small>`:''}`;
  el('open-pet').textContent=t.last==='one'?'Тоша · собака':t.last==='two'?'Тоша · кот':'';
  el('open-pet').hidden=!t.last;
  el('photo').hidden=!t.db?.pets[0]?.photo;
  el('counts').innerHTML=`<span><b id="records">${count??'—'}</b>Записей</span><span><b id="pending">${t.outbox.length}</b>В очереди</span>
    <span><b id="sent">${t.delivered.size}</b>Сигналов</span>`;
  el('state').textContent=!t.db?'Журнал закрыт':t.signal?(t.signal.sender==='local'?'Телефон':'Сервер')+' · '+
    new Date(t.signal.at).toLocaleString('ru-RU',{timeZone:'Europe/Moscow',day:'numeric',month:'long',hour:'2-digit',minute:'2-digit'})+' мск':'Нет запланированных сигналов';
  el('online').checked=t.online;
  el('pet').value=t.pet;el('details').checked=t.detailed;
  el('sender').value=t.sender;el('sender').disabled=t.device==='web'||!t.allowed||!t.db;
  el('permission').checked=t.permission;
  for(const id of ['edit','picture','sync','lost','pet','details','day','revoke','permission','fire','change-time','stop-course','reload']) el(id).disabled=!t.db||!t.allowed;
  el('install').disabled=!t.online||!t.allowed;
  el('online').disabled=!t.allowed;
  if(message) el('result').textContent=message;
}
const commands={
  restart:()=>{t=new Trial();return 'Начинаем с 20 вымышленных записей. Все изменения пробы сброшены.';},
  install:()=>t.install()?'Открыт тот же журнал. Показаны и ещё не отправленные правки.':'Вход недоступен.',
  edit:()=>t.edit()?'Изменена существующая запись. Число событий не выросло.':'Откройте журнал.',
  picture:()=>t.edit(true)?'В пробе изменена фотография. Данные с вашего устройства не читаются.':'Откройте журнал.',
  sync:()=>t.sync()?'Обмен завершён. Применено разных правок за пробу · '+t.seen.size+'.':'Без связи очередь осталась на устройстве.',
  lost:()=>{t.sync(true);return t.online?'Ответ потерян после записи. Повторите обмен с теми же кодами.':'Операция осталась в очереди.';},
  reload:()=>{t.store[t.device]=JSON.parse(JSON.stringify(t.db));t.verified=0;t.last=null;return 'Перезапуск в пробе. Подробности скрыты до входа.';},
  day:()=>{t.tomorrow();return 'Начался новый день. Для просмотра откройте карточку.';},
  revoke:()=>{t.revoke();return 'Доступ отозван. Подробности, локальная копия и местные сигналы убраны.';},
  widget:()=>t.open()?'Проверили доступ. У одинаковых кличек разные карточки.':'Откройте Хвостик при наличии связи.',
  fire:()=>t.fire()?'Один показ учтён. Повтор для этого устройства и приёма исключён.':'Нет нового показа. Проверьте согласие, связь и предыдущий показ.',
  'change-time':()=>{t.changeCourse();return t.online?'После обмена время обновлено.':'Изменение у семьи. До обмена телефон о нём не узнает.';},
  'stop-course':()=>{t.changeCourse(true);return t.online?'Завершённый курс больше не напомнит.':'Курс завершён у семьи. На телефоне изменение появится после обмена.';}
};
document.addEventListener('click',event=>{
  const b=event.target.closest('button');
  if(!b||b.disabled) return;
  if(b.dataset.to) {t.switch(b.dataset.to);display('Выбран другой режим. Проверьте вход и настройку отправителя.');return;}
  if(commands[b.id]) display(commands[b.id]());
});
document.addEventListener('change',event=>{
  const field=event.target;
  if(field.id==='sender') t.sender=field.value;
  if(field.id==='permission') t.permission=field.checked;
  if(field.id==='online') {t.online=field.checked;t.verified=0;t.last=null;}
  if(field.id==='pet') {t.pet=field.value;t.last=null;}
  if(field.id==='details') t.detailed=field.checked;
  t.replan();
  display(field.id==='online'&&field.checked?'Связь появилась. Запустите обмен.':'Настройка изменена только в пробе.');
});
display();
