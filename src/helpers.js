// Изолированный вход помощника не создаёт строку в devices или sessions.
// Разрешение одноразовое, серверное время проверяется и при чтении, и при записи.
import { OWNER } from './family.js';
import { validZone } from '../public/details.js';
import { wall } from '../public/clock.js';
import { dueDate,iso,isUndone,liveDone,parseIso,pendingRecords } from '../public/calendar.js';
import { actionsFor,completionId,courseAction,dayState,slotAction,validEvents } from '../public/journal.js';

const DAY=86400000;
const id=v=>typeof v==='string' && /^[a-zA-Z0-9-]{1,64}$/.test(v);
const text=(v,n)=>typeof v==='string' && v.length<=n;
const tokenName='__Host-hvostik-helper';
const tokenCookie=(value,seconds)=>tokenName+'='+value+'; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age='+seconds;
const active='g.starts<=?3 AND g.ends>?3 AND g.revoked_at IS NULL AND g.session_hash=?2 AND g.id=?1';
const narrow=state=>({pet:state.pet.name,instruction:state.grant.instruction,name:state.grant.name,
  starts:state.grant.starts,ends:state.grant.ends,zone:state.grant.zone,serverNow:state.now,
  tasks:state.tasks.map(({row,done,undo,slots,waiting,day,count})=>({id:row.id,title:row.title,done,undo,slots,waiting,count,
    total:count!==undefined?row.perDay:undefined,zone:count!==undefined?(row.ext?.zone||state.grant.zone):undefined,
    due:count===undefined?iso(dueDate(parseIso(row.date),row,parseIso(day))):undefined}))});

async function fetchTasks(db,grant,hash,preview=false) {
  const now=Date.now(), keys=JSON.parse(grant.tasks);
  const [rights,petRecord,events,marks]=await db.batch([
    preview?db.prepare(OWNER).bind(grant.journal_id,grant.ownerDevice,grant.ownerSession,now):
      db.prepare(`SELECT 1 FROM helper_grants g WHERE ${active}`).bind(grant.id,hash,now),
    db.prepare(`SELECT json_extract(data,'$.name') AS name FROM items WHERE journal_id=? AND kind='pet' AND deleted=0 AND id=?`).bind(grant.journal_id,grant.pet_id),
    db.prepare(`SELECT id,data,rev FROM items WHERE journal_id=? AND kind='record' AND deleted=0 AND json_extract(data,'$.pet')=? AND
      (id IN (SELECT value FROM json_each(?3)) OR json_extract(data,'$.sourceId') IN (SELECT value FROM json_each(?3)))`)
      .bind(grant.journal_id,grant.pet_id,grant.tasks),
    db.prepare('SELECT op,record_id,item_id,stamp,kind FROM helper_actions WHERE grant_id=? ORDER BY rev DESC LIMIT 300').bind(grant.id)
  ]);
  if (!rights.results.length || !petRecord.results[0]) return null;
  const pet={id:grant.pet_id,name:petRecord.results[0].name};
  const revs=new Map(events.results.map(e=>[e.id,e.rev]));
  const rows=events.results.map(e=>JSON.parse(e.data));
  const open=new Set(pendingRecords({pets:[pet],records:rows}).map(r=>r.id));
  const tasks=[];
  for(const key of keys) {
    const row=rows.find(r=>r.id===key);
    if (!row || row.type==='visit' || isUndone(row) || row.ext?.planned || row.ext?.continuedBy || row.ext?.cancelled) continue;
    const day=wall(now,row.ext?.zone||grant.zone).slice(0,10);
    const last=marks.results.find(m=>m.record_id===key);
    const child=rows.find(r=>r.sourceId===key);
    let waiting=false,done=false,undo=false,slots,count;
    if (row.type==='course') {
      if (row.stopped) continue;
      const n=(Date.parse(day)-Date.parse(row.date))/DAY;
      waiting=n<0||n>=row.days;
      const s=dayState(actionsFor(row).filter(e=>e.day===day));
      if (s.review) waiting=true;
      count=s.count;
      done=count>=row.perDay;
      undo=!!last && last.kind==='take' && s.groups.some(g=>g.length===1 && g[0].id===last.op);
      slots=row.ext?.slots?.filter(s=>s.day===day).map(x=>({time:x.time,position:x.position,done:s.groups.some(g=>g[0].slot===x.position)}));
      if (!slots?.length) slots=undefined;
    } else {
      if (!open.has(key) && !child) continue;
      done=!!child && !isUndone(child);
      undo=done && last?.kind==='take' && liveDone(child).length===1 && liveDone(child)[0].id===last.op;
    }
    tasks.push({row,day,child,done,undo,waiting,slots,last,count});
  }
  return {grant,pet,tasks,now,revs};
}

export async function grantsApi(method,db,me,body,kit) {
  const {json,fail,sha256,randomCode,formatCode}=kit;
  if (!me.owner_id || me.owner_id!==me.participant_id) return fail(403,'owner_required');
  const now=Date.now(), args=[me.journal_id,me.id,me.sessionHash,now];
  if (method==='GET') {
    const rows=await db.prepare(`SELECT id,name,starts,ends,zone,pet_id AS pet,session_hash IS NOT NULL AS connected
      FROM helper_grants WHERE journal_id=?1 AND ends>?4 AND revoked_at IS NULL AND EXISTS(${OWNER}) ORDER BY ends`).bind(...args).all();
    return json({grants:rows.results});
  }
  if (method==='DELETE') {
    if (!id(body.id)) return fail(400,'bad_grant');
    const r=await db.prepare(`UPDATE helper_grants SET revoked_at=?4,code_hash=NULL,session_hash=NULL WHERE id=?5 AND journal_id=?1 AND EXISTS(${OWNER})`).bind(...args,body.id).run();
    return r.meta.changes?json({ok:true}):fail(404,'unknown_grant');
  }
  const {pet,tasks,starts,ends,zone,instruction,name}=body;
  if (method!=='POST' || !id(pet) || !Array.isArray(tasks) || !tasks.length || tasks.length>40 || !tasks.every(id)
      || new Set(tasks).size!==tasks.length || !Number.isSafeInteger(starts)|| !Number.isSafeInteger(ends) || starts>=ends
      || ends<=now || starts>=now+7*DAY || ends>8640000000000000 || !validZone(zone)
      || !text(instruction,300)||!text(name,30)||!name.trim()) return fail(400,'bad_grant');
  const grant={id:crypto.randomUUID(),journal_id:me.journal_id,pet_id:pet,tasks:JSON.stringify(tasks),instruction,name,starts,ends,zone,
    ownerDevice:me.id,ownerSession:me.sessionHash};
  const state=await fetchTasks(db,grant,'',true);
  if (!state || state.tasks.length!==tasks.length || state.tasks.some(t=>t.done && t.row.type!=='course')) return fail(409,'tasks_changed');
  if (body.preview===true) return json(narrow(state));
  const code=randomCode(16), expires=Math.min(ends,now+7*DAY);
  const result=await db.prepare(`INSERT INTO helper_grants(journal_id,id,code_hash,pet_id,tasks,instruction,name,starts,ends,zone,expires,created_by)
    SELECT ?1,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?2 WHERE EXISTS(${OWNER})
    AND (SELECT count(*) FROM helper_grants WHERE journal_id=?1 AND ends>?4 AND revoked_at IS NULL)<40`)
    .bind(...args,grant.id,await sha256(code),pet,grant.tasks,instruction,name,starts,ends,zone,expires).run();
  return result.meta.changes?json({id:grant.id,code:formatCode(code),expires}):fail(409,'rights_changed');
}

async function applyHelper(db,state,task,hash,body) {
  const {grant,revs}=state, {row,day,child,last}=task;
  const {op,kind,position}=body;
  const prior=await db.prepare('SELECT kind,record_id FROM helper_actions WHERE grant_id=? AND op=?').bind(grant.id,op).first();
  if (prior) return prior.kind===kind && prior.record_id===row.id;
  const now=Date.now(), by=grant.name;
  if ((body.expected!==undefined && task.count!==body.expected) || task.waiting || (kind==='take'?task.done:!task.undo)) return false;
  let dest;
  if (row.type==='course') {
    dest=structuredClone(row);
    if (dest.ext?.slots?.some(s=>s.day===day)) {
      const slot=kind==='undo'?actionsFor(dest).find(e=>e.id===last.op)?.slot:position;
      if (!slotAction(dest,kind,day,slot,by,op,now)) return false;
    } else {
      const group=dayState(actionsFor(row).filter(e=>e.day===day)).groups.at(-1);
      if (kind==='undo' && group?.[0].id!==last.op) return false;
      if (!courseAction(dest,kind,day,by,op,now)) return false;
    }
  } else if (kind==='take') {
    const target=await completionId(row.id);
    if (child && child.id!==target) return false;
    dest={id:target,pet:row.pet,type:row.type,sourceId:row.id,title:row.title,date:day,by,created:now,
      note:row.note||'',months:row.months||0,repDays:row.repDays||0,season:row.season||'',snooze:null,
      events:[...(child?.events||[]),{id:op,day,by,at:now,kind:'done'}]};
    if (row.ext?.seriesId || child?.ext) dest.ext={...child?.ext,...(row.ext?.seriesId?{seriesId:row.ext.seriesId}:{})};
  } else {
    dest=structuredClone(child);
    dest.ext={...dest.ext,corrections:[...(dest.ext?.corrections||[]),{id:op,ref:last.op,at:now,by}]};
  }
  dest.ts=now;
  const data=JSON.stringify(dest);
  if (!validEvents(dest.events,row.type==='course') || new TextEncoder().encode(data).length>480000) return false;
  const args=[grant.id,hash,Date.now(),op,grant.journal_id,row.id,dest.id,kind,revs.get(row.id),revs.get(dest.id)||0,grant.pet_id];
  // При одновременной правке данные и квитанция меняются в одном batch либо не меняются вообще.
  const gate=`EXISTS(SELECT 1 FROM helper_actions h JOIN journals j ON j.id=h.journal_id
    WHERE h.grant_id=?1 AND h.op=?2 AND h.journal_id=?3 AND h.rev=j.rev+1)`;
  const [,receipt]=await db.batch([
    db.prepare(`UPDATE journals SET actor_id=?1,actor_name=?4 WHERE id=?5 AND EXISTS(SELECT 1 FROM helper_grants g WHERE ${active})`)
      .bind(grant.id,hash,args[2],by,grant.journal_id),
    db.prepare(`INSERT OR IGNORE INTO helper_actions(journal_id,grant_id,op,record_id,item_id,stamp,kind,rev)
      SELECT ?5,?1,?4,?6,?7,?3,?8,j.rev+1 FROM journals j JOIN helper_grants g ON g.journal_id=j.id
      WHERE j.id=?5 AND ${active}
        AND EXISTS(SELECT 1 FROM items WHERE journal_id=?5 AND kind='pet' AND id=?11 AND deleted=0)
        AND EXISTS(SELECT 1 FROM items WHERE journal_id=?5 AND kind='record' AND id=?6 AND rev=?9 AND deleted=0)
        AND coalesce((SELECT rev FROM items WHERE journal_id=?5 AND kind='record' AND id=?7),0)=?10
        AND (?10>0 OR (SELECT count(*) FROM items WHERE journal_id=?5 AND deleted=0)<5000)`).bind(...args),
    db.prepare(`INSERT INTO items(journal_id,kind,id,data,deleted,ts,rev,op)
      SELECT ?3,'record',?4,?5,0,?6,rev+1,?2 FROM journals WHERE id=?3 AND ${gate}
      ON CONFLICT(journal_id,kind,id) DO UPDATE SET data=excluded.data,ts=excluded.ts,rev=excluded.rev,op=excluded.op`)
      .bind(grant.id,op,grant.journal_id,dest.id,data,now),
    db.prepare(`UPDATE journals SET rev=rev+1,sync_protocol=2,min_client=3 WHERE id=?3 AND ${gate}`)
      .bind(grant.id,op,grant.journal_id)
  ]);
  return !!receipt.meta.changes;
}

export async function helperApi(path,method,db,req,body,kit) {
  const {json,fail,sha256,randomToken,normalizeCode}=kit;
  const now=Date.now(), value=(req.headers.get('cookie')||'').split(';').map(s=>s.trim()).find(s=>s.startsWith(tokenName+'='))?.slice(tokenName.length+1);
  if (path==='/api/helper/enter' && method==='POST') {
    const token=randomToken(),code=normalizeCode(body.code);
    if (code.length!==16) return fail(403,'not_available');
    const changed=await db.prepare(`UPDATE helper_grants SET code_hash=NULL,session_hash=?1
      WHERE code_hash=?2 AND starts<=?3 AND ends>?3 AND expires>?3 AND revoked_at IS NULL RETURNING ends`)
      .bind(await sha256(token),await sha256(code),now).all();
    const row=changed.results[0];
    if (!row) return fail(403,'not_available');
    const res=json({ok:true});
    res.headers.set('set-cookie',tokenCookie(token,Math.ceil((row.ends-now)/1000)));
    return res;
  }
  if (!value) return fail(401,'not_available');
  const hash=await sha256(value);
  if (path==='/api/helper/leave' && method==='POST') {
    await db.prepare('UPDATE helper_grants SET session_hash=NULL,revoked_at=? WHERE session_hash=?').bind(now,hash).run();
    const response=json({ok:true}); response.headers.set('set-cookie',tokenCookie('',0));return response;
  }
  const grant=await db.prepare('SELECT * FROM helper_grants WHERE session_hash=? AND starts<=? AND ends>? AND revoked_at IS NULL').bind(hash,now,now).first();
  if (!grant) return fail(401,'not_available');
  const state=await fetchTasks(db,grant,hash);
  if (!state) return fail(401,'not_available');
  if (path==='/api/helper/tasks' && method==='GET') return json(narrow(state));
  if (path==='/api/helper/mark' && method==='POST' && id(body.id) && id(body.op) && ['take','undo'].includes(body.kind)) {
    const task=state.tasks.find(t=>t.row.id===body.id);
    if (!task || !await applyHelper(db,state,task,hash,body)) return fail(409,'task_changed');
    return json({ok:true});
  }
  if (path==='/api/helper/receipt' && method==='POST' && id(body.op)) {
    const result=await db.prepare(`SELECT 1 FROM helper_actions h JOIN helper_grants g ON g.id=h.grant_id WHERE ${active} AND h.op=?4`)
      .bind(grant.id,hash,now,body.op).first();
    return json({applied:!!result});
  }
  return fail(403,'not_available');
}
