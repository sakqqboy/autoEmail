CREATE TABLE network_office_internet_readings (
  source_ip inet NOT NULL,
  measured_at timestamptz NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  collector_id uuid NOT NULL,
  hostname text NOT NULL,
  reachable boolean NOT NULL,
  latency_ms integer,
  download_mbps double precision,
  PRIMARY KEY (source_ip, measured_at)
);
GRANT SELECT, INSERT ON network_office_internet_readings TO tcf_asset_app;
