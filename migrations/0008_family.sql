-- Явный переход для ранее созданных семей. Отсутствие owner_id означает
-- прежние равные права. Никакого назначения по имени или порядку входа.
ALTER TABLE journals ADD COLUMN owner_id TEXT;
ALTER TABLE journals ADD COLUMN proposed_owner TEXT;
ALTER TABLE journals ADD COLUMN rights_rev INTEGER NOT NULL DEFAULT 0;
ALTER TABLE journals ADD COLUMN actor_id TEXT;
ALTER TABLE journals ADD COLUMN actor_name TEXT;
ALTER TABLE journals ADD COLUMN min_client INTEGER NOT NULL DEFAULT 0;
ALTER TABLE devices ADD COLUMN participant_id TEXT;
ALTER TABLE invites ADD COLUMN participant_id TEXT;
ALTER TABLE pending_joins ADD COLUMN participant_id TEXT;
UPDATE devices SET participant_id=id;
CREATE INDEX participant_devices ON devices(journal_id,participant_id);
CREATE TABLE participants (
  journal_id TEXT NOT NULL, id TEXT NOT NULL, created_at INTEGER NOT NULL,
  read_seq INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY(journal_id,id)
) WITHOUT ROWID;
INSERT INTO participants(journal_id,id,created_at) SELECT journal_id,id,created_at FROM devices;
CREATE TRIGGER assign_participant AFTER INSERT ON devices
BEGIN
  UPDATE devices SET participant_id=coalesce(NEW.participant_id,NEW.id) WHERE id=NEW.id;
  INSERT OR IGNORE INTO participants (journal_id,id,created_at)
    VALUES(NEW.journal_id,coalesce(NEW.participant_id,NEW.id),NEW.created_at);
END;
CREATE TABLE helper_grants (
  journal_id TEXT NOT NULL, id TEXT PRIMARY KEY, code_hash TEXT UNIQUE, session_hash TEXT UNIQUE,
  pet_id TEXT NOT NULL, tasks TEXT NOT NULL, instruction TEXT NOT NULL, name TEXT NOT NULL,
  starts INTEGER NOT NULL, ends INTEGER NOT NULL, zone TEXT NOT NULL, expires INTEGER NOT NULL,
  revoked_at INTEGER, created_by TEXT NOT NULL, CHECK (ends>starts AND expires<=ends)
);
CREATE INDEX grants_journal ON helper_grants(journal_id,ends);
CREATE TABLE helper_actions (
  journal_id TEXT NOT NULL, grant_id TEXT NOT NULL, op TEXT NOT NULL, record_id TEXT NOT NULL,
  item_id TEXT NOT NULL, stamp INTEGER NOT NULL, kind TEXT NOT NULL, rev INTEGER NOT NULL,
  PRIMARY KEY(grant_id,op)
) WITHOUT ROWID;
CREATE TABLE family_claims (
  journal_id TEXT NOT NULL, record_id TEXT NOT NULL, pet_id TEXT NOT NULL,
  day TEXT NOT NULL DEFAULT '', participant_id TEXT NOT NULL, name TEXT NOT NULL, op TEXT NOT NULL,
  PRIMARY KEY(journal_id,record_id,day)
) WITHOUT ROWID;
CREATE TABLE claim_receipts (
  journal_id TEXT NOT NULL, participant_id TEXT NOT NULL, op TEXT NOT NULL,
  PRIMARY KEY(journal_id,participant_id,op)
) WITHOUT ROWID;
CREATE TABLE family_events (
  seq INTEGER PRIMARY KEY AUTOINCREMENT, journal_id TEXT NOT NULL, event_id TEXT NOT NULL,
  actor TEXT NOT NULL, author TEXT, pet_id TEXT, object_id TEXT NOT NULL, kind TEXT NOT NULL,
  action TEXT NOT NULL, day TEXT, happened INTEGER NOT NULL,
  UNIQUE(journal_id,event_id)
);
CREATE INDEX events_by_family ON family_events(journal_id,seq);
CREATE INDEX events_by_pet ON family_events(journal_id,pet_id,seq);

CREATE TRIGGER family_events_add AFTER INSERT ON items
BEGIN
  INSERT OR IGNORE INTO family_events (journal_id, event_id, actor, author, pet_id, object_id, kind, action, day, happened)
    SELECT NEW.journal_id, 'rev-' || NEW.rev, j.actor_id, j.actor_name,
      CASE WHEN NEW.kind='pet' THEN NEW.id ELSE coalesce(json_extract(NEW.data,'$.pet'),NULL) END,
      NEW.id, NEW.kind, CASE WHEN NEW.deleted=1 THEN 'delete' ELSE 'add' END,
      json_extract(NEW.data,'$.date'), NEW.ts FROM journals j
      WHERE j.id=NEW.journal_id AND j.actor_id IS NOT NULL AND (NEW.deleted=1 OR NOT EXISTS (
        SELECT 1 FROM json_each(json_extract(NEW.data,'$.events')) e
        WHERE NOT EXISTS (SELECT 1 FROM family_events z WHERE z.journal_id=j.id AND z.event_id=NEW.id||'-event-'||json_extract(e.value,'$.id'))
        UNION ALL
        SELECT 1 FROM json_each(json_extract(NEW.data,'$.ext.moves')) m
        WHERE NOT EXISTS (SELECT 1 FROM family_events z WHERE z.journal_id=j.id AND z.event_id=NEW.id||'-move-'||json_extract(m.value,'$.id'))
        UNION ALL
        SELECT 1 FROM json_each(json_extract(NEW.data,'$.ext.corrections')) c
        WHERE NOT EXISTS (SELECT 1 FROM family_events z WHERE z.journal_id=j.id AND z.event_id=NEW.id||'-correction-'||json_extract(c.value,'$.id'))
      ));
  INSERT OR IGNORE INTO family_events (journal_id,event_id,actor,author,pet_id,object_id,kind,action,day,happened)
    SELECT NEW.journal_id, NEW.id||'-'||x.category||'-'||json_extract(x.e,'$.id'),
      j.actor_id,j.actor_name,json_extract(NEW.data,'$.pet'),NEW.id,NEW.kind,
      CASE x.category WHEN 'event' THEN json_extract(x.e,'$.kind') WHEN 'move' THEN 'move' ELSE 'undo' END,
      coalesce(json_extract(x.e,'$.day'),json_extract(NEW.data,'$.date')),json_extract(x.e,'$.at')
    FROM journals j, (
        SELECT 'event' AS category,value AS e FROM json_each(json_extract(NEW.data,'$.events'))
        UNION ALL SELECT 'move',value FROM json_each(json_extract(NEW.data,'$.ext.moves'))
        UNION ALL SELECT 'correction',value FROM json_each(json_extract(NEW.data,'$.ext.corrections'))
    ) x WHERE j.id=NEW.journal_id AND j.actor_id IS NOT NULL AND json_extract(x.e,'$.at')>0
      AND NOT EXISTS(SELECT 1 FROM family_events z WHERE z.journal_id=NEW.journal_id
        AND z.event_id=NEW.id||'-'||x.category||'-'||json_extract(x.e,'$.id'));
  DELETE FROM family_claims WHERE journal_id=NEW.journal_id AND (
    (NEW.kind='record' AND (record_id=json_extract(NEW.data,'$.sourceId')
      OR record_id=json_extract(NEW.data,'$.ext.previous')
      OR (record_id=NEW.id AND (NEW.deleted=1 OR coalesce(json_extract(NEW.data,'$.stopped'),'')<>'' OR json_extract(NEW.data,'$.ext.cancelled')=1))))
    OR (NEW.kind='pet' AND NEW.deleted=1 AND pet_id=NEW.id)
  );
END;

CREATE TRIGGER family_events_edit AFTER UPDATE OF rev ON items
BEGIN
  INSERT OR IGNORE INTO family_events (journal_id, event_id, actor, author, pet_id, object_id, kind, action, day, happened)
    SELECT NEW.journal_id, 'rev-' || NEW.rev, j.actor_id, j.actor_name,
      CASE WHEN NEW.kind='pet' THEN NEW.id ELSE coalesce(json_extract(NEW.data,'$.pet'),json_extract(OLD.data,'$.pet')) END,
      NEW.id, NEW.kind, CASE WHEN NEW.deleted=1 THEN 'delete' ELSE 'edit' END,
      json_extract(NEW.data,'$.date'), NEW.ts FROM journals j
      WHERE j.id=NEW.journal_id AND j.actor_id IS NOT NULL AND (NEW.deleted=1 OR NOT EXISTS (
        SELECT 1 FROM json_each(json_extract(NEW.data,'$.events')) e
        WHERE NOT EXISTS (SELECT 1 FROM family_events z WHERE z.journal_id=j.id AND z.event_id=NEW.id||'-event-'||json_extract(e.value,'$.id'))
        UNION ALL
        SELECT 1 FROM json_each(json_extract(NEW.data,'$.ext.moves')) m
        WHERE NOT EXISTS (SELECT 1 FROM family_events z WHERE z.journal_id=j.id AND z.event_id=NEW.id||'-move-'||json_extract(m.value,'$.id'))
        UNION ALL
        SELECT 1 FROM json_each(json_extract(NEW.data,'$.ext.corrections')) c
        WHERE NOT EXISTS (SELECT 1 FROM family_events z WHERE z.journal_id=j.id AND z.event_id=NEW.id||'-correction-'||json_extract(c.value,'$.id'))
      ));
  INSERT OR IGNORE INTO family_events (journal_id,event_id,actor,author,pet_id,object_id,kind,action,day,happened)
    SELECT NEW.journal_id, NEW.id||'-'||x.category||'-'||json_extract(x.e,'$.id'),
      j.actor_id,j.actor_name,json_extract(NEW.data,'$.pet'),NEW.id,NEW.kind,
      CASE x.category WHEN 'event' THEN json_extract(x.e,'$.kind') WHEN 'move' THEN 'move' ELSE 'undo' END,
      coalesce(json_extract(x.e,'$.day'),json_extract(NEW.data,'$.date')),json_extract(x.e,'$.at')
    FROM journals j, (
        SELECT 'event' AS category,value AS e FROM json_each(json_extract(NEW.data,'$.events'))
        UNION ALL SELECT 'move',value FROM json_each(json_extract(NEW.data,'$.ext.moves'))
        UNION ALL SELECT 'correction',value FROM json_each(json_extract(NEW.data,'$.ext.corrections'))
    ) x WHERE j.id=NEW.journal_id AND j.actor_id IS NOT NULL AND json_extract(x.e,'$.at')>0
      AND NOT EXISTS(SELECT 1 FROM family_events z WHERE z.journal_id=NEW.journal_id
        AND z.event_id=NEW.id||'-'||x.category||'-'||json_extract(x.e,'$.id'));
  DELETE FROM family_claims WHERE journal_id=NEW.journal_id AND (
    (NEW.kind='record' AND (record_id=json_extract(NEW.data,'$.sourceId')
      OR record_id=json_extract(NEW.data,'$.ext.previous')
      OR (record_id=NEW.id AND (NEW.deleted=1 OR coalesce(json_extract(NEW.data,'$.stopped'),'')<>'' OR json_extract(NEW.data,'$.ext.cancelled')=1))))
    OR (NEW.kind='pet' AND NEW.deleted=1 AND pet_id=NEW.id)
  );
END;

CREATE TRIGGER clear_family AFTER DELETE ON journals
BEGIN
  DELETE FROM participants WHERE journal_id=OLD.id;
  DELETE FROM helper_grants WHERE journal_id=OLD.id;
  DELETE FROM helper_actions WHERE journal_id=OLD.id;
  DELETE FROM family_claims WHERE journal_id=OLD.id;
  DELETE FROM claim_receipts WHERE journal_id=OLD.id;
  DELETE FROM family_events WHERE journal_id=OLD.id;
END;
CREATE TRIGGER update_owner AFTER UPDATE OF owner_id ON journals
WHEN NEW.owner_id IS NOT OLD.owner_id
BEGIN
  DELETE FROM invites WHERE journal_id=NEW.id;
  DELETE FROM pending_joins WHERE journal_id=NEW.id;
  DELETE FROM restore_parts WHERE journal_id=NEW.id;
  UPDATE helper_grants SET revoked_at=unixepoch()*1000,code_hash=NULL,session_hash=NULL WHERE journal_id=NEW.id;
END;
CREATE TRIGGER last_participant_device AFTER DELETE ON devices
WHEN NOT EXISTS(SELECT 1 FROM devices WHERE journal_id=OLD.journal_id AND participant_id=OLD.participant_id)
BEGIN
  DELETE FROM family_claims WHERE journal_id=OLD.journal_id AND participant_id=OLD.participant_id;
  DELETE FROM invites WHERE journal_id=OLD.journal_id AND participant_id=OLD.participant_id;
  DELETE FROM pending_joins WHERE journal_id=OLD.journal_id AND participant_id=OLD.participant_id;
  UPDATE journals SET proposed_owner=CASE WHEN proposed_owner=OLD.participant_id THEN NULL ELSE proposed_owner END,
    rights_rev=rights_rev+1 WHERE id=OLD.journal_id AND owner_id IS NOT NULL AND owner_id<>OLD.participant_id;
END;
