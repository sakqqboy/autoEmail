-- 011 — private, cross-department chat for TCF Connect.
--
-- A message is visible only to its sender and recipient at the API layer. The
-- table is append-only: chat history cannot be silently rewritten or removed.

CREATE TABLE direct_messages (
  id                bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  sender_user_id    bigint NOT NULL REFERENCES users (id),
  recipient_user_id bigint NOT NULL REFERENCES users (id),
  body              text NOT NULL CHECK (char_length(btrim(body)) BETWEEN 1 AND 4000),
  sent_at           timestamptz NOT NULL DEFAULT now(),
  CHECK (sender_user_id <> recipient_user_id)
);

CREATE INDEX direct_messages_conversation
  ON direct_messages (LEAST(sender_user_id, recipient_user_id), GREATEST(sender_user_id, recipient_user_id), id);

CREATE TRIGGER direct_messages_append_only
  BEFORE UPDATE OR DELETE ON direct_messages
  FOR EACH ROW EXECUTE FUNCTION refuse_change();

COMMENT ON TABLE direct_messages IS
  'Private TCF Connect chat. Rows are append-only and routes expose them only to one of the two participants.';

GRANT SELECT, INSERT ON direct_messages TO tcf_asset_app;
GRANT USAGE, SELECT ON SEQUENCE direct_messages_id_seq TO tcf_asset_app;
