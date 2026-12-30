-- Старые журналы продолжают работать по прежнему протоколу до первой записи v2.
ALTER TABLE journals ADD COLUMN sync_protocol INTEGER NOT NULL DEFAULT 1;
ALTER TABLE items ADD COLUMN op TEXT;
-- Случайная метка запроса без прав доступа. После потери ответа позволяет
-- сопоставить новую сессию с начатым на этом устройстве подключением.
ALTER TABLE sessions ADD COLUMN connection_id TEXT;
CREATE INDEX items_live ON items (journal_id) WHERE deleted = 0;

-- Ответ мог потеряться, а строку с тех пор уже могла заменить другая запись.
-- Храним подтверждение операции отдельно, без содержимого журнала.
CREATE TABLE sync_ops (
  journal_id TEXT NOT NULL,
  op TEXT NOT NULL,
  digest TEXT NOT NULL,
  PRIMARY KEY (journal_id, op)
) WITHOUT ROWID;

-- Временное получение большой семейной копии. Эти строки не участвуют
-- в чтении журнала. Записи переходят в items вместе одной транзакцией.
CREATE TABLE restore_parts (
  journal_id TEXT NOT NULL,
  device_id TEXT NOT NULL,
  upload_id TEXT NOT NULL,
  pos INTEGER NOT NULL,
  ready INTEGER NOT NULL DEFAULT 0,
  saved_at INTEGER NOT NULL,
  kind TEXT NOT NULL,
  id TEXT NOT NULL,
  op TEXT NOT NULL,
  digest TEXT NOT NULL,
  base INTEGER NOT NULL,
  ts INTEGER NOT NULL,
  deleted INTEGER NOT NULL,
  data TEXT,
  PRIMARY KEY (journal_id, device_id, pos),
  UNIQUE (journal_id, device_id, kind, id),
  UNIQUE (journal_id, device_id, op)
) WITHOUT ROWID;
CREATE INDEX restore_expiry ON restore_parts (saved_at);
-- Отключение, выход и удаление журнала одинаково закрывают неиспользованные
-- приглашения устройства. Выданные другими участниками остаются действительными.
CREATE TRIGGER remove_device_data AFTER DELETE ON devices
BEGIN
  DELETE FROM restore_parts WHERE journal_id = OLD.journal_id AND device_id = OLD.id;
  DELETE FROM invites WHERE journal_id = OLD.journal_id AND created_by = OLD.id;
  DELETE FROM push_subs WHERE journal_id = OLD.journal_id AND device_id = OLD.id;
END;

DELETE FROM invites WHERE NOT EXISTS (
  SELECT 1 FROM devices d WHERE d.id = invites.created_by AND d.journal_id = invites.journal_id
);
