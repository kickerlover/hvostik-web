// Одноразовый стенд для прохождения сценариев на собственном компьютере.
// Слушает только 127.0.0.1. SQLite в памяти, все миграции, реальный Worker.
// Никаких секретов, удалённой базы, системных сигналов или внешней отправки.
import {createServer} from 'node:http';
import {realpath,readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {extname,resolve,sep} from 'node:path';
import {localDB} from '../tests/local-db.mjs';
import worker from '../src/worker.js';

const root=await realpath(fileURLToPath(new URL('../public/',import.meta.url)));
const {db,DB}=localDB();
const types={
  '.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8',
  '.html':'text/html; charset=utf-8','.ttf':'font/ttf','.jpg':'image/jpeg',
  '.svg':'image/svg+xml','.png':'image/png','.webmanifest':'application/manifest+json',
  '.gz':'application/gzip'
};
const csp="default-src 'self'; base-uri 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; worker-src 'self' blob:; object-src 'none'; frame-ancestors 'none'; form-action 'self'; connect-src 'self' blob:";
globalThis.fetch=()=>{throw new Error('Внешняя отправка на стенде отключена');};
let origin,host,sessionName;
const server=createServer(async (req,res)=>{
  res.setHeader('Cache-Control','private, no-store');
  res.setHeader('Referrer-Policy','no-referrer');
  res.setHeader('X-Content-Type-Options','nosniff');
  const reply=(status,body='')=>{res.statusCode=status;res.end(body);};
  try {
    if(req.headers.host!==host || req.headers.origin&&req.headers.origin!==origin) return reply(403);
    if(!['GET','HEAD','POST','DELETE'].includes(req.method)) return reply(405);
    const url=new URL(req.url,origin);
    if(url.origin!==origin) return reply(403);
    const path=url.pathname;
    if(path.startsWith('/api/')) {
      if(['/api/push/key','/api/push/subscribe','/api/push/test'].includes(path)) {
        res.setHeader('Content-Type','application/json');
        return reply(503,'{"error":"local_preview"}');
      }
      const chunks=[];
      let length=0;
      for await(const part of req) {
        length+=part.length;
        if(length>1000000) return reply(413);
        chunks.push(part);
      }
      const headers=new Headers(req.headers);
      // Собственное имя для каждого запуска. Порт не изолирует cookie.
      const cookie=(headers.get('cookie')||'').split(';').map(c=>c.trim()).find(c=>c.startsWith(sessionName+'='));
      headers.delete('cookie');
      if(cookie) headers.set('cookie','__Host-hvostik'+cookie.slice(sessionName.length));
      const body=length?Buffer.concat(chunks):undefined;
      const response=await worker.fetch(new Request(url,{method:req.method,body,headers}),{DB});
      for (const [k,v] of response.headers) {
        if(k==='set-cookie') res.setHeader(k,v.replace(/^__Host-hvostik=/,sessionName+'=').replace(/;\s*Max-Age=[1-9]\d*/i,''));
        else if(k!=='cache-control') res.setHeader(k,v);
      }
      return reply(response.status,Buffer.from(await response.arrayBuffer()));
    }
    if(req.method!=='GET'&&req.method!=='HEAD') return reply(405);
    const rel=path==='/'?'index.html':path==='/helper'?'helper.html':path.slice(1);
    if(!/^[a-zA-Z0-9._/-]+$/.test(rel)||rel.includes('..')) return reply(404);
    const file=await realpath(resolve(root,rel)).catch(()=>null);
    if(!file?.startsWith(root+sep)||!Object.hasOwn(types,extname(file))) return reply(404);
    const data=await readFile(file);
    if(!rel.startsWith('helper')) res.setHeader('Cache-Control','no-cache');
    res.setHeader('Content-Security-Policy',csp);
    res.setHeader('Content-Type',types[extname(file)]);
    res.setHeader('Content-Length',data.length);
    return reply(200,req.method==='GET'?data:'');
  } catch {reply(500);}
});
server.listen(0,'127.0.0.1',()=>{
  host='127.0.0.1:'+server.address().port;
  origin='http://'+host;
  sessionName='__Host-hvostik-preview-'+crypto.randomUUID();
  console.log(origin);
  console.log('Хвостик · только вымышленные данные. Сигналы отключены. Для остановки нажмите Ctrl+C.');
  console.log('Сервер забудет журнал после остановки. Для проверки используйте отдельное приватное окно.');
});
let closing=false;
function stop(){
  if (closing) return;
  closing=true;
  server.close(()=>db.close());
  server.closeAllConnections();
}
process.once('SIGINT',stop);
process.once('SIGTERM',stop);
if(process.argv.includes('--test')) process.stdin.once('end',stop).resume();
