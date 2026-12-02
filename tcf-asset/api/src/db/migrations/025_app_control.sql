-- IT controls which TCF Connect programs may be opened on all workstations.
CREATE TABLE app_controls (
  module_id text PRIMARY KEY,
  enabled boolean NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by bigint NOT NULL REFERENCES users(id)
);

GRANT SELECT, INSERT, UPDATE ON app_controls TO tcf_asset_app;
