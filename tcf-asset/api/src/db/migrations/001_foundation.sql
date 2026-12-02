-- 001 — shared helpers, departments, users and roles.
--
-- Custom SQLSTATEs raised by this schema. The API maps each one to an error
-- code of spec §11.3; nothing else in the system raises them.
--
--   TA001  append-only table: UPDATE or DELETE refused
--   TA002  field is immutable once set
--   TA003  status change not allowed
--   TA010  INSUFFICIENT_STOCK
--   TA011  PERIOD_LOCKED
--   TA012  WAREHOUSE_FROZEN
--   TA013  COUNT_VARIANCE_UNRESOLVED
--   TA020  invalid data (a rule a CHECK constraint cannot express)
--
-- Times are stored as timestamptz (UTC). Business dates — posting dates and
-- periods — are Bangkok calendar dates, via bangkok_today().

CREATE FUNCTION norm_label(value text) RETURNS text
  LANGUAGE sql IMMUTABLE PARALLEL SAFE
  RETURN lower(btrim(regexp_replace(value, '\s+', ' ', 'g')));

COMMENT ON FUNCTION norm_label(text) IS
  'Lower case, trimmed, single-spaced. How free text from TCG Workspace is compared.';

CREATE FUNCTION bangkok_today() RETURNS date
  LANGUAGE sql STABLE PARALLEL SAFE
  RETURN (now() AT TIME ZONE 'Asia/Bangkok')::date;

CREATE FUNCTION touch_updated_at() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END $$;

CREATE FUNCTION refuse_change() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% is append-only; % refused', TG_TABLE_NAME, TG_OP
    USING ERRCODE = 'TA001';
END $$;

-- ── departments ───────────────────────────────────────────────────────────

CREATE TABLE departments (
  id                bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  code              text NOT NULL UNIQUE CHECK (code ~ '^[A-Z][A-Z0-9_]{1,19}$'),
  name_en           text NOT NULL CHECK (btrim(name_en) <> ''),
  name_th           text,
  owns_stock        boolean NOT NULL,
  portal_department text UNIQUE CHECK (portal_department IN ('accounting', 'hr', 'it', 'legal', 'ma')),
  is_active         boolean NOT NULL DEFAULT true,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, owns_stock)
);

COMMENT ON TABLE departments IS 'Every group a user can belong to. Only those that own stock may have a warehouse.';
COMMENT ON COLUMN departments.owns_stock IS 'True for the five departments that keep a warehouse; false for groups that may only request (decision D4).';
COMMENT ON COLUMN departments.portal_department IS 'The DepartmentId of the same department in TCF Connect (app/src/shared/departments.ts), when it has one.';

CREATE TRIGGER departments_touch BEFORE UPDATE ON departments
  FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

CREATE TABLE department_aliases (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  source        text NOT NULL DEFAULT 'TCG_WORKSPACE' CHECK (source IN ('TCG_WORKSPACE')),
  alias         text NOT NULL CHECK (btrim(alias) <> ''),
  department_id bigint NOT NULL REFERENCES departments (id),
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX department_aliases_lookup ON department_aliases (source, norm_label(alias));

COMMENT ON TABLE department_aliases IS 'Maps the department text TCG Workspace sends (e.g. "Accounts Department") to a department. Unknown text resolves to no department; nothing is guessed.';

-- ── roles and users ───────────────────────────────────────────────────────

CREATE TABLE roles (
  code  text PRIMARY KEY CHECK (code IN ('SYS_ADMIN', 'DEPT_HEAD', 'STOCK_KEEPER', 'STAFF', 'AUDITOR')),
  name  text NOT NULL,
  scope text NOT NULL CHECK (scope IN ('GLOBAL', 'DEPARTMENT', 'WAREHOUSE', 'IMPLICIT'))
);

COMMENT ON COLUMN roles.scope IS 'What an assignment of this role is attached to. IMPLICIT (STAFF) is never assigned: everyone with a department has it.';

CREATE TABLE users (
  id                        bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tcg_user_id               text NOT NULL UNIQUE,
  employee_code             text UNIQUE,
  display_name              text NOT NULL,
  tcg_department            text,
  tcg_role                  text,
  directory_department_id   bigint REFERENCES departments (id),
  manual_department_id      bigint REFERENCES departments (id),
  department_id             bigint GENERATED ALWAYS AS (coalesce(manual_department_id, directory_department_id)) STORED,
  is_active                 boolean NOT NULL DEFAULT true,
  last_seen_in_directory_at timestamptz,
  last_login_at             timestamptz,
  created_at                timestamptz NOT NULL DEFAULT now(),
  updated_at                timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX users_department ON users (department_id) WHERE is_active;

COMMENT ON TABLE users IS 'Everyone TCG Workspace lists, refreshed from its directory. Holds no password: sign-in belongs to TCG Workspace.';
COMMENT ON COLUMN users.tcg_user_id IS 'The "id" claim of the TCG Workspace token.';
COMMENT ON COLUMN users.employee_code IS 'The "eid" claim, e.g. TH5002.';
COMMENT ON COLUMN users.tcg_role IS 'Recorded for reference only. Permissions here come from role_assignments, never from this.';
COMMENT ON COLUMN users.directory_department_id IS 'Resolved from tcg_department through department_aliases on every directory refresh.';
COMMENT ON COLUMN users.manual_department_id IS 'Set by SYS_ADMIN. A directory refresh never touches it, so it survives every sync.';
COMMENT ON COLUMN users.department_id IS 'The department in effect: the manual one if set, else the directory one.';

CREATE TRIGGER users_touch BEFORE UPDATE ON users
  FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
