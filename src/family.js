// Владение относится к участнику. Сессия подтверждает только его устройство.
import { isIso } from '../public/calendar.js';
export const role = me => !me.owner_id ? 'legacy' : me.owner_id === me.participant_id ? 'owner' : 'family';
export const access = me => ({ role:role(me), participantId:me.participant_id, rightsRev:me.rights_rev, proposed:me.proposed_owner || null });
export const MEMBER = `SELECT 1 FROM devices d JOIN journals j ON j.id=d.journal_id JOIN sessions s ON s.device_id=d.id
  WHERE j.id=?1 AND d.id=?2 AND s.token_hash=?3 AND s.expires_at>?4 AND s.revoked_at IS NULL`;
export const ADMIN=MEMBER+' AND (j.owner_id IS NULL OR j.owner_id=d.participant_id)';
export const OWNER=MEMBER+' AND j.owner_id=d.participant_id';
const identity=me=>[me.journal_id,me.id,me.sessionHash,Date.now()];
const checkId=s=>typeof s==='string' && /^[a-z0-9-]{1,64}$/i.test(s);

export async function overview(db,me) {
  const keys=identity(me);
  const [rights,counts,claims]=await db.batch([
    db.prepare(`SELECT d.participant_id,j.owner_id,j.proposed_owner,j.rights_rev,p.read_seq
      FROM devices d JOIN participants p ON p.journal_id=d.journal_id AND p.id=d.participant_id
      JOIN journals j ON j.id=d.journal_id WHERE d.id=?2 AND EXISTS(${MEMBER})`).bind(...keys),
    db.prepare(`SELECT count(*) n FROM family_events e JOIN participants p ON p.journal_id=e.journal_id AND p.id=?2
      WHERE e.journal_id=?1 AND e.actor<>?2 AND e.seq>p.read_seq`).bind(me.journal_id,me.participant_id),
    db.prepare('SELECT record_id AS id,day,participant_id AS participantId,name FROM family_claims WHERE journal_id=? AND EXISTS('+MEMBER+')').bind(...keys)
  ]);
  const row=rights.results[0];
  return row ? {...access(row),read:row.read_seq,unread:counts.results[0].n,claims:claims.results} : null;
}
export async function familyApi(path,method,db,me,body,kit) {
  const {json,fail,sha256,randomCode,normalizeCode,formatCode}=kit;
  const keys=identity(me), who=me.participant_id;
  if (method==='GET' && path==='/api/family') {
    const data=await overview(db,me);
    return data ? json(data) : fail(401,'session_revoked');
  }
  if (method!=='POST') return fail(405,'bad_method');
  if (path==='/api/family/transfer') {
    const target=body.participantId;
    if (role(me)!=='owner') return fail(403,'owner_required');
    if ((target!==null && (!checkId(target)||target===who)) || !Number.isInteger(body.rightsRev)) return fail(400,'bad_member');
    const changed=await db.prepare(`UPDATE journals SET proposed_owner=?5,rights_rev=rights_rev+1
      WHERE id=?1 AND rights_rev=?6 AND EXISTS(${OWNER})
      AND (?5 IS NULL OR EXISTS (SELECT 1 FROM devices d JOIN sessions s ON d.id=s.device_id
      WHERE d.journal_id=?1 AND d.participant_id=?5 AND s.revoked_at IS NULL AND s.expires_at>?4))`).bind(...keys,target,body.rightsRev).run();
    return changed.meta.changes ? json({ok:true}) : fail(409,'rights_changed');
  }
  if (path==='/api/family/accept' || path==='/api/family/activate') {
    const legacy=path.endsWith('activate');
    if (!Number.isInteger(body.rightsRev) || body.confirm!==true) return fail(400,'confirm_role');
    const previous=normalizeCode(body.key);
    if (legacy && previous.length!==20) return fail(400,'bad_code');
    const key=randomCode(20);
    const guard=legacy?'owner_id IS NULL AND recovery_hash=?8':'proposed_owner=?5 AND owner_id IS NOT NULL';
    const args=[...keys,who,body.rightsRev,await sha256(key)];
    if (legacy) args.push(await sha256(previous));
    const r=await db.prepare(`UPDATE journals SET owner_id=?5,proposed_owner=NULL,recovery_hash=?7,
      rights_rev=rights_rev+1,min_client=3 WHERE id=?1 AND rights_rev=?6 AND ${guard}
      AND EXISTS(${MEMBER})`).bind(...args).run();
    // Повтор после обрыва не выдаёт нового ключа и не меняет владельца ещё раз.
    return r.meta.changes ? json({ok:true,recoveryKey:formatCode(key)}) : fail(409,'rights_changed');
  }
  if (path==='/api/family/remove') {
    if (role(me)!=='owner') return fail(403,'owner_required');
    if (!checkId(body.participantId) || body.participantId===who) return fail(400,'bad_member');
    if (!Number.isSafeInteger(body.rightsRev)) return fail(400,'bad_member');
    // Удаление последнего устройства гасит выданные коды и незавершённые
    // подключения участника и поднимает версию прав в той же транзакции.
    const removed=await db.prepare(`DELETE FROM devices
      WHERE journal_id=?1 AND participant_id=?5 AND EXISTS(${OWNER} AND j.rights_rev=?6)
      RETURNING id`).bind(...keys,body.participantId,body.rightsRev).all();
    return removed.results.length ? json({ok:true,devices:removed.results.map(r=>r.id),rightsRev:body.rightsRev+1}) : fail(409,'rights_changed');
  }
  if (path==='/api/family/feed') {
    const pet=body.pet || null, before=body.before ?? Number.MAX_SAFE_INTEGER;
    if ((pet && !checkId(pet)) || !Number.isSafeInteger(before) || before<0) return fail(400,'bad_filter');
    const [check,result]=await db.batch([
      db.prepare(MEMBER).bind(...keys),
      db.prepare(`SELECT seq,actor,author,pet_id as pet,object_id as id,kind,action,day,happened AS at
        FROM family_events WHERE journal_id=?1 AND (?2 IS NULL OR pet_id=?2)
        AND seq<?3 AND actor<>?4 ORDER BY seq DESC LIMIT 101`).bind(me.journal_id,pet,before,who)
    ]);
    if (!check.results.length) return fail(401,'session_revoked');
    return json({items:result.results.slice(0,100),more:result.results.length>100});
  }
  if (path==='/api/family/read') {
    if (!Number.isSafeInteger(body.through)||body.through<1) return fail(400,'bad_position');
    const r=await db.prepare(`UPDATE participants SET read_seq=max(read_seq,?5)
      WHERE journal_id=?1 AND id=?6 AND EXISTS(${MEMBER})
      AND EXISTS(SELECT 1 FROM family_events WHERE journal_id=?1 AND seq=?5 AND actor<>?6)`)
      .bind(...keys,body.through,who).run();
    return r.meta.changes ? json({ok:true}) : fail(409,'bad_position');
  }
  if (path==='/api/family/claim') {
    const {id,op,day='',release}=body;
    if (!checkId(id)||!checkId(op)||(day && !isIso(day))||typeof release!=='boolean') return fail(400,'bad_claim');
    const args=[...keys,id,day,who,op];
    const guard=`EXISTS(${MEMBER}) AND NOT EXISTS(SELECT 1 FROM claim_receipts WHERE journal_id=?1 AND participant_id=?7 AND op=?8)`;
    const take=`INSERT OR IGNORE INTO family_claims(journal_id,record_id,pet_id,day,participant_id,name,op)
      SELECT ?1,?5,json_extract(r.data,'$.pet'),?6,?7,(SELECT name FROM devices WHERE id=?2),?8
      FROM items r WHERE r.journal_id=?1 AND r.kind='record' AND r.id=?5 AND r.deleted=0
        AND EXISTS(SELECT 1 FROM items p WHERE p.journal_id=?1 AND p.kind='pet' AND p.id=json_extract(r.data,'$.pet') AND p.deleted=0)
        AND coalesce(json_extract(r.data,'$.ext.cancelled'),0)=0
        AND coalesce(json_extract(r.data,'$.ext.continuedBy'),'')=''
        AND ((?6='' AND (json_extract(r.data,'$.months')>0 OR json_extract(r.data,'$.repDays')>0 OR coalesce(json_extract(r.data,'$.nextDate'),'')<>''))
          OR (?6<>'' AND json_extract(r.data,'$.type')='course' AND coalesce(json_extract(r.data,'$.stopped'),'')=''
            AND ?6>=json_extract(r.data,'$.date') AND julianday(?6)<julianday(json_extract(r.data,'$.date'))+json_extract(r.data,'$.days')
            AND coalesce(json_extract(r.data,'$.marks."'||?6||'"'),0)<json_extract(r.data,'$.perDay')))
        AND NOT EXISTS(SELECT 1 FROM items z WHERE z.journal_id=?1 AND z.kind='record' AND z.deleted=0
          AND json_extract(z.data,'$.sourceId')=?5 AND (coalesce(json_array_length(z.data,'$.ext.corrections'),0)<coalesce(json_array_length(z.data,'$.events'),1)))
        AND ${guard}`;
    const drop=`DELETE FROM family_claims WHERE journal_id=?1 AND record_id=?5 AND day=?6 AND participant_id=?7 AND ${guard}`;
    const [check,write,,last]=await db.batch([
      db.prepare(MEMBER).bind(...keys),
      db.prepare(release?drop:take).bind(...args),
      db.prepare(`INSERT OR IGNORE INTO claim_receipts(journal_id,participant_id,op) SELECT ?1,?5,?6 WHERE EXISTS(${MEMBER})`).bind(...keys,who,op),
      db.prepare('SELECT name,participant_id as participantId FROM family_claims WHERE journal_id=? AND record_id=? AND day=?').bind(me.journal_id,id,day)
    ]);
    if (!check.results.length) return fail(401,'session_revoked');
    return json({changed:!!write.meta.changes,holder:last.results[0]||null});
  }
  return fail(404,'unknown');
}
