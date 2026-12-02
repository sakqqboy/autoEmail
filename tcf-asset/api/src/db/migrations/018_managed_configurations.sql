-- 018 — permanent and expiring IT configuration, including encrypted secrets.

ALTER TABLE configuration_reminders
  ADD COLUMN kind text NOT NULL DEFAULT 'EXPIRING'
    CHECK (kind IN ('PERMANENT', 'EXPIRING')),
  ADD COLUMN configuration_key text UNIQUE,
  ADD COLUMN encrypted_payload text,
  ADD COLUMN updated_by bigint REFERENCES users (id),
  ADD COLUMN updated_at timestamptz;

-- Expiring entries always notify exactly one calendar day before expiry.
UPDATE configuration_reminders SET remind_on = expires_on - 1;

ALTER TABLE configuration_reminders
  ALTER COLUMN expires_on DROP NOT NULL,
  ALTER COLUMN remind_on DROP NOT NULL,
  ADD CONSTRAINT configuration_reminder_dates_by_kind CHECK (
    (kind = 'PERMANENT' AND expires_on IS NULL AND remind_on IS NULL)
    OR
    (kind = 'EXPIRING' AND expires_on IS NOT NULL AND remind_on = expires_on - 1)
  ),
  ADD CONSTRAINT configuration_secret_is_named CHECK (
    encrypted_payload IS NULL OR configuration_key IS NOT NULL
  );

DROP INDEX configuration_reminders_active_calendar;
CREATE INDEX configuration_reminders_active_calendar
  ON configuration_reminders (remind_on, expires_on, id)
  WHERE status = 'ACTIVE' AND kind = 'EXPIRING';

COMMENT ON TABLE configuration_reminders IS
  'IT-managed configuration. PERMANENT entries are view/edit only; EXPIRING entries notify IT one day before expiry.';
COMMENT ON COLUMN configuration_reminders.encrypted_payload IS
  'AES-256-GCM ciphertext. Never selected by list endpoints or written to logs.';

