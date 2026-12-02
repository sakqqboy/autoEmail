-- Interpretation choices are separate from immutable terminal scans.
CREATE TABLE attendance_overnight_options (
 id bigserial PRIMARY KEY,
 employee_external_id text NOT NULL,
 work_date date NOT NULL,
 enabled boolean NOT NULL,
 revision integer NOT NULL DEFAULT 1,
 updated_by bigint NOT NULL REFERENCES users(id),
 updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(employee_external_id,work_date)
);
CREATE TABLE attendance_scan_reviews (
 id bigserial PRIMARY KEY,
 employee_external_id text NOT NULL,
 scanned_at timestamptz NOT NULL,
 decision text NOT NULL CHECK(decision IN('clock_in','previous_day_out','auto')),
 revision integer NOT NULL DEFAULT 1,
 updated_by bigint NOT NULL REFERENCES users(id),
 updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(employee_external_id,scanned_at)
);
GRANT SELECT,INSERT,UPDATE ON attendance_overnight_options,attendance_scan_reviews TO tcf_asset_app;
GRANT USAGE,SELECT ON SEQUENCE attendance_overnight_options_id_seq,attendance_scan_reviews_id_seq TO tcf_asset_app;
CREATE TRIGGER attendance_overnight_audit AFTER INSERT OR UPDATE ON attendance_overnight_options FOR EACH ROW EXECUTE FUNCTION audit_row_change();
CREATE TRIGGER attendance_review_audit AFTER INSERT OR UPDATE ON attendance_scan_reviews FOR EACH ROW EXECUTE FUNCTION audit_row_change();
CREATE FUNCTION attendance_interpretation_changed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN PERFORM pg_notify('tcf_local_attendance_changed',''); RETURN NULL; END $$;
CREATE TRIGGER attendance_overnight_notify AFTER INSERT OR UPDATE ON attendance_overnight_options FOR EACH STATEMENT EXECUTE FUNCTION attendance_interpretation_changed();
CREATE TRIGGER attendance_review_notify AFTER INSERT OR UPDATE ON attendance_scan_reviews FOR EACH STATEMENT EXECUTE FUNCTION attendance_interpretation_changed();
