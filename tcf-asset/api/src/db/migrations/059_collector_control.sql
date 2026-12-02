-- Outbound-only Data Service control; no OS command or arbitrary payload.
CREATE TABLE network_collector_control (
  id uuid PRIMARY KEY,
  actor_id bigint NOT NULL REFERENCES users(id),
  credential_hash text NOT NULL,
  restart_public_key text NOT NULL,
  hostname text NOT NULL,
  version text NOT NULL,
  generation uuid NOT NULL,
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  ready boolean NOT NULL DEFAULT false
);
CREATE TABLE network_collector_commands (
  id uuid PRIMARY KEY,
  collector_id uuid NOT NULL REFERENCES network_collector_control(id),
  requested_by bigint NOT NULL REFERENCES users(id),
  expected_generation uuid NOT NULL,
  state text NOT NULL CHECK (state IN ('queued','accepted','completed','expired','failed')),
  requested_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  accepted_at timestamptz,
  completed_at timestamptz,
  completed_generation uuid,
  sealed_password jsonb,
  CHECK (expires_at > requested_at AND expires_at <= requested_at + interval '60 seconds')
);
CREATE UNIQUE INDEX network_collector_one_active ON network_collector_commands(collector_id) WHERE state IN ('queued','accepted');
CREATE TABLE network_collector_command_attempts (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  actor_id bigint NOT NULL REFERENCES users(id),
  attempted_at timestamptz NOT NULL DEFAULT now(),
  accepted boolean NOT NULL DEFAULT false
);
CREATE INDEX network_collector_command_rate ON network_collector_command_attempts(actor_id,attempted_at);
GRANT SELECT,INSERT,UPDATE ON network_collector_control,network_collector_commands,network_collector_command_attempts TO tcf_asset_app;
GRANT USAGE,SELECT ON SEQUENCE network_collector_command_attempts_id_seq TO tcf_asset_app;
