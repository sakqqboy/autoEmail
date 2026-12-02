CREATE TABLE network_server_storage_history (
  server_id text NOT NULL CHECK (server_id IN ('tcf-server','tcf-nas')),
  sampled_at timestamptz NOT NULL,
  volume_layout text NOT NULL,
  used_bytes bigint NOT NULL CHECK (used_bytes >= 0),
  PRIMARY KEY (server_id, sampled_at)
);
GRANT SELECT, INSERT, DELETE ON network_server_storage_history TO tcf_asset_app;
