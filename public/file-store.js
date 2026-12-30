// Локальный архив. Отдельная база не участвует в обмене и JSON-копии.
// Запись метаданных, содержимого и миниатюры выполняется за одну транзакцию.
export const FILE_LIMIT=10_000_000, ARCHIVE_LIMIT=100_000_000;
const DB='hvostik-files-v1', stores=['index','body','thumb'];
let connection, transfer=Promise.resolve();
const changes=new Map();
const epoch=scope=>changes.get(scope)||0;
const retiring=new Set();
const purgeMarker='hvostik:purge:v1:';
function blocked(scope) {
  const key=purgeMarker+encodeURIComponent(scope)+':';
  if ([...retiring].some(k=>k.startsWith(key))) return true;
  try {return Object.keys(localStorage).some(k=>k.startsWith(key));} catch {return false;}
}
function requireReady(scope) {
  if (blocked(scope)) throw new Error('Удаление локального архива прервалось. Закройте другие вкладки и откройте журнал заново.');
}
export const fileSize=n=>n<1000?n+' Б':n<1_000_000?Math.ceil(n/1000)+' КБ':(n/1_000_000).toLocaleString('ru-RU',{maximumFractionDigits:2})+' МБ';
export function checkSize(n) {
  if (!Number.isSafeInteger(n)||n<=0) throw new Error('В файле нет данных.');
  if (n>FILE_LIMIT) throw new Error('Файл больше 10 МБ. Уменьшите его или сохраните только текст.');
}
export function checkSpace(used,size,available=Infinity) {
  if (used+size>ARCHIVE_LIMIT) throw new Error('В архиве можно хранить до 100 МБ. Освободите место или оставьте только текст.');
  if (size>available) throw new Error('На устройстве осталось меньше места, чем нужно для файла. Можно сохранить только текст.');
}
function open() {
  if (connection) return connection;
  connection=new Promise((resolve,reject)=>{
    const req=indexedDB.open(DB,1);
    req.onupgradeneeded=()=>{
      for (const name of stores) {
        const s=req.result.createObjectStore(name,{keyPath:['scope','id']});
        s.createIndex('scope','scope');
      }
    };
    req.onblocked=req.onerror=()=>reject(new Error('Архив не открылся. Закройте другие вкладки и повторите.'));
    req.onsuccess=()=>{
      const db=req.result;
      db.onversionchange=()=>{db.close();connection=null;};
      resolve(db);
    };
  }).catch(e=>{connection=null;throw e;});
  return connection;
}
async function transaction(write,run) {
  const db=await open();
  return new Promise((resolve,reject)=>{
    const tx=db.transaction(stores,write?'readwrite':'readonly');
    const get=name=>tx.objectStore(name);
    let result,reason;
    const stop=err=>{reason=err;try {tx.abort();}catch{}};
    tx.oncomplete=()=>resolve(result);
    tx.onabort=()=>reject(reason||new Error(tx.error?.name==='QuotaExceededError'?'Места не хватило. Изменения не сохранены.':'Архив недоступен. Изменения не сохранены. Повторите ещё раз.'));
    try {run(get,value=>{result=value;},stop);} catch(e) {stop(e);}
  });
}
async function guarded(scope,action) {
  const state=epoch(scope);
  const check=()=>{
    if (state!==epoch(scope)) throw new Error('Доступ к архиву изменился. Откройте его заново.');
    requireReady(scope);
  };
  await transfer;
  check();
  const result=await action(check);
  check();
  return result;
}
export async function listFiles(scope,pet='') {
  return guarded(scope,()=>transaction(false,(get,done)=>{
    const q=get('index').index('scope').getAll(scope);
    q.onsuccess=()=>done(q.result.filter(r=>!pet||r.pet===pet).sort((a,b)=>b.date.localeCompare(a.date)||b.created-a.created));
  }));
}
export async function getFile(scope,pet,id,small=false) {
  return guarded(scope,()=>transaction(false,(get,done)=>{
    const q=get(small?'thumb':'body').get([scope,id]);
    q.onsuccess=()=>done(q.result?.pet===pet?q.result.value:null);
  }));
}
export async function storageState(scope) {
  const rows=await listFiles(scope);
  let available=Infinity;
  try {
    const value=await navigator.storage?.estimate?.();
    if (Number.isFinite(value?.quota) && Number.isFinite(value?.usage)) available=Math.max(0,value.quota-value.usage);
  } catch {}
  const used=rows.reduce((n,r)=>n+r.size+(r.miniSize||0),0);
  return {used,available:Math.min(available,Math.max(0,ARCHIVE_LIMIT-used)),rows};
}
export function storeFile(scope,description,blob,thumb=null) {
  const {id,pet,date,created,category,type,pages,linked}=description;
  checkSize(blob.size);
  const meta={scope,id,pet,date,created,category,type,pages,linked,size:blob.size,miniSize:thumb?.size||0};
  return guarded(scope,async check=>{
    const state=await storageState(scope);
    check();
    return transaction(true,(get,done,stop)=>{
      const index=get('index'),q=index.index('scope').getAll(scope);
      q.onsuccess=()=>{
        try {
          check();
          const prior=q.result.find(r=>r.id===id);
          if (prior) {
            if (prior.pet!==pet) throw new Error('Операция относится к другому питомцу.');
            done(prior);return;
          }
          const used=q.result.reduce((n,r)=>n+r.size+(r.miniSize||0),0);
          checkSpace(used,blob.size+meta.miniSize,state.available);
          index.add(meta);
          get('body').add({id,scope,pet,value:blob});
          if (thumb) get('thumb').add({id,scope,pet,value:thumb});
          done(meta);
        } catch(e) {stop(e);}
      };
    });
  });
}
// Уведомляем другие вкладки этого устройства только о завершённом
// удалении. Содержимое файла, имя и идентификаторы семьи им не нужны.
const removedKey='hvostik:file-removed:v1';
let notices;
export function watchRemoved(fn) {
  try {
    notices=new BroadcastChannel(removedKey);
    notices.onmessage=e=>{if(typeof e.data==='string') fn(e.data);};
  } catch {
    window.addEventListener('storage',e=>{if(e.key===removedKey && e.newValue) fn(e.newValue);});
  }
}
function changedFile(id) {
  try {
    if (notices) notices.postMessage(id);
    else {localStorage.setItem(removedKey,id);localStorage.removeItem(removedKey);}
  } catch { /* удаление уже завершено */ }
}
export async function removeFile(scope,pet,id) {
  const removed=await guarded(scope,()=>transaction(true,(get,done)=>{
    const q=get('index').get([scope,id]);
    q.onsuccess=()=>{
      if (q.result?.pet!==pet) return;
      for (const s of stores) get(s).delete([scope,id]);
      done(true);
    };
  }));
  if (removed) changedFile(id);
  return removed;
}
function transferFiles(from,to,onlyPet) {
  changes.set(from,epoch(from)+1);
  const pending=transfer.then(()=>transaction(true,(get,done,stop)=>{
    if (to) { requireReady(from); requireReady(to); }
    for (const name of stores) {
      const cursor=get(name).index('scope').openCursor(from);
      cursor.onsuccess=()=>{
        const row=cursor.result;
        if (!row) return;
        try {
          if (!onlyPet||row.value.pet===onlyPet) {
            if (to) get(name).add({...row.value,scope:to});
            row.delete();
          }
          row.continue();
        } catch(e) {stop(e);}
      };
    }
  }));
  transfer=pending.catch(()=>{});
  return pending;
}
// Отзыв и очистка хранятся в разных хранилищах браузера. Маленькая
// метка позволяет закончить удаление после сбоя транзакции или перезапуска.
export function purgeFiles(scope,pet='') {
  const key=purgeMarker+encodeURIComponent(scope)+':'+encodeURIComponent(pet);
  const mark=crypto.randomUUID();
  retiring.add(key);
  try {localStorage.setItem(key,mark);} catch { /* по-прежнему пробуем удалить */ }
  return transferFiles(scope,null,pet).then(()=>{
    retiring.delete(key);
    try {if (localStorage.getItem(key)===mark) localStorage.removeItem(key);} catch { /* повтор при запуске */ }
  });
}
export async function finishPurges() {
  let keys;
  try {keys=Object.keys(localStorage);} catch {return;}
  const jobs=keys.filter(k=>k.startsWith(purgeMarker)).map(key=>{
    const parts=key.slice(purgeMarker.length).split(':');
    if (parts.length!==2) return;
    const [scope,pet]=parts.map(decodeURIComponent);
    if (/^(demo|solo|j-[a-zA-Z0-9-]{1,128})$/.test(scope)) return purgeFiles(scope,pet);
  });
  await Promise.all(jobs);
}
export const bindFiles=scope=>transferFiles('solo',scope);
