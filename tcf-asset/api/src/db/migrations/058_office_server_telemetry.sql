CREATE TABLE network_office_server_telemetry (
  server_id text PRIMARY KEY CHECK (server_id IN ('tcf-server', 'tcf-nas', 'vpn')),
  observed_at timestamptz NOT NULL,
  payload jsonb NOT NULL CHECK (jsonb_typeof(payload) = 'object')
);

GRANT SELECT, INSERT, UPDATE ON network_office_server_telemetry TO tcf_asset_app;
