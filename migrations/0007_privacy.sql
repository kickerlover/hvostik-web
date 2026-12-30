-- Сохраняем выбор на устройстве, в том числе при замене адреса подписки.
-- Все прежние устройства продолжают получать подробные напоминания.
ALTER TABLE devices ADD COLUMN hide_details INTEGER NOT NULL DEFAULT 0 CHECK (hide_details IN (0, 1));

-- Погасить приглашение нужно сразу, а принадлежность к семье подтверждает
-- первый запрос с выданной cookie. До этого нет ни устройства, ни сессии.
-- Здесь нет кодов, ключей, самих cookie или содержимого журнала.
CREATE TABLE pending_joins (
  token_hash TEXT PRIMARY KEY,
  device_id TEXT NOT NULL UNIQUE,
  journal_id TEXT NOT NULL,
  name TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  connection_id TEXT,
  previous_hash TEXT,
  invited_by TEXT
);
CREATE INDEX pending_joins_expiry ON pending_joins (expires_at);
CREATE INDEX pending_joins_journal ON pending_joins (journal_id, invited_by);

-- Отзыв закрывает также не завершённые по приглашению подключения.
-- Запись сессии нужна для явного ответа session_revoked старой cookie.
CREATE TRIGGER revoke_device_access AFTER DELETE ON devices
BEGIN
  UPDATE sessions SET revoked_at = unixepoch() * 1000, legacy_envelope = NULL
    WHERE device_id = OLD.id AND revoked_at IS NULL;
  DELETE FROM pending_joins WHERE journal_id = OLD.journal_id AND invited_by = OLD.id;
END;

CREATE TRIGGER cancel_pending_recovery AFTER UPDATE OF recovery_hash ON journals
WHEN NEW.recovery_hash <> OLD.recovery_hash
BEGIN
  DELETE FROM pending_joins WHERE journal_id = OLD.id AND invited_by IS NULL;
END;

CREATE TRIGGER cancel_pending_joins AFTER DELETE ON journals
BEGIN
  DELETE FROM pending_joins WHERE journal_id = OLD.id;
END;
