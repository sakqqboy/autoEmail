-- 016 — the presence each person deliberately shows in private chat.
--
-- Presence is an explicit preference, not an inference from the last request:
-- closing a laptop must not silently override somebody who chose Busy or
-- Offline. A person without a row has never chosen, so the API reports the
-- product default (online) without manufacturing database rows on reads.

CREATE TABLE chat_presence (
  user_id    bigint PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
  status     text NOT NULL CHECK (status IN ('online', 'busy', 'offline')),
  updated_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE chat_presence IS
  'The Available, Busy or Offline state a user explicitly selected for chat.';

GRANT SELECT, INSERT, UPDATE ON chat_presence TO tcf_asset_app;
