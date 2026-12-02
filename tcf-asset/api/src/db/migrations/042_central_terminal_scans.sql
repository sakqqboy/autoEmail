-- Preserve the raw terminal history centrally; devices and credentials come only from server configuration.
CREATE TABLE terminal_scan_sync (
 terminal_id text PRIMARY KEY CHECK(terminal_id='tcf'),
 last_sync_at timestamptz,
 last_attempt_at timestamptz NOT NULL DEFAULT now(),
 status text NOT NULL CHECK(status IN ('READY','ERROR')),
 downloaded integer NOT NULL DEFAULT 0 CHECK(downloaded>=0),
 added integer NOT NULL DEFAULT 0 CHECK(added>=0),
 message text
);
CREATE TABLE terminal_scans (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 terminal_id text NOT NULL CHECK(terminal_id='tcf'),
 device_user_id text NOT NULL CHECK(char_length(device_user_id) BETWEEN 1 AND 128),
 scanned_at timestamptz NOT NULL,
 verification integer,
 punch integer,
 fingerprint text NOT NULL CHECK(char_length(fingerprint)=64),
 device_ip inet NOT NULL,
 device_port integer NOT NULL CHECK(device_port BETWEEN 1 AND 65535),
 imported_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(terminal_id,fingerprint)
);
CREATE INDEX terminal_scans_period ON terminal_scans(terminal_id,scanned_at DESC,id DESC);
CREATE TRIGGER terminal_scans_append_only BEFORE UPDATE OR DELETE ON terminal_scans FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER terminal_scans_no_truncate BEFORE TRUNCATE ON terminal_scans FOR EACH STATEMENT EXECUTE FUNCTION refuse_change();
-- Raw scans can contain years of history. Audit one sync summary rather than duplicating personal records in the audit log.
CREATE TRIGGER terminal_scan_sync_audit AFTER INSERT OR UPDATE ON terminal_scan_sync FOR EACH ROW EXECUTE FUNCTION audit_row_change();
GRANT SELECT,INSERT ON terminal_scans TO tcf_asset_app;
GRANT SELECT,INSERT,UPDATE ON terminal_scan_sync TO tcf_asset_app;
GRANT USAGE,SELECT ON SEQUENCE terminal_scans_id_seq TO tcf_asset_app;
