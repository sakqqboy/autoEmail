-- Inbound snapshots only. This does not enable central LAN, VPN or SSH readers.
CREATE TABLE network_office_collectors (
 id uuid PRIMARY KEY, actor_id bigint NOT NULL REFERENCES users(id),
 received_at timestamptz NOT NULL DEFAULT now(), observed_at timestamptz NOT NULL,
 pending integer NOT NULL CHECK(pending>=0), error text
);
CREATE TABLE network_office_batches (
 collector_id uuid NOT NULL, batch_id uuid NOT NULL, payload_hash text NOT NULL,
 received integer NOT NULL, received_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(collector_id,batch_id)
);
CREATE TABLE network_office_snapshots (
 collector_id uuid NOT NULL, id uuid NOT NULL, observed_at timestamptz NOT NULL,
 payload_hash text NOT NULL, payload jsonb NOT NULL, received_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(collector_id,id)
);
CREATE INDEX network_office_snapshots_recent ON network_office_snapshots(observed_at DESC);
CREATE TABLE network_office_sources (
 source text PRIMARY KEY CHECK(source IN ('hpe','discovery')), observed_at timestamptz NOT NULL,
 collector_id uuid NOT NULL, payload jsonb NOT NULL
);
CREATE TABLE network_office_requests (
 id uuid PRIMARY KEY, requested_by bigint NOT NULL REFERENCES users(id), requested_at timestamptz NOT NULL DEFAULT now(),
 completed_at timestamptz
);
GRANT SELECT,INSERT,UPDATE ON network_office_collectors,network_office_sources,network_office_requests TO tcf_asset_app;
GRANT SELECT,INSERT ON network_office_batches,network_office_snapshots TO tcf_asset_app;
CREATE TRIGGER network_batches_append_only BEFORE UPDATE OR DELETE ON network_office_batches FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER network_snapshots_append_only BEFORE UPDATE OR DELETE ON network_office_snapshots FOR EACH ROW EXECUTE FUNCTION refuse_change();
