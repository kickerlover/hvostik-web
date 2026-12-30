// Здесь нет хранилища журнала, очереди на отправку или локальной копии дел.
import {helperPanel,escaped} from './helper-view.js';
const host=document.getElementById('guest'), message=document.getElementById('message');
let epoch=0, timer, expiry, pending, lastView='', busy=false;
let code=location.hash.slice(1).replace(/[^a-zA-Z0-9-]/g,'').slice(0,32);
if (location.hash) history.replaceState(null,'',location.pathname);
async function request(path,data) {
  const request=new AbortController();
  const timeout=setTimeout(()=>request.abort(),8000);
  try {
    const response=await fetch('/api/helper/'+path,{
      method:data?'POST':'GET',headers:{'content-type':'application/json'},cache:'no-store',
      signal:request.signal,body:data?JSON.stringify(data):undefined,referrerPolicy:'no-referrer',redirect:'error'
    });
    if (!response.ok) throw Object.assign(new Error(),{status:response.status});
    return await response.json();
  } finally {clearTimeout(timeout);}
}
function stop() {
  epoch++; busy=false;
  clearTimeout(timer);
  clearTimeout(expiry);
  host.inert=false;
  host.replaceChildren();
  delete message.dataset.ready;
  lastView='';
  message.textContent='';
}
function locked(text,enter=false) {
  stop();
  message.textContent=text;
  if (document.hidden) return;
  if (pending) message.textContent+=' Результат отметки неизвестен. Сверьте его с владельцем.';
  host.innerHTML=enter?`<form class="stack" id="guest-form" autocomplete="off">
    <label class="field">Код приглашения<input maxlength="32" type="text" name="code" required value="${escaped(code)}" autocomplete="off"></label>
    <button class="btn-dark">Войти</button></form>`:'<button type="button" class="btn-dark" id="retry">Проверить доступ</button>';
}
function unavailable(err) {
  if ([401,403].includes(err.status)) locked('Доступ закрыт. Проверьте код и срок приглашения.',true);
  else locked('Для просмотра и отметок нужно подключение к интернету.');
}
async function refresh(notice='') {
  if (document.hidden || busy) return;
  if (!navigator.onLine) {locked('Нет связи. Дела скрыты.');return;}
  const generation=++epoch;
  const before=Date.now();
  clearTimeout(timer);
  busy=true;
  try {
    if (pending) {
      const result=await request('receipt',{op:pending});
      if (epoch!==generation) return;
      pending=null;
      notice=result.applied?'Отметка подтверждена':'Подтверждения нет. Проверьте состояние дела.';
    }
    const info=await request('tasks');
    if (generation!==epoch || document.hidden) return;
    const left=info.ends-info.serverNow-Math.max(0,Date.now()-before);
    if (left<=0) return locked('Срок доступа закончился.',true);
    clearTimeout(expiry);
    expiry=setTimeout(()=>locked('Срок доступа закончился.',true),Math.min(2147483000,left));
    const view=helperPanel(info);
    if (lastView!==view) {
      host.innerHTML=view+'<button type="button" id="leave" class="link">Завершить доступ</button>';
      lastView=view;
    }
    if (notice || !message.dataset.ready) message.textContent=notice;
    host.removeAttribute('inert');
    message.dataset.ready='true';
    timer=setTimeout(()=>refresh(),12000);
  } catch(e) { if (epoch===generation) unavailable(e); }
  finally { if (epoch===generation) busy=false; }
}
async function enter() {
  if (!code || busy || document.hidden) return;
  stop();
  busy=true;
  const generation=epoch;
  message.textContent='Проверяем приглашение…';
  try {
    await request('enter',{code});
    code='';
    if (generation===epoch) {busy=false;await refresh('Доступ открыт');}
  } catch(e) {if (generation===epoch) unavailable(e);}
}
host.addEventListener('submit',e=>{
  e.preventDefault();
  code=e.target.elements.code.value.trim();
  enter();
});
host.addEventListener('click',async e=>{
  const button=e.target.closest('button');
  if (!button || busy || document.hidden) return;
  if (button.id==='retry') return refresh();
  if (button.id==='leave') {
    stop();
    const generation=epoch;
    try {
      await request('leave',{});
      if (generation===epoch) locked('Доступ завершён.',true);
    } catch { if (generation===epoch) locked('Не удалось подтвердить выход. Попробуйте ещё раз или попросите владельца закрыть доступ.'); }
    return;
  }
  if (!button.dataset.task || pending) return;
  const generation=++epoch, {task,op,position,count}=button.dataset;
  clearTimeout(timer);
  busy=true;
  host.inert=true;
  pending=crypto.randomUUID();
  message.textContent='Проверяем отметку…';
  let notice;
  try {
    await request('mark',{id:task,op:pending,kind:op,position:position?Number(position):undefined,expected:count?Number(count):undefined});
    if (generation!==epoch) return;
    pending=null; notice=op==='take'?'Готово':'Отметка отменена';
  } catch(e) {
    if (generation!==epoch) return;
    if (e.status===409) {pending=null;notice='Дело изменилось. Проверьте его ещё раз.';}
    else return unavailable(e);
  }
  busy=false;
  await refresh(notice);
});
const resume=()=>code?enter():refresh();
addEventListener('offline',()=>locked('Нет связи. Дела скрыты.'));
addEventListener('online',resume);
addEventListener('pagehide',stop);
addEventListener('pageshow',e=>{if(e.persisted) resume();});
document.addEventListener('visibilitychange',()=>document.hidden?stop():resume());
resume();
