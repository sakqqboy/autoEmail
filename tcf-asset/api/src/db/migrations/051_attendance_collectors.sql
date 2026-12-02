-- Inbound office collectors do not enable any central LAN/VPN/SSH reader.
CREATE TABLE attendance_collectors (
 terminal_id text PRIMARY KEY CHECK(terminal_id='tcf'),
 collector_id uuid NOT NULL,
 actor_id bigint NOT NULL REFERENCES users(id),
 received_at timestamptz NOT NULL DEFAULT now(),
 observed_at timestamptz NOT NULL,
 caught_up_at timestamptz,
 pending integer NOT NULL CHECK(pending>=0),
 ready boolean NOT NULL
);
CREATE TABLE attendance_ingest_receipts (
 collector_id uuid NOT NULL,
 batch_id uuid NOT NULL,
 terminal_id text NOT NULL CHECK(terminal_id='tcf'),
 payload_hash text NOT NULL,
 received integer NOT NULL,
 added integer NOT NULL,
 received_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(collector_id,batch_id)
);
GRANT SELECT,INSERT,UPDATE ON attendance_collectors TO tcf_asset_app;
GRANT SELECT,INSERT ON attendance_ingest_receipts TO tcf_asset_app;
CREATE TRIGGER attendance_receipts_append_only BEFORE UPDATE OR DELETE ON attendance_ingest_receipts FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER attendance_receipts_no_truncate BEFORE TRUNCATE ON attendance_ingest_receipts FOR EACH STATEMENT EXECUTE FUNCTION refuse_change();
