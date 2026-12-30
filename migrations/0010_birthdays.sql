-- Согласие на поздравления относится к конкретному устройству.
ALTER TABLE devices ADD COLUMN birthday_push INTEGER NOT NULL DEFAULT 0 CHECK(birthday_push IN (0,1));
CREATE TRIGGER birthdays_reset AFTER DELETE ON push_subs
WHEN NOT EXISTS(SELECT 1 FROM push_subs WHERE device_id=OLD.device_id AND journal_id=OLD.journal_id)
BEGIN
  UPDATE devices SET birthday_push=0 WHERE id=OLD.device_id AND journal_id=OLD.journal_id;
END;
