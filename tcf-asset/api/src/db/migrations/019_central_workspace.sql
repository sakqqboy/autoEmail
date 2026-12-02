-- 019 — TCF Connect's shared workspace.
--
-- The desktop used to keep its directory detail, Home drafts/tasks, mail runs
-- and finger-scanner scores on each Windows profile.  That works for one
-- operator and creates a different truth on every computer as soon as the
-- company installs TCF Connect for everybody.  These tables make PostgreSQL
-- the durable, shared authority while the desktop's old stores remain a
-- read-only/fallback cache during rollout.

-- ── complete employee directory snapshot ─────────────────────────────────

CREATE TABLE workspace_organization_units (
  id              text PRIMARY KEY,
  code            text NOT NULL,
  name            text NOT NULL,
  unit_type       text NOT NULL CHECK (unit_type IN ('GROUP', 'COMPANY', 'DEPARTMENT', 'TEAM')),
  parent_id       text REFERENCES workspace_organization_units (id),
  legal_entity_id text,
  depth           integer NOT NULL DEFAULT 0 CHECK (depth >= 0),
  sort_order      integer NOT NULL DEFAULT 0,
  is_active       boolean NOT NULL DEFAULT true,
  updated_at      timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE workspace_positions (
  id            text PRIMARY KEY,
  code          text NOT NULL,
  name          text NOT NULL,
  rank_order    integer NOT NULL DEFAULT 0,
  is_management boolean NOT NULL DEFAULT false,
  is_active     boolean NOT NULL DEFAULT true,
  updated_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE workspace_employee_profiles (
  user_id                 bigint PRIMARY KEY REFERENCES users (id),
  external_id             text NOT NULL UNIQUE,
  first_name              text NOT NULL DEFAULT '',
  last_name               text NOT NULL DEFAULT '',
  nickname                text,
  email                   text,
  status                  text NOT NULL DEFAULT 'Unknown',
  employment_status       text,
  organization_unit_id    text REFERENCES workspace_organization_units (id),
  position_id             text REFERENCES workspace_positions (id),
  assignment_resolution   text CHECK (assignment_resolution IN ('RESOLVED', 'PARTIAL', 'UNRESOLVED')),
  assignment_source       text CHECK (assignment_source IN ('API', 'MANUAL')),
  external_entity_id      text,
  external_department     text,
  external_team_id        text,
  external_position       text,
  manager_external_id     text,
  source_updated_at       timestamptz,
  last_synced_at          timestamptz NOT NULL DEFAULT now(),
  source_payload          jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at              timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX workspace_employee_profiles_org
  ON workspace_employee_profiles (organization_unit_id);
CREATE INDEX workspace_employee_profiles_active
  ON workspace_employee_profiles (status, employment_status);

CREATE TABLE workspace_cross_company_assignments (
  id                     text PRIMARY KEY,
  employee_external_id   text NOT NULL,
  source_legal_entity_id text NOT NULL,
  source_legal_entity_name text NOT NULL,
  target_legal_entity_id text NOT NULL,
  target_legal_entity_name text NOT NULL,
  service_type           text NOT NULL,
  allocation_percent     numeric(5,2) CHECK (allocation_percent BETWEEN 0 AND 100),
  created_by             bigint REFERENCES users (id),
  created_at             timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX workspace_cross_company_employee
  ON workspace_cross_company_assignments (employee_external_id);

CREATE TABLE workspace_directory_syncs (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  requested_by    bigint REFERENCES users (id),
  received        integer NOT NULL CHECK (received >= 0),
  inserted        integer NOT NULL CHECK (inserted >= 0),
  updated         integer NOT NULL CHECK (updated >= 0),
  deactivated     integer NOT NULL CHECK (deactivated >= 0),
  synchronized_at timestamptz NOT NULL DEFAULT now()
);

-- ── per-user shared Home workspace ────────────────────────────────────────

CREATE TABLE workspace_home_data (
  user_id      bigint PRIMARY KEY REFERENCES users (id),
  data         jsonb NOT NULL DEFAULT '{"favorites":[],"programUsage":{},"drafts":[],"tasks":[]}'::jsonb,
  row_version  integer NOT NULL DEFAULT 1 CHECK (row_version > 0),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  updated_by   bigint NOT NULL REFERENCES users (id)
);

-- ── durable central mail queue ────────────────────────────────────────────

CREATE TABLE mail_jobs (
  id               bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  client_request_id text NOT NULL,
  tool             text NOT NULL CHECK (tool IN ('attendance', 'documents')),
  status           text NOT NULL DEFAULT 'DRAFT'
                   CHECK (status IN ('DRAFT', 'QUEUED', 'RUNNING', 'COMPLETED', 'PARTIAL', 'CANCELLED')),
  requested_by     bigint NOT NULL REFERENCES users (id),
  sender_name      text NOT NULL,
  sender_email     text NOT NULL,
  delay_ms         integer NOT NULL DEFAULT 400 CHECK (delay_ms BETWEEN 0 AND 60000),
  total_items      integer NOT NULL DEFAULT 0 CHECK (total_items >= 0),
  sent_items       integer NOT NULL DEFAULT 0 CHECK (sent_items >= 0),
  failed_items     integer NOT NULL DEFAULT 0 CHECK (failed_items >= 0),
  cancel_requested boolean NOT NULL DEFAULT false,
  created_at       timestamptz NOT NULL DEFAULT now(),
  queued_at        timestamptz,
  started_at       timestamptz,
  finished_at      timestamptz,
  updated_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (requested_by, client_request_id)
);

CREATE INDEX mail_jobs_queue ON mail_jobs (status, id)
  WHERE status IN ('QUEUED', 'RUNNING');
CREATE INDEX mail_jobs_requester ON mail_jobs (requested_by, id DESC);

CREATE TABLE mail_job_items (
  id                     bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  job_id                 bigint NOT NULL REFERENCES mail_jobs (id),
  ordinal                integer NOT NULL CHECK (ordinal > 0),
  employee_key           text NOT NULL,
  recipient_email        text NOT NULL,
  subject                text NOT NULL,
  html_body              text NOT NULL,
  text_body              text NOT NULL,
  attachment_name        text NOT NULL,
  attachment_stored_name text,
  attachment_mime        text NOT NULL DEFAULT 'application/pdf',
  attachment_size        bigint CHECK (attachment_size BETWEEN 1 AND 52428800),
  attachment_sha256      text CHECK (attachment_sha256 ~ '^[a-f0-9]{64}$'),
  dedupe_key             text,
  status                 text NOT NULL DEFAULT 'PENDING'
                         CHECK (status IN ('PENDING', 'SENDING', 'SENT', 'FAILED', 'SKIPPED', 'CANCELLED')),
  failure_message        text,
  failure_detail         text,
  sent_at                timestamptz,
  created_at             timestamptz NOT NULL DEFAULT now(),
  updated_at             timestamptz NOT NULL DEFAULT now(),
  UNIQUE (job_id, ordinal),
  UNIQUE (job_id, employee_key)
);

CREATE INDEX mail_job_items_job ON mail_job_items (job_id, ordinal);
CREATE INDEX mail_job_items_dedupe ON mail_job_items (dedupe_key, status)
  WHERE dedupe_key IS NOT NULL;

-- ── central workforce attendance snapshot and recognition ────────────────

CREATE TABLE workforce_arrival_scores (
  work_date       date NOT NULL,
  user_id         bigint NOT NULL REFERENCES users (id),
  source_id       text NOT NULL,
  source_name     text NOT NULL,
  first_scan_at   timestamptz NOT NULL,
  arrival_rank    integer NOT NULL CHECK (arrival_rank > 0),
  points          integer NOT NULL CHECK (points IN (0, 1, 3, 5)),
  recorded_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (work_date, user_id)
);

CREATE INDEX workforce_arrival_scores_period
  ON workforce_arrival_scores (work_date, points DESC, arrival_rank);

CREATE TABLE workforce_monthly_recognitions (
  announced_on date PRIMARY KEY,
  period_start date NOT NULL,
  period_end   date NOT NULL,
  leaders      jsonb NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  CHECK (period_start <= period_end),
  CHECK (jsonb_typeof(leaders) = 'array')
);

-- Audit the business actions, but not every directory refresh field change.
CREATE TRIGGER workspace_cross_company_audit
  AFTER INSERT OR UPDATE OR DELETE ON workspace_cross_company_assignments
  FOR EACH ROW EXECUTE FUNCTION audit_row_change();
CREATE TRIGGER workspace_home_data_audit
  AFTER INSERT OR UPDATE ON workspace_home_data
  FOR EACH ROW EXECUTE FUNCTION audit_row_change();
CREATE TRIGGER mail_jobs_audit
  AFTER INSERT OR UPDATE ON mail_jobs
  FOR EACH ROW EXECUTE FUNCTION audit_row_change();

GRANT SELECT, INSERT, UPDATE ON
  workspace_organization_units, workspace_positions, workspace_employee_profiles,
  workspace_home_data, mail_jobs, mail_job_items, workforce_arrival_scores,
  workforce_monthly_recognitions
TO tcf_asset_app;

GRANT SELECT, INSERT, UPDATE, DELETE ON workspace_cross_company_assignments TO tcf_asset_app;
GRANT SELECT, INSERT ON workspace_directory_syncs TO tcf_asset_app;

GRANT USAGE, SELECT ON SEQUENCE workspace_directory_syncs_id_seq TO tcf_asset_app;
GRANT USAGE, SELECT ON SEQUENCE mail_jobs_id_seq TO tcf_asset_app;
GRANT USAGE, SELECT ON SEQUENCE mail_job_items_id_seq TO tcf_asset_app;

