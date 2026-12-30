-- Сигналы по часам включают на конкретном устройстве отдельно.
ALTER TABLE devices ADD COLUMN timed_push INTEGER NOT NULL DEFAULT 0 CHECK(timed_push IN (0,1));

-- Указатель по моменту строится только из подтверждённых записей и
-- обновляется в их транзакции. Не содержит текста, подписок и документов.
CREATE TABLE timed_slots(
  journal_id TEXT NOT NULL, record_id TEXT NOT NULL, day TEXT NOT NULL,
  position INTEGER NOT NULL, due INTEGER NOT NULL,
  PRIMARY KEY(journal_id,record_id,day,position)
) WITHOUT ROWID;
CREATE INDEX timed_due ON timed_slots(due);
CREATE TABLE timed_attempts(
  journal_id TEXT NOT NULL, device_id TEXT NOT NULL, record_id TEXT NOT NULL,
  day TEXT NOT NULL, position INTEGER NOT NULL, due INTEGER NOT NULL,
  attempt INTEGER NOT NULL CHECK(attempt BETWEEN 1 AND 3), revision INTEGER NOT NULL,
  tried_at INTEGER NOT NULL, status TEXT NOT NULL, cancelled_at INTEGER,
  PRIMARY KEY(journal_id,device_id,record_id,day,position,attempt)
) WITHOUT ROWID;
CREATE INDEX timed_history ON timed_attempts(journal_id,tried_at DESC);
CREATE INDEX timed_keep ON timed_attempts(tried_at);
CREATE TRIGGER timing_added AFTER INSERT ON items WHEN NEW.kind='record'
BEGIN
  INSERT INTO timed_slots (journal_id,record_id,day,position,due)
  SELECT NEW.journal_id,NEW.id,json_extract(value,'$.day'),json_extract(value,'$.position'),json_extract(value,'$.at')
  FROM json_each(NEW.data,'$.ext.slots')
  WHERE NEW.deleted=0 AND json_extract(NEW.data,'$.type')='course' AND coalesce(json_extract(NEW.data,'$.stopped'),'')='';
  -- Перенос срока сохраняет исполнителя. Закрытое, отменённое или
  -- исключённое из периода дело больше никому не поручено.
  DELETE FROM family_claims WHERE journal_id=NEW.journal_id AND record_id=NEW.id AND (
    (day<>'' AND (json_extract(NEW.data,'$.type')<>'course'
      OR day<json_extract(NEW.data,'$.date')
      OR julianday(day)>=julianday(json_extract(NEW.data,'$.date'))+json_extract(NEW.data,'$.days')
      OR coalesce(json_extract(NEW.data,'$.marks."'||day||'"'),0)>=json_extract(NEW.data,'$.perDay')))
    OR (day='' AND (coalesce(json_extract(NEW.data,'$.ext.continuedBy'),'')<>''
      OR (coalesce(json_extract(NEW.data,'$.months'),0)<=0 AND coalesce(json_extract(NEW.data,'$.repDays'),0)<=0
        AND coalesce(json_extract(NEW.data,'$.nextDate'),'')='')))
  );
END;
CREATE TRIGGER timing_changed AFTER UPDATE OF rev ON items WHEN NEW.kind='record'
BEGIN
  DELETE FROM timed_slots WHERE journal_id=NEW.journal_id AND record_id=NEW.id;
  INSERT INTO timed_slots (journal_id,record_id,day,position,due)
  SELECT NEW.journal_id,NEW.id,json_extract(value,'$.day'),json_extract(value,'$.position'),json_extract(value,'$.at')
  FROM json_each(NEW.data,'$.ext.slots')
  WHERE NEW.deleted=0 AND json_extract(NEW.data,'$.type')='course' AND coalesce(json_extract(NEW.data,'$.stopped'),'')='';
  -- Перенос срока сохраняет исполнителя. Закрытое, отменённое или
  -- исключённое из периода дело больше никому не поручено.
  DELETE FROM family_claims WHERE journal_id=NEW.journal_id AND record_id=NEW.id AND (
    (day<>'' AND (json_extract(NEW.data,'$.type')<>'course'
      OR day<json_extract(NEW.data,'$.date')
      OR julianday(day)>=julianday(json_extract(NEW.data,'$.date'))+json_extract(NEW.data,'$.days')
      OR coalesce(json_extract(NEW.data,'$.marks."'||day||'"'),0)>=json_extract(NEW.data,'$.perDay')))
    OR (day='' AND (coalesce(json_extract(NEW.data,'$.ext.continuedBy'),'')<>''
      OR (coalesce(json_extract(NEW.data,'$.months'),0)<=0 AND coalesce(json_extract(NEW.data,'$.repDays'),0)<=0
        AND coalesce(json_extract(NEW.data,'$.nextDate'),'')='')))
  );
  UPDATE timed_attempts SET cancelled_at=unixepoch()*1000
    WHERE journal_id=NEW.journal_id AND record_id=NEW.id AND status='retryable' AND cancelled_at IS NULL
    AND NOT EXISTS(SELECT 1 FROM timed_slots t WHERE t.journal_id=NEW.journal_id AND t.record_id=NEW.id
      AND t.day=timed_attempts.day AND t.position=timed_attempts.position AND t.due=timed_attempts.due);
END;
CREATE TRIGGER timing_device AFTER DELETE ON push_subs
WHEN NOT EXISTS(SELECT 1 FROM push_subs WHERE device_id=OLD.device_id AND journal_id=OLD.journal_id)
BEGIN
  UPDATE devices SET timed_push=0 WHERE id=OLD.device_id AND journal_id=OLD.journal_id;
END;
CREATE TRIGGER timing_delete AFTER DELETE ON journals
BEGIN
  DELETE FROM timed_slots WHERE journal_id=OLD.id;
  DELETE FROM timed_attempts WHERE journal_id=OLD.id;
END;
CREATE TRIGGER timing_deleted_item AFTER DELETE ON items WHEN OLD.kind='record'
BEGIN
  DELETE FROM timed_slots WHERE journal_id=OLD.journal_id AND record_id=OLD.id;
END;
INSERT INTO timed_slots(journal_id,record_id,day,position,due)
SELECT i.journal_id,i.id,json_extract(e.value,'$.day'),json_extract(e.value,'$.position'),json_extract(e.value,'$.at')
FROM items i,json_each(i.data,'$.ext.slots') e
WHERE i.deleted=0 AND i.kind='record' AND json_extract(i.data,'$.type')='course'
  AND coalesce(json_extract(i.data,'$.stopped'),'')='';
