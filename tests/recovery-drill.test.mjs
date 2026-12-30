import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, mkdtempSync, unlinkSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { localDB, seedEarlierFamily, finishMigrations } from './local-db.mjs';
import { packet, change, pet } from './family-fixture.mjs';
import worker, {sendReminders} from '../src/worker.js';

const root=new URL('../',import.meta.url);
const file=name=>readFileSync(new URL(name,root),'utf8');
const release=JSON.parse(file('package.json')).version;
const apiFor=DB=>async(user,path,body,extra={},modern=true)=>{
  const origin='https://journal.test';
  const headers={origin,...(modern?{'x-hvostik-client':'3'}:{}),...extra};
  if (user) Object.assign(headers,{cookie:user.cookie,'x-hvostik-device':user.deviceId});
  const response=await worker.fetch(new Request(origin+'/api/'+path,{method:body?'POST':'GET',headers,
    body:body?JSON.stringify(body):undefined}),{DB});
  const out=await response.json();
  if(response.headers.has('set-cookie')) out.cookie=response.headers.get('set-cookie').split(';')[0];
  return {status:response.status,headers:response.headers,...out};
};
const offline=t=>{
  const network=t.mock.method(globalThis,'fetch',()=>{throw new Error('Внешняя отправка запрещена');});
  t.after(()=>assert.equal(network.mock.callCount(),0));
};
const hash=value=>createHash('sha256').update(value).digest('hex');
const migration=name=>file('migrations/'+name);
const files=readdirSync(new URL('migrations/',root)).filter(f=>f.endsWith('.sql')).sort();

test('H6-03/04. Версии приложения, сервера, схемы и все зависимости оболочки согласованы',async t=>{
  const {db,DB}=localDB();
  t.after(()=>db.close());
  const health=await apiFor(DB)(null,'health');
  assert.equal(health.status,200);
  assert.equal(health.headers.get('x-hvostik-version'),release);
  assert.equal(health.headers.get('x-hvostik-schema'),files.at(-1).slice(0,4));
  assert.equal(health.headers.get('x-hvostik-protocol'),'2');
  const lock=JSON.parse(file('package-lock.json'));
  assert.equal(lock.version,release);
  assert.equal(lock.packages[''].version,release);
  assert.equal(file('public/app.js').match(/const APP_VERSION = '([^']+)'/)[1],release);
  const sw=file('public/sw.js');
  const shell=sw.split('const SHELL = [')[1].split('];')[0].split(',').map(s=>s.trim().slice(1,-1));
  assert.equal(shell.length,new Set(shell).size);
  assert.ok(shell.includes('/'));
  for(const path of shell) {
    assert.ok(!/^\/(?:api\/|helper\.html|helper\.js)/.test(path));
    const url=new URL('public'+(path==='/'?'/index.html':path),root);
    const raw=readFileSync(url);
    assert.ok(raw.byteLength>0,path);
    if(!path.endsWith('.js')||path.startsWith('/vendor')) continue;
    const source=raw.toString('utf8');
    for(const imported of source.matchAll(/(?:from\s+|import\s*\(\s*)['"](\.[^'"]+\.js)['"]/g)) {
      const current=new URL(imported[1],'https://loopback.test'+path);
      assert.ok(shell.includes(current.pathname),path+' -> '+current.pathname);
    }
  }
  assert.ok(shell.includes('/vendor/pdfjs/pdf.worker.min.js'));
  assert.ok(!shell.includes('/helper.js'));
});

test('R12. Каждая частичная схема останавливает запись. Старый вход за секунду, на границе и после',async t=>{
  offline(t);
  const {db,DB}=localDB({through:3});
  t.after(()=>db.close());
  const api=apiFor(DB);
  const token='r'.repeat(43),backup='B'.repeat(20);
  db.prepare('INSERT INTO journals(id,created_at,recovery_hash) VALUES(?,?,?)').run('family',1,hash(backup));
  db.prepare('INSERT INTO devices(id,journal_id,token_hash,name,created_at,last_seen) VALUES(?,?,?,?,?,?)')
    .run('before','family',hash(token),'Участник',1,1);
  const install=db.prepare("SELECT unixepoch()*1000 AS stamp").get().stamp;
  for(const name of files.slice(3)) {
    assert.equal((await api(null,'health')).status,503);
    assert.equal((await api(null,'journal',{name:'Попытка'})).status,503);
    assert.equal(db.prepare('SELECT count(*) n FROM journals').get().n,1);
    db.exec(migration(name));
  }
  const end=db.prepare('SELECT legacy_until FROM session_migration').get().legacy_until;
  assert.ok(end>=install+30*86400000 && end<=db.prepare("SELECT unixepoch()*1000 AS stamp").get().stamp+30*86400000);
  assert.equal((await api(null,'health')).status,200);
  t.mock.timers.enable({apis:['Date'],now:end-1000});
  const exchange=()=>api(null,'session/exchange',{},{authorization:'Bearer '+token});
  const first=await exchange();
  const retry=await exchange();
  assert.equal(first.status,200);
  assert.ok(first.cookie===retry.cookie);
  assert.equal(first.deviceId,retry.deviceId);
  assert.equal(db.prepare('SELECT count(*) n FROM sessions').get().n,1);
  t.mock.timers.setTime(end);
  assert.equal((await exchange()).error,'legacy_closed');
  t.mock.timers.setTime(end+1000);
  assert.equal((await exchange()).error,'legacy_closed');
  const queued=packet(pet);
  const again=await api(null,'join',{code:backup,name:'Новое устройство',onlyJournal:'family'});
  assert.equal((await api(again,'session')).journalId,'family');
  assert.equal((await api(again,'sync',queued)).cursor,1);
  assert.equal((await api(again,'sync',queued)).cursor,1);
  assert.equal(db.prepare('SELECT count(*) n FROM sync_ops').get().n,1);
});

test('R12. Два восстановления базы, старое фото и автор, совместимость, повтор ответа и отозванное устройство',async t=>{
  offline(t);
  const day='2026-12-29',stamp=Date.parse(day+'T11:00:00Z');
  t.mock.timers.enable({apis:['Date'],now:stamp});
  const folder=mkdtempSync(join(tmpdir(),'hv-restore-'));
  const opened=[],saved=[];
  t.after(()=>{
    for(const entry of opened) entry.db.close();
    for(const name of saved) unlinkSync(name);
    rmdirSync(folder);
  });
  const imageFrom=db=>{
    const location=join(folder,'copy-'+saved.length+'.sqlite');
    db.prepare('VACUUM INTO ?').run(location);
    saved.push(location);
    const copy=localDB({snapshot:location});
    opened.push(copy);
    return copy;
  };
  const old=localDB({through:7});
  opened.push(old);
  const {a,b}=seedEarlierFamily(old.db);
  const key='C'.repeat(20);
  const picture='data:image/jpeg;base64,'+readFileSync(new URL('public/demo/rex.jpg',root)).toString('base64');
  const entries=[
    ['pet',{id:'cat',name:'Тест',photo:picture}],
    ['record',{id:'first',type:'groom',title:'Уход',date:'2026-12-22',pet:'cat',repDays:7,by:'А'}],
    ['record',{id:'second',type:'groom',title:'Уход',date:day,pet:'cat',sourceId:'first',by:'Б'}]
  ];
  for (const [i,[kind,row]] of entries.entries()) old.db.prepare('INSERT INTO items(journal_id,kind,id,data,ts,rev) VALUES(?,?,?,?,?,?)')
    .run(a.journalId,kind,row.id,JSON.stringify(row),stamp-10000,i+1);
  old.db.prepare('UPDATE journals SET rev=?,recovery_hash=?').run(entries.length,hash(key));
  old.db.prepare('INSERT INTO push_subs VALUES(?,?,?,?,?,?,?,?,?,?)').run('local',a.deviceId,a.journalId,
    'stub','stub',11,'UTC','',stamp-200,'old');
  old.db.prepare('UPDATE devices SET hide_details=1 WHERE id=?').run(a.deviceId);
  const readRows=db=>db.prepare('SELECT kind,id,data,ts,rev FROM items WHERE rev<=3 ORDER BY rev').all();
  const original=readRows(old.db);
  assert.equal((await apiFor(old.DB)(a,'sync',packet())).status,503);
  // A failed attempt cannot modify the pre-upgrade data.
  assert.deepEqual(readRows(old.db),original);
  const migrated=imageFrom(old.db);
  finishMigrations(migrated.db,7);
  const api=apiFor(migrated.DB);
  assert.equal((await api(null,'health')).status,200);
  assert.deepEqual(readRows(migrated.db),original);
  const oldRead=await api(a,'sync',packet(),{},false);
  assert.equal(oldRead.items.length,3);
  assert.equal(oldRead.items[2].data.sourceId,'first');
  assert.equal(oldRead.items[2].data.by,'Б');
  assert.ok(oldRead.items[0].data.photo===picture);
  assert.equal((await api(b,'family')).role,'legacy');
  assert.equal((await api(a,'family/activate',{key,rightsRev:0,confirm:true})).status,200);
  assert.equal((await api(b,'session')).role,'family');
  const pending=packet(change('weight',{id:'w',pet:'cat',date:day,kg:9.2,by:'Б'}));
  assert.equal((await api(b,'sync',pending,{},false)).error,'update_required');
  assert.equal(migrated.db.prepare('SELECT rev FROM journals').get().rev,3);
  assert.equal((await api(b,'sync',pending)).cursor,4);
  const note={day,petId:'cat',pet:'Тест',text:'Сегодня уход'};
  assert.equal((await api(a,'push/plan',{revision:4,items:[note]})).status,200);
  const calls=[];
  const send=async(_,msg)=>{calls.push(msg);return 201;};
  await sendReminders({DB:migrated.DB},new Date(stamp),send);
  assert.equal(calls.length,1);
  assert.ok(!JSON.stringify(calls).includes('Тест'));
  assert.equal((await api(a,'family/remove',{participantId:b.deviceId,rightsRev:1})).ok,true);
  // The second image already contains the first new change, receipt and revocation.
  const recovered=imageFrom(migrated.db);
  const second=apiFor(recovered.DB);
  assert.equal((await second(null,'health')).status,200);
  assert.equal((await second(b,'session')).error,'session_revoked');
  assert.equal((await second(b,'sync',pending)).status,401);
  assert.equal((await second(a,'session')).role,'owner');
  const replay=await second(a,'sync',pending);
  assert.equal(replay.cursor,4);
  assert.equal(replay.items.filter(row=>row.kind==='weight' && row.data.kg===9.2).length,1);
  assert.equal(recovered.db.prepare('SELECT count(*) n FROM sync_ops').get().n,1);
  assert.deepEqual(readRows(recovered.db),original);
  assert.equal(recovered.db.prepare('SELECT actor FROM family_events WHERE object_id=?').get('w').actor,b.deviceId);
  assert.equal(recovered.db.prepare('SELECT generation FROM push_subs').get().generation,'old');
  await sendReminders({DB:recovered.DB},new Date(stamp+3600000),send);
  assert.equal(calls.length,1);
  assert.equal(recovered.db.prepare('SELECT status FROM push_deliveries').get().status,'accepted');
});
