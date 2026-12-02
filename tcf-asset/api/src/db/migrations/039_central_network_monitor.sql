-- The API, through its office VPN, owns device checks. Desktop viewers cannot
-- claim office jobs. Internet measurements come only from the enrolled .10 agent.
CREATE TABLE network_monitor_runtime (
 id integer PRIMARY KEY CHECK (id=1),
 status text NOT NULL DEFAULT 'starting' CHECK(status IN ('starting','online','unavailable','disabled')),
 last_run_at timestamptz, last_success_at timestamptz, error text,
 discovery jsonb, discovery_requested_at timestamptz, discovery_requested_by bigint REFERENCES users(id),
 scanning boolean NOT NULL DEFAULT false,
 worker_token uuid, worker_until timestamptz
);
INSERT INTO network_monitor_runtime(id) VALUES(1);
CREATE TABLE network_printer_readings (
 device_id bigint PRIMARY KEY REFERENCES network_devices(id),
 checked_at timestamptz NOT NULL DEFAULT now(), reading jsonb NOT NULL
);
CREATE TABLE network_collector_enrollments (
 id uuid PRIMARY KEY, token_hash text NOT NULL UNIQUE CHECK(length(token_hash)=64),
 created_by bigint NOT NULL REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now(),
 expires_at timestamptz NOT NULL, used_at timestamptz
);
CREATE TABLE network_collectors (
 id uuid PRIMARY KEY, expected_ip inet NOT NULL CHECK(expected_ip='192.168.1.10'::inet),
 hostname text NOT NULL CHECK(char_length(hostname) BETWEEN 1 AND 120),
 token_hash text NOT NULL UNIQUE CHECK(length(token_hash)=64),
 enrolled_by bigint NOT NULL REFERENCES users(id), enrolled_at timestamptz NOT NULL DEFAULT now(),
 last_seen_at timestamptz, last_source_ip inet, last_sequence bigint NOT NULL DEFAULT 0,
 revoked_at timestamptz
);
CREATE UNIQUE INDEX network_one_office_collector ON network_collectors(expected_ip) WHERE revoked_at IS NULL;
CREATE TABLE network_internet_samples (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 collector_id uuid NOT NULL REFERENCES network_collectors(id),
 sequence bigint NOT NULL CHECK(sequence>0), at timestamptz NOT NULL DEFAULT now(),
 reachable boolean NOT NULL, latency_ms integer CHECK(latency_ms BETWEEN 0 AND 10000),
 download_mbps numeric CHECK(download_mbps BETWEEN 0 AND 100000),
 UNIQUE(collector_id,sequence),
 CHECK((reachable AND latency_ms IS NOT NULL) OR (NOT reachable AND latency_ms IS NULL AND download_mbps IS NULL))
);
CREATE INDEX network_internet_samples_recent ON network_internet_samples(at DESC);
CREATE TABLE network_hpe_connection (
 id integer PRIMARY KEY CHECK(id=1), email text, encrypted_tokens text,
 connected_by bigint REFERENCES users(id), updated_at timestamptz NOT NULL DEFAULT now(),
 snapshot jsonb NOT NULL DEFAULT '{"connected":false,"email":null,"lastSyncAt":null,"syncing":false,"error":null,"devices":[],"uplinks":[]}'::jsonb
);
INSERT INTO network_hpe_connection(id) VALUES(1);
-- Revoke any outstanding lease issued to a pre-centralization desktop.
UPDATE network_devices SET lease_token=NULL,lease_owner=NULL,lease_agent=NULL,lease_until=NULL;
GRANT SELECT,INSERT,UPDATE ON network_monitor_runtime,network_printer_readings,
 network_collector_enrollments,network_collectors,network_internet_samples,network_hpe_connection TO tcf_asset_app;
GRANT DELETE ON network_collector_enrollments,network_internet_samples TO tcf_asset_app;
GRANT USAGE,SELECT ON SEQUENCE network_internet_samples_id_seq TO tcf_asset_app;
