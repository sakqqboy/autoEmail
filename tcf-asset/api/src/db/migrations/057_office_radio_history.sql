CREATE TABLE network_office_radio_history (
  collector_id uuid NOT NULL,
  measured_at timestamptz NOT NULL,
  readings jsonb NOT NULL CHECK (jsonb_typeof(readings) = 'array'),
  PRIMARY KEY (collector_id, measured_at)
);

GRANT SELECT, INSERT ON network_office_radio_history TO tcf_asset_app;
