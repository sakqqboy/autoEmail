-- Online is a live application session, not a permanent profile preference.
CREATE TABLE chat_presence_sessions (
 user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 session_id uuid NOT NULL,
 last_seen_at timestamptz NOT NULL DEFAULT now(),
 closed_at timestamptz,
 PRIMARY KEY(user_id,session_id)
);
CREATE INDEX chat_presence_sessions_live ON chat_presence_sessions(user_id,last_seen_at) WHERE closed_at IS NULL;
GRANT SELECT,INSERT,UPDATE,DELETE ON chat_presence_sessions TO tcf_asset_app;
COMMENT ON TABLE chat_presence_sessions IS 'Server-timed application heartbeats; a closed session cannot be revived by a delayed heartbeat.';
