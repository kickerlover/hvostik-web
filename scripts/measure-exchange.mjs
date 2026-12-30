// Сравнение двух локальных Worker на одной машине без HTTP-соединения.
// Указывайте только доверенную копию исходников 1.20.0 без рабочих данных.
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {join,resolve} from 'node:path';
import assert from 'node:assert/strict';
import {localDB} from '../tests/local-db.mjs';
import candidate from '../src/worker.js';

globalThis.fetch=()=>{throw new Error('Внешняя отправка запрещена');};
// В stdout только один JSON. Рабочий обработчик пишет сообщения о создании в console.log.
console.log=()=>{};
const origin='https://journal.test';
const whole=5000;
function prepare(worker,through) {
  const {db,DB}=localDB({through});
  let session;
  const call=async(path,body)=>{
    const headers={origin,'content-type':'application/json','x-hvostik-client':through===7?'2':'3'};
    if(session) Object.assign(headers,{cookie:session.cookie,'x-hvostik-device':session.deviceId});
    const res=await worker.fetch(new Request(origin+'/api/'+path,{method:'POST',headers,body:JSON.stringify(body)}),{DB});
    assert.equal(res.status,200);
    const value=await res.json();
    if(!session) session={...value,cookie:res.headers.get('set-cookie').split(';')[0]};
    return value;
  };
  return {
    async seed() {
      const {journalId}=await call('journal',{name:'Тест'});
      const add=db.prepare('INSERT INTO items(journal_id,kind,id,data,ts,rev) VALUES(?,?,?,?,?,?)');
      db.exec('BEGIN');
      add.run(journalId,'pet','p',JSON.stringify({id:'p',name:'Кекс',kind:'cat'}),1,1);
      for(let i=2;i<=whole;i++) {
        const id='w'+i;
        const row={id,pet:'p',kg:4+i%100/100,date:'2026-12-29',ts:i};
        add.run(journalId,'weight',id,JSON.stringify(row),i,i);
      }
      db.prepare('UPDATE journals SET rev=? WHERE id=?').run(whole,journalId);
      db.exec('COMMIT');
    },
    async read() {
      const started=performance.now();
      let since=0,pages=0;
      const seen=new Set();
      for(;;) {
        const value=await call('sync',{protocol:2,since,changes:[]});
        for (const item of value.items) seen.add(item.id);
        pages++;
        assert.ok(value.cursor>since&&value.cursor<=whole);
        since=value.cursor;
        if(!value.more) break;
      }
      const elapsed=performance.now()-started;
      assert.equal(since,whole);assert.equal(seen.size,whole);assert.equal(pages,5);
      return Math.round(elapsed*10)/10;
    },
    close(){db.close();}
  };
}

const trials={};
try {
  if(process.argv[2]) {
    const root=resolve(process.argv[2]);
    assert.equal(JSON.parse(readFileSync(join(root,'package.json'),'utf8')).version,'1.20.0');
    trials.before=prepare((await import(pathToFileURL(join(root,'src','worker.js')))).default,7);
  }
  trials.candidate=prepare(candidate);
  const out={engine:process.version,rows:whole,pages:5,runs:10};
  const names=Object.keys(trials);
  for(const name of names) {
    await trials[name].seed();
    await trials[name].read();
    out[name]={ms:[]};
  }
  for(let i=0;i<out.runs;i++) {
    for(const name of names.reverse()) out[name].ms.push(await trials[name].read());
  }
  for(const name of names) {
    const row=out[name],ms=[...row.ms].sort((a,b)=>a-b);
    row.median=Math.round((ms[4]+ms[5])*5)/10;
    row.below300=ms.filter(t=>t<300).length;
  }
  process.stdout.write(JSON.stringify(out,null,2)+'\n');
} finally {
  for(const trial of Object.values(trials))trial.close();
}
