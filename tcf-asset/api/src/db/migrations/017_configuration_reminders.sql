-- 017 — shared IT reminders for configuration expiry dates.

CREATE TABLE configuration_reminders (
  id                 bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  program_name       text NOT NULL CHECK (char_length(btrim(program_name)) BETWEEN 1 AND 120),
  configuration_name text NOT NULL CHECK (char_length(btrim(configuration_name)) BETWEEN 1 AND 160),
  expires_on         date NOT NULL,
  remind_on          date NOT NULL CHECK (remind_on <= expires_on),
  details            text CHECK (details IS NULL OR char_length(btrim(details)) BETWEEN 1 AND 2000),
  status             text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'COMPLETED')),
  created_by         bigint NOT NULL REFERENCES users (id),
  completed_by       bigint REFERENCES users (id),
  created_at         timestamptz NOT NULL DEFAULT now(),
  completed_at       timestamptz,
  CHECK ((status = 'ACTIVE' AND completed_by IS NULL AND completed_at IS NULL)
      OR (status = 'COMPLETED' AND completed_by IS NOT NULL AND completed_at IS NOT NULL))
);

CREATE INDEX configuration_reminders_active_calendar
  ON configuration_reminders (remind_on, expires_on, id) WHERE status = 'ACTIVE';

COMMENT ON TABLE configuration_reminders IS
  'Configuration expiry work shared by the IT department. remind_on drives both notification and calendar date.';

GRANT SELECT, INSERT, UPDATE ON configuration_reminders TO tcf_asset_app;
GRANT USAGE, SELECT ON SEQUENCE configuration_reminders_id_seq TO tcf_asset_app;

