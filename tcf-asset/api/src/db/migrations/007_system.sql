-- 007 — audit log, notifications, settings, attachments, idempotency keys.

-- ── audit log (BR-13) ─────────────────────────────────────────────────────
--
-- Written by the database, not by the API: a trigger on every master-data and
-- document table records the row before and after. The API only has to say who
-- is acting, once per transaction:
--
--   SELECT set_config('tcf.user_id', '42', true),
--          set_config('tcf.ip', '10.0.0.5', true),
--          set_config('tcf.client_version', '0.5.0', true),
--          set_config('tcf.trace_id', '0f7c2b9e', true);
--
-- A change made without that context (a migration, a DBA) is still recorded,
-- with user_id NULL. The API's role cannot write this table directly, so it
-- cannot forge an entry either; record_audit() is its one door for events that
-- are not row changes (an export, a refused attempt).

CREATE TABLE audit_logs (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  occurred_at    timestamptz NOT NULL DEFAULT now(),
  user_id        bigint REFERENCES users (id),
  entity         text NOT NULL,
  entity_id      text,
  action         text NOT NULL,
  before         jsonb,
  after          jsonb,
  ip             inet,
  client_version text,
  trace_id       text
);

COMMENT ON TABLE audit_logs IS 'Who changed what, when, from where, before and after (BR-13). Append-only; there is no way to delete from the application (spec §14.11).';

CREATE INDEX audit_logs_entity ON audit_logs (entity, entity_id, occurred_at);
CREATE INDEX audit_logs_user ON audit_logs (user_id, occurred_at);

CREATE TRIGGER audit_logs_append_only BEFORE UPDATE OR DELETE ON audit_logs
  FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER audit_logs_no_truncate BEFORE TRUNCATE ON audit_logs
  FOR EACH STATEMENT EXECUTE FUNCTION refuse_change();

CREATE FUNCTION audit_context(p_name text) RETURNS text
  LANGUAGE sql STABLE
  RETURN nullif(current_setting('tcf.' || p_name, true), '');

CREATE FUNCTION record_audit(p_entity text, p_entity_id text, p_action text, p_detail jsonb DEFAULT NULL)
  RETURNS void
  LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public
  BEGIN ATOMIC
    INSERT INTO audit_logs (user_id, entity, entity_id, action, after, ip, client_version, trace_id)
    VALUES (audit_context('user_id')::bigint, p_entity, p_entity_id, p_action, p_detail,
            audit_context('ip')::inet, audit_context('client_version'), audit_context('trace_id'));
  END;

COMMENT ON FUNCTION record_audit(text, text, text, jsonb) IS 'For audit events that are not a row change. Uses the same per-transaction context as the triggers.';

CREATE FUNCTION audit_row_change() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  v_before jsonb := CASE WHEN TG_OP <> 'INSERT' THEN to_jsonb(OLD) END;
  v_after  jsonb := CASE WHEN TG_OP <> 'DELETE' THEN to_jsonb(NEW) END;
  v_action text;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    -- A write that changed nothing but the housekeeping columns is not an event.
    IF (v_before - 'updated_at' - 'row_version') = (v_after - 'updated_at' - 'row_version') THEN
      RETURN NULL;
    END IF;
    v_action := CASE WHEN v_before ->> 'status' IS DISTINCT FROM v_after ->> 'status'
                     THEN 'STATUS:' || (v_after ->> 'status') ELSE 'UPDATE' END;
  ELSE
    v_action := TG_OP;
  END IF;
  INSERT INTO audit_logs (user_id, entity, entity_id, action, before, after, ip, client_version, trace_id)
  VALUES (audit_context('user_id')::bigint, TG_TABLE_NAME,
          coalesce(v_after ->> 'id', v_before ->> 'id',
                   concat_ws(':', coalesce(v_after, v_before) ->> 'item_id',
                                  coalesce(v_after, v_before) ->> 'warehouse_id',
                                  coalesce(v_after, v_before) ->> 'unit_id')),
          v_action, v_before, v_after,
          audit_context('ip')::inet, audit_context('client_version'), audit_context('trace_id'));
  RETURN NULL;
END $$;

-- Master data and documents. Not the ledger (it is its own record), not draft
-- lines (they churn while being typed and are frozen once posted), not the
-- count entries (append-only already), not users' routine directory refreshes.
CREATE TRIGGER departments_audit AFTER INSERT OR UPDATE OR DELETE ON departments FOR EACH ROW EXECUTE FUNCTION audit_row_change();
CREATE TRIGGER department_aliases_audit AFTER INSERT OR UPDATE OR DELETE ON department_aliases FOR EACH ROW EXECUTE FUNCTION audit_row_change();
CREATE TRIGGER role_assignments_audit AFTER INSERT OR UPDATE OR DELETE ON role_assignments FOR EACH ROW EXECUTE FUNCTION audit_row_change();
CREATE TRIGGER warehouses_audit AFTER INSERT OR UPDATE OR DELETE ON warehouses FOR EACH ROW EXECUTE FUNCTION audit_row_change();
CREATE TRIGGER locations_audit AFTER INSERT OR UPDATE OR DELETE ON locations FOR EACH ROW EXECUTE FUNCTION audit_row_change();
CREATE TRIGGER item_categories_audit AFTER INSERT OR UPDATE OR DELETE ON item_categories FOR EACH ROW EXECUTE FUNCTION audit_row_change();
CREATE TRIGGER units_audit AFTER INSERT OR UPDATE OR DELETE ON units FOR EACH ROW EXECUTE FUNCTION audit_row_change();
CREATE TRIGGER items_audit AFTER INSERT OR UPDATE OR DELETE ON items FOR EACH ROW EXECUTE FUNCTION audit_row_change();
CREATE TRIGGER item_units_audit AFTER INSERT OR UPDATE OR DELETE ON item_units FOR EACH ROW EXECUTE FUNCTION audit_row_change();
CREATE TRIGGER item_barcodes_audit AFTER INSERT OR UPDATE OR DELETE ON item_barcodes FOR EACH ROW EXECUTE FUNCTION audit_row_change();
CREATE TRIGGER item_warehouse_settings_audit AFTER INSERT OR UPDATE OR DELETE ON item_warehouse_settings FOR EACH ROW EXECUTE FUNCTION audit_row_change();
CREATE TRIGGER asset_units_audit AFTER INSERT OR UPDATE OR DELETE ON asset_units FOR EACH ROW EXECUTE FUNCTION audit_row_change();
CREATE TRIGGER stock_documents_audit AFTER INSERT OR UPDATE ON stock_documents FOR EACH ROW EXECUTE FUNCTION audit_row_change();
CREATE TRIGGER requisitions_audit AFTER INSERT OR UPDATE ON requisitions FOR EACH ROW EXECUTE FUNCTION audit_row_change();
CREATE TRIGGER requisition_lines_audit AFTER UPDATE OF qty_approved, qty_issued ON requisition_lines FOR EACH ROW EXECUTE FUNCTION audit_row_change();
CREATE TRIGGER count_sessions_audit AFTER INSERT OR UPDATE ON count_sessions FOR EACH ROW EXECUTE FUNCTION audit_row_change();
CREATE TRIGGER users_department_audit AFTER UPDATE OF manual_department_id ON users FOR EACH ROW
  WHEN (NEW.manual_department_id IS DISTINCT FROM OLD.manual_department_id)
  EXECUTE FUNCTION audit_row_change();

-- ── notifications ─────────────────────────────────────────────────────────

CREATE TABLE notifications (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id     bigint NOT NULL REFERENCES users (id),
  type        text NOT NULL CHECK (type ~ '^[A-Z][A-Z_]{2,39}$'),
  title       text NOT NULL,
  body        text,
  link_entity text,
  link_id     text,
  is_read     boolean NOT NULL DEFAULT false,
  read_at     timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now(),
  CHECK (is_read = (read_at IS NOT NULL))
);

COMMENT ON TABLE notifications IS 'In-app only: the bell in TCF Connect (deviation S12). No email.';

CREATE INDEX notifications_inbox ON notifications (user_id, is_read, created_at DESC);

-- ── settings ──────────────────────────────────────────────────────────────

CREATE TABLE app_settings (
  key        text PRIMARY KEY CHECK (key ~ '^[a-z][a-z0-9_.]{2,63}$'),
  value      jsonb NOT NULL,
  updated_by bigint REFERENCES users (id),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TRIGGER app_settings_touch BEFORE UPDATE ON app_settings
  FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
CREATE TRIGGER app_settings_audit AFTER INSERT OR UPDATE OR DELETE ON app_settings
  FOR EACH ROW EXECUTE FUNCTION audit_row_change();

-- ── attachments (spec §14.8) ──────────────────────────────────────────────

CREATE TABLE attachments (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  entity      text NOT NULL CHECK (entity IN ('stock_documents', 'requisitions', 'count_sessions', 'items', 'asset_units')),
  entity_id   bigint NOT NULL,
  file_name   text NOT NULL CHECK (length(file_name) BETWEEN 1 AND 255),
  stored_name text NOT NULL UNIQUE CHECK (stored_name ~ '^[a-f0-9]{32}\.(pdf|jpg|png|xlsx)$'),
  mime_type   text NOT NULL CHECK (mime_type IN (
                'application/pdf', 'image/jpeg', 'image/png',
                'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')),
  size_bytes  integer NOT NULL CHECK (size_bytes BETWEEN 1 AND 10485760),
  sha256      text NOT NULL CHECK (sha256 ~ '^[a-f0-9]{64}$'),
  uploaded_by bigint NOT NULL REFERENCES users (id),
  uploaded_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON COLUMN attachments.file_name IS 'The name the person gave it. Shown, never used on disk.';
COMMENT ON COLUMN attachments.stored_name IS 'A random name, the only name on disk, outside any web root. The type was checked from the file''s bytes, not its extension.';

CREATE INDEX attachments_entity ON attachments (entity, entity_id);

CREATE TRIGGER attachments_audit AFTER INSERT OR DELETE ON attachments
  FOR EACH ROW EXECUTE FUNCTION audit_row_change();

-- ── idempotency keys (spec §11.1) ─────────────────────────────────────────

CREATE TABLE idempotency_keys (
  user_id         bigint NOT NULL REFERENCES users (id),
  key             text NOT NULL CHECK (length(key) BETWEEN 8 AND 128),
  method          text NOT NULL,
  path            text NOT NULL,
  request_hash    text NOT NULL,
  response_status integer,
  response_body   jsonb,
  created_at      timestamptz NOT NULL DEFAULT now(),
  completed_at    timestamptz,
  PRIMARY KEY (user_id, key),
  CHECK ((completed_at IS NULL) = (response_status IS NULL))
);

COMMENT ON TABLE idempotency_keys IS 'A stock-changing POST that repeats a key gets the first answer again instead of running twice (spec §17 test 17). Rows older than a day may be purged.';

CREATE INDEX idempotency_keys_age ON idempotency_keys (created_at);
