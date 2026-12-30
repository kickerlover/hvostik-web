// Доставку по часам считаем отдельно от сводки. Идентификатор приёма —
// журнал, курс, день и позиция. Принятая или неопределённая попытка
// закрывает этот приём на устройстве даже после смены адреса подписки.
import {actionsFor,dayState} from '../public/journal.js';
import {wall} from '../public/clock.js';

const MINUTE=60000, transient=new Set([429,500,502,503,504]);
const active=`FROM timed_slots t JOIN journals j ON j.id=t.journal_id
  JOIN items i ON i.journal_id=t.journal_id AND i.id=t.record_id AND i.kind='record' AND i.deleted=0
  JOIN items p ON p.journal_id=i.journal_id AND p.kind='pet' AND p.id=json_extract(i.data,'$.pet') AND p.deleted=0
  JOIN devices d ON d.journal_id=j.id AND d.timed_push=1
  JOIN push_subs s ON s.journal_id=j.id AND s.device_id=d.id`;
const allowed=`EXISTS(SELECT 1 FROM sessions WHERE device_id=d.id AND revoked_at IS NULL AND expires_at>?1)`;

export function nextAttempt(now,due,last) {
  const age=(now-due)/MINUTE;
  if (age<0 || age>=20) return 0;
  if (!last?.attempt) return age<=5 ? 1:0;
  if (last.status!=='retryable' || last.cancelled_at!=null || last.tried_at>=now || last.due!==due) return 0;
  if (last.attempt===1 && age>=5 && age<10) return 2;
  if (last.attempt===2 && age>=15) return 3;
  return 0;
}
function outcome(code,n) {
  if (!Number.isInteger(code)||code<200||code>599) return 'unknown';
  if (code<300) return 'accepted';
  if (code===404||code===410) return 'expired';
  if (transient.has(code) && n<3) return 'retryable';
  return 'failed';
}
function alertFor(c,slot,pet,hide) {
  // В одной минуте могут быть разные дела. От повторов защищает квитанция попытки.
  const tag='hvostik-time-'+crypto.randomUUID();
  if (hide) return {title:'Напоминание',body:'Подробности в приложении.',tag};
  return {title:pet,body:c.title+' · '+slot.time+' · '+slot.zone,tag,petId:c.pet};
}
async function attempt(db,env,r,now,deliver) {
  const {journal_id:j,device_id:d,record_id:id,day,position,due,revision}=r;
  const key=[j,d,id,day,position];
  const last=await db.prepare(`SELECT due,attempt,status,tried_at,cancelled_at FROM timed_attempts
    WHERE journal_id=? AND device_id=? AND record_id=? AND day=? AND position=? ORDER BY attempt DESC LIMIT 1`).bind(...key).first();
  const at=now?.getTime()??Date.now();
  const n=nextAttempt(at,due,last);
  if (!n) return;
  const c=JSON.parse(r.record);
  const state=dayState(actionsFor(c).filter(e=>e.day===day));
  const plan=c.ext.slots, index=plan.findIndex(x=>x.day===day && x.position===position && x.at===due);
  if (index<0 || c.stopped || state.review || state.groups.some(g=>g[0].slot===position)
    || state.count>=c.perDay || plan[index+1]?.at<=at || wall(at,c.ext.zone).slice(0,10)!==day) {
    if (last) await db.prepare(`UPDATE timed_attempts SET cancelled_at=? WHERE journal_id=? AND device_id=? AND record_id=?
      AND day=? AND position=? AND attempt=? AND status='retryable' AND cancelled_at IS NULL`).bind(at,...key,last.attempt).run();
    return;
  }
  // Перед внешним вызовом ставим «нет подтверждения». Только одна из
  // конкурирующих проверок получает запись. Ревизия и права сверяются в SQL.
  const claim=await db.prepare(`INSERT OR IGNORE INTO timed_attempts
    (journal_id,device_id,record_id,day,position,due,attempt,revision,tried_at,status)
    SELECT ?2,?3,?4,?5,?6,?7,?8,?9,?1,'unknown' ${active}
    WHERE ${allowed} AND j.id=?2 AND d.id=?3 AND t.record_id=?4 AND t.day=?5 AND t.position=?6 AND t.due=?7 AND j.rev=?9
      AND s.endpoint=?10 AND s.generation=?11 AND d.hide_details=?12 AND s.auth=?13 AND s.p256dh=?14
      AND (?8=1 OR EXISTS(SELECT 1 FROM timed_attempts a WHERE a.journal_id=?2 AND a.device_id=?3 AND a.record_id=?4
        AND a.day=?5 AND a.position=?6 AND a.attempt=?8-1 AND a.due=?7 AND a.status='retryable' AND a.cancelled_at IS NULL))`)
    .bind(at,...key,due,n,revision,r.endpoint,r.generation,r.hide_details,r.auth,r.p256dh).run();
  if (!claim.meta.changes) return;
  const sub={endpoint:r.endpoint,p256dh:r.p256dh,auth:r.auth,device_id:d,journal_id:j,generation:r.generation};
  const code=await deliver(sub,alertFor(c,plan[index],r.pet,!!r.hide_details),env);
  const status=outcome(code,n);
  if (status==='unknown') return;
  const updates=[db.prepare(`UPDATE timed_attempts SET status=? WHERE journal_id=? AND device_id=? AND record_id=?
    AND day=? AND position=? AND attempt=? AND revision=? AND tried_at=? AND status='unknown'`).bind(status,...key,n,revision,at)];
  if (status==='expired') updates.push(db.prepare(`DELETE FROM push_subs WHERE journal_id=? AND device_id=?
     AND endpoint=? AND generation=? AND p256dh=? AND auth=?`).bind(j,d,r.endpoint,r.generation,r.p256dh,r.auth));
  await db.batch(updates);
}
export async function sendTimed(env,now,deliver) {
  const db=env.DB, at=now?.getTime()??Date.now();
  // Индекс обновляется вместе с записью независимо от доставки сводки.
  // Используем его с актуальной ревизией даже после отметки помощника.
  let after=[-1,'','','',0,''];
  let failures=0;
  for (;;) {
    const {results}=await db.prepare(`SELECT t.*,j.rev revision,d.id device_id,d.hide_details,
      s.endpoint,s.generation,s.p256dh,s.auth,i.data record,json_extract(p.data,'$.name') pet
      ${active} WHERE t.due>?2 AND t.due<=?1 AND ${allowed}
      AND (t.due,t.journal_id,t.record_id,t.day,t.position,d.id)>(?3,?4,?5,?6,?7,?8)
      ORDER BY t.due,t.journal_id,t.record_id,t.day,t.position,d.id LIMIT 16`)
      .bind(at,at-20*MINUTE,...after).all();
    for (const r of results) {
      try {await attempt(db,env,r,now,deliver);} catch {failures++;}
      after=[r.due,r.journal_id,r.record_id,r.day,r.position,r.device_id];
    }
    if (results.length<16) break;
  }
  return {failures};
}
export function timedHistory(db,id,own) {
  return db.prepare(`SELECT a.device_id deviceId,d.name deviceName,a.record_id recordId,a.day,a.position,a.due,
    a.attempt,a.revision,a.tried_at triedAt,a.status,a.cancelled_at cancelledAt FROM timed_attempts a
    LEFT JOIN devices d ON d.id=a.device_id AND d.journal_id=a.journal_id
    WHERE a.journal_id=? ORDER BY (a.device_id=?) DESC,a.tried_at DESC,a.attempt DESC LIMIT 181`).bind(id,own);
}
export async function separateDaily(db,s,items,at) {
  if (!s.timed_push || !items.some(x=>x.courseId)) return items;
  const {results}=await db.prepare(`SELECT t.record_id,i.data FROM timed_slots t JOIN items i
    ON i.kind='record' AND i.deleted=0 AND i.id=t.record_id AND i.journal_id=t.journal_id
    WHERE t.journal_id=? AND t.due<=? AND t.due>?`).bind(s.journal_id,at,at-5*MINUTE).all();
  const keys=new Set(results.filter(r=>{
    const c=JSON.parse(r.data);
    const slot=c.ext.slots.find(x=>x.at<=at&&x.at>at-5*MINUTE);
    if (!slot) return false;
    const state=dayState(actionsFor(c).filter(e=>e.day===slot.day));
    return !state.review && !state.groups.some(g=>g[0].slot===slot.position);
  }).map(r=>r.record_id));
  return items.filter(it=>!keys.has(it.courseId));
}
