import assert from 'node:assert/strict';
import worker from '../src/worker.js';
import { localDB, seedEarlierFamily, finishMigrations } from './local-db.mjs';
import { createHash } from 'node:crypto';

async function fixture(t,legacy=false) {
  const {db,DB}=localDB({through:legacy?7:Infinity});
  t.after(()=>db.close());
  const api=async(user,path,body,method=body?'POST':'GET',modern=true)=>{
    const origin='https://journal.test';
    const headers={origin,...(modern?{'x-hvostik-client':'3'}:{})};
    if (user) Object.assign(headers,{cookie:user.cookie,'x-hvostik-device':user.deviceId});
    const r=await worker.fetch(new Request(origin+'/api/'+path,{method,headers,body:body&&JSON.stringify(body)}),{DB});
    const out=await r.json();
    if (r.headers.has('set-cookie')) out.cookie=r.headers.get('set-cookie').split(';')[0];
    return {status:r.status,...out};
  };
  if (legacy) {
    const {a,b}=seedEarlierFamily(db);
    const key='A'.repeat(20);
    db.prepare('UPDATE journals SET recovery_hash=?').run(createHash('sha256').update(key).digest('hex'));
    assert.equal((await api(null,'health')).status,503);
    assert.equal((await api(b,'recovery',{})).status,503);
    finishMigrations(db,7);
    return {a,b,api,db,key};
  }
  const a=await api(null,'journal',{name:'Участник'});
  const device=async(same=false)=>{
    const {code}=await api(a,'invites',{sameParticipant:same});
    const b=await api(null,'join',{code,name:'Участник'});
    assert.equal((await api(b,'session')).status,200);
    return b;
  };
  const b=await device();
  return {api,db,DB,a,b,device};
}
const change=(kind,data,op=data.id,base=0)=>({kind,id:data.id,base,ts:123,data,op});
const pet=change('pet',{id:'cat',name:'Кошка'});
const record=change('record',{id:'groom',pet:'cat',type:'groom',title:'Уход',date:'2026-10-10',repDays:10});
const packet=(...changes)=>({since:0,protocol:2,changes});
export {fixture,change,pet,record,packet};
