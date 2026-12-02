ALTER TABLE network_office_collectors ADD COLUMN local_state jsonb;
ALTER TABLE network_office_collectors ADD COLUMN local_state_at timestamptz;
