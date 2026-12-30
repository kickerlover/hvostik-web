// Текущая оболочка отвечает из своего кэша до полной загрузки и активации следующей.
// При изменении файлов сайта увеличьте номер версии, чтобы старый кэш удалился.
const CACHE = 'hvostik-v49';
const SHELL = ['/', '/styles.css', '/app.js', '/journal.js', '/review.js', '/quick.js', '/album.js', '/birthday.js', '/cover.js', '/scan-import.js', '/scan-data.js', '/insights.js', '/insight-data.js', '/voice.js', '/language.js', '/month.js', '/finance.js', '/finance-data.js', '/clinics.js', '/trips.js', '/groom.js', '/care.js', '/care-data.js', '/care-schema.js', '/doctor.js', '/doctor-data.js', '/pdf-writer.js', '/medicine.js', '/archive.js', '/panel.js', '/vendor/pdfjs/pdf.min.js', '/vendor/pdfjs/pdf.worker.min.js', '/vendor/golos/Golos-Regular.ttf', '/vendor/golos/Golos-Medium.ttf', '/vendor/golos/Golos-Semibold.ttf', '/vendor/unbounded/Unbounded-Medium.ttf', '/vendor/unbounded/Unbounded-Bold.ttf', '/file-reader.js', '/file-store.js', '/timing.js', '/helper-view.js', '/clock.js', '/family-ui.js', '/details.js', '/history.js', '/drafts.js', '/calendar.js', '/notification-history.js', '/scan-privacy.js', '/manifest.webmanifest', '/icon.svg', '/icon-192.png', '/icon-512.png', '/apple-touch-icon.png', '/demo/rex.jpg', '/demo/murka.jpg', '/demo/bublik.jpg'];

// Одна установка получает полный набор файлов. Если хотя бы один не
// загружен, браузер сохраняет прежний Service Worker вместе с его кэшем.
self.addEventListener('install', event => {
  event.waitUntil((async()=>{
    const cache=await caches.open(CACHE);
    await cache.addAll(SHELL.map(file=>new Request(file,{cache:'reload',credentials:'omit'})));
    if (!self.registration.active) await self.skipWaiting();
  })());
});
self.addEventListener('activate', event => {
  event.waitUntil((async()=>{
    const current=await caches.open(CACHE);
    for (const file of SHELL) if (!(await current.match(file))) throw new Error('incomplete shell');
    const old=(await caches.keys()).filter(k=>/^hvostik-v\d+$/.test(k)&&k!==CACHE);
    await Promise.all(old.map(k=>caches.delete(k)));
    await self.clients.claim();
  })());
});
self.addEventListener('message', event=>{
  const action=event.data?.type, reply=event.ports?.[0];
  if (!reply || !event.source?.id || !['can-activate','activate'].includes(action)) return;
  event.waitUntil((async()=>{
    const tabs=(await self.clients.matchAll({type:'window',includeUncontrolled:true}))
      .filter(c=>['/','/index.html'].includes(new URL(c.url).pathname));
    const ok=tabs.length===1 && tabs[0].id===event.source.id;
    reply.postMessage({ok});
    if (ok && action==='activate') await self.skipWaiting();
  })());
});
self.addEventListener('fetch', event => {
  const req=event.request,u=new URL(req.url);
  if (req.method!=='GET'||u.origin!==self.location.origin||u.pathname.startsWith('/api/')) return;
  const path = u.pathname==='/index.html'?'/':u.pathname;
  const shell=SHELL.includes(path), ocr=/^\/ocr\/(worker\.min\.js|tesseract\.min\.js|rus\.traineddata\.gz|tesseract-core(-simd)?-lstm\.wasm\.js)$/.test(path);
  if (!shell&&!ocr) return;
  event.respondWith((async()=>{
    const cache=await caches.open(CACHE);
    const cached=await cache.match(path);
    if (cached) return cached;
    try {
      const response=await fetch(new Request(u.origin+path,{credentials:'omit',cache:'no-store'}));
      if (response.ok && !response.redirected && !/private|no-store/i.test(response.headers.get('Cache-Control')||'')) {
        const copy=response.clone();
        event.waitUntil(cache.put(path,copy).catch(()=>{}));
      }
      if (response.status<500 || req.mode!=='navigate') return response;
    } catch { if (req.mode!=='navigate') return Response.error(); }
    return new Response('<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Хвостик</title><h1>Нет связи</h1><p>Для первой загрузки нужен интернет. Ваши записи остаются на устройстве.</p><a href="/">Повторить загрузку</a></html>',{status:503,headers:{'Content-Type':'text/html;charset=utf-8'}});
  })());
});

// Напоминание с сервера: { title, body, tag }. iPhone требует показать уведомление на каждое сообщение.
self.addEventListener('push', event => {
  let m = {};
  try { m = event.data ? event.data.json() : {}; } catch (e) { /* пустое или битое сообщение */ }
  event.waitUntil(self.registration.showNotification(m.title || 'Хвостик', {
    body: m.body || 'Пора заглянуть в журнал питомцев',
    tag: m.tag || 'hvostik',
    icon: '/icon-192.png',
    badge: '/icon-192.png',
    data: { url: typeof m.petId==='string' && /^[a-zA-Z0-9-]{1,64}$/.test(m.petId)?'/#/notice/'+m.petId:'/#/notice' }
  }));
});

// В отдельном окне сначала сверяем сессию. Не перезагружаем открытую форму.
// Старые уведомления с прямым адресом карточки проходят ту же проверку.
self.addEventListener('notificationclick', event => {
  event.notification.close();
  const target=event.notification.data?.url;
  const id=typeof target==='string' && /^\/#\/(?:notice|pet)\/([a-zA-Z0-9-]{1,64})$/.exec(target)?.[1];
  event.waitUntil(self.clients.openWindow('/#/notice'+(id?'/'+id:'')));
});
