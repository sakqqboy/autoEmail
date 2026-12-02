-- Employees see their own cases; verified IT manages the shared queue.
CREATE TABLE it_issue_cases (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 request_id uuid NOT NULL,
 request_fingerprint text NOT NULL CHECK (char_length(request_fingerprint)=64),
 subject text NOT NULL CHECK (char_length(btrim(subject)) BETWEEN 1 AND 160),
 details text NOT NULL CHECK (char_length(btrim(details)) BETWEEN 1 AND 8000),
 category text NOT NULL CHECK (category IN ('COMPUTER','NETWORK','PRINTER','ACCOUNT','SOFTWARE','OTHER')),
 priority text NOT NULL CHECK (priority IN ('LOW','NORMAL','HIGH','URGENT')),
 status text NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','IN_PROGRESS','RESOLVED','CLOSED')),
 created_by bigint NOT NULL REFERENCES users(id),
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 row_version integer NOT NULL DEFAULT 1,
 UNIQUE(created_by,request_id)
);
CREATE INDEX it_issue_cases_queue ON it_issue_cases(updated_at DESC,id DESC);
CREATE INDEX it_issue_cases_reporter ON it_issue_cases(created_by,updated_at DESC,id DESC);
CREATE TABLE it_issue_events (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 issue_id bigint NOT NULL REFERENCES it_issue_cases(id),
 actor_id bigint NOT NULL REFERENCES users(id),
 request_id uuid,
 kind text NOT NULL CHECK (kind IN ('CREATED','COMMENT','UPDATED')),
 body text NOT NULL DEFAULT '' CHECK (char_length(body)<=8000),
 from_status text, to_status text,
 from_priority text, to_priority text,
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(issue_id,actor_id,request_id)
);
CREATE INDEX it_issue_events_case ON it_issue_events(issue_id,id DESC);
CREATE TRIGGER it_issue_cases_audit AFTER INSERT OR UPDATE ON it_issue_cases FOR EACH ROW EXECUTE FUNCTION audit_row_change();
CREATE TRIGGER it_issue_cases_no_delete BEFORE DELETE ON it_issue_cases FOR EACH ROW EXECUTE FUNCTION refuse_delete();
CREATE TRIGGER it_issue_events_append_only BEFORE UPDATE OR DELETE ON it_issue_events FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER it_issue_events_no_truncate BEFORE TRUNCATE ON it_issue_events FOR EACH STATEMENT EXECUTE FUNCTION refuse_change();
CREATE TRIGGER it_issue_events_audit AFTER INSERT ON it_issue_events FOR EACH ROW EXECUTE FUNCTION audit_row_change();
GRANT SELECT,INSERT,UPDATE ON it_issue_cases TO tcf_asset_app;
GRANT SELECT,INSERT ON it_issue_events TO tcf_asset_app;
GRANT USAGE,SELECT ON SEQUENCE it_issue_cases_id_seq,it_issue_events_id_seq TO tcf_asset_app;
