-- Старые планы и история остаются на месте. После очередной правки журнала
-- ждём план его новой ревизии, даже если состав напоминаний не изменился.
ALTER TABLE push_plans ADD COLUMN revision INTEGER;
-- Старый клиент мог закрыться между сохранением журнала и отправкой
-- расписания. Оставляем заведомо устаревший план без ревизии до обновления.
-- В прежних списках без petId не восстанавливаем личность по кличке.
UPDATE push_plans SET revision = (SELECT rev FROM journals WHERE id = push_plans.journal_id)
WHERE CASE WHEN json_valid(data) THEN json_type(data) = 'array' ELSE 0 END
AND NOT EXISTS (
  SELECT 1 FROM json_each(CASE WHEN json_valid(push_plans.data) THEN push_plans.data ELSE '[]' END) e
  LEFT JOIN items p ON p.journal_id = push_plans.journal_id AND p.kind = 'pet'
    AND p.id = CASE WHEN e.type = 'object' THEN json_extract(e.value, '$.petId') END AND p.deleted = 0
  WHERE CASE WHEN e.type <> 'object' THEN 1 ELSE
    json_extract(e.value, '$.petId') IS NOT NULL
      AND (p.id IS NULL OR json_extract(p.data, '$.name') IS NOT json_extract(e.value, '$.pet'))
  END
);

-- Прежний обработчик при замене плана не передавал номер ревизии.
CREATE TRIGGER insert_push_plan_revision AFTER INSERT ON push_plans
WHEN NEW.revision IS NULL
BEGIN
  UPDATE push_plans SET revision = (SELECT rev FROM journals WHERE id = NEW.journal_id)
    WHERE journal_id = NEW.journal_id;
END;

CREATE TRIGGER update_push_plan_revision AFTER UPDATE OF data ON push_plans
WHEN NEW.data <> OLD.data AND NEW.revision IS OLD.revision
BEGIN
  UPDATE push_plans SET revision = (SELECT rev FROM journals WHERE id = NEW.journal_id)
    WHERE journal_id = NEW.journal_id;
END;

-- Отличаем повторное подключение по тому же адресу от старой подписки.
ALTER TABLE push_subs ADD COLUMN generation TEXT NOT NULL DEFAULT '';

-- Одна строка на местные сутки устройства. Состояние unknown записывается
-- до внешнего вызова. Если ответ потерялся, повтор не разрешён.
CREATE TABLE push_deliveries (
  journal_id TEXT NOT NULL,
  device_id TEXT NOT NULL,
  day TEXT NOT NULL,
  attempts INTEGER NOT NULL CHECK (attempts BETWEEN 1 AND 3),
  last_attempt_at INTEGER NOT NULL,
  last_attempt_hour INTEGER NOT NULL,
  hour INTEGER NOT NULL,
  tz TEXT NOT NULL,
  items TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('unknown','accepted','retryable','failed','expired')),
  PRIMARY KEY (journal_id, device_id, day)
) WITHOUT ROWID;
CREATE INDEX push_delivery_expiry ON push_deliveries (last_attempt_at);
CREATE INDEX push_delivery_history ON push_deliveries (journal_id, last_attempt_at);

-- В старом обработчике закрытые сутки хранились только в подписке.
-- Отключение стирает подписку, но не должно открывать этот день заново.
-- Не создаём вымышленную попытку: исход старой проверки неизвестен.
ALTER TABLE devices ADD COLUMN legacy_push_day TEXT;
UPDATE devices SET legacy_push_day = (
  SELECT MAX(NULLIF(s.last_day, '')) FROM push_subs s
  WHERE s.device_id = devices.id AND s.journal_id = devices.journal_id
);

-- При последовательном обновлении базы и сервера 1.18 ещё может закрыть
-- день. В 1.19 такой день уже защищён собственной строкой push_deliveries.
CREATE TRIGGER remember_legacy_push_day AFTER UPDATE OF last_day ON push_subs
WHEN NEW.last_day <> '' AND NEW.last_day <> OLD.last_day AND NOT EXISTS (
  SELECT 1 FROM push_deliveries WHERE journal_id = NEW.journal_id
    AND device_id = NEW.device_id AND day = NEW.last_day
)
BEGIN
  UPDATE devices SET legacy_push_day = NEW.last_day
    WHERE journal_id = NEW.journal_id AND id = NEW.device_id;
END;

CREATE TRIGGER restore_legacy_push_day AFTER INSERT ON push_subs
WHEN NEW.last_day = ''
BEGIN
  UPDATE push_subs SET last_day = (
    SELECT legacy_push_day FROM devices WHERE journal_id = NEW.journal_id AND id = NEW.device_id
  ) WHERE endpoint = NEW.endpoint AND EXISTS (
    SELECT 1 FROM devices WHERE journal_id = NEW.journal_id AND id = NEW.device_id
      AND legacy_push_day IS NOT NULL
  );
END;
