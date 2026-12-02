-- A durable operation claim prevents a repeated request from changing a password twice.
-- Passwords and provider credentials must never be stored here or in audit detail.
CREATE TABLE email_password_resets (
  operation_id uuid PRIMARY KEY,
  address text NOT NULL,
  provider_name text NOT NULL,
  actor_id bigint NOT NULL REFERENCES users(id),
  status text NOT NULL CHECK (status IN ('STARTED', 'CHANGED', 'REFUSED', 'UNKNOWN')),
  started_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz
);
CREATE UNIQUE INDEX email_password_reset_active ON email_password_resets (lower(address)) WHERE status = 'STARTED';
GRANT SELECT, INSERT, UPDATE ON email_password_resets TO tcf_asset_app;
