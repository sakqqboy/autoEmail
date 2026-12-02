-- 013 — how far each person has read in each conversation.
--
-- `direct_messages` (011) is append-only and says nothing about reading, which
-- was enough while chat was a window opened from a department page. TCF
-- Connect's home screen now carries a chat icon with a count on it — how many
-- *people* have sent something not yet read — so the unread mark has to live
-- somewhere.
--
-- It is a high-water mark, not a flag per message. One row per pair per
-- direction, holding the id of the last message that side has read: messages
-- arrive in id order and reading is a thing you do to a conversation, not to
-- individual lines, so "everything up to here" is both smaller and closer to
-- what people mean. It also makes the unread count one comparison rather than a
-- join over every message.
--
-- Unlike everything else in this schema these rows are UPDATEd — that is the
-- point of them — so there is no `refuse_change` trigger here.

CREATE TABLE chat_reads (
  reader_user_id       bigint NOT NULL REFERENCES users (id),
  other_user_id        bigint NOT NULL REFERENCES users (id),
  last_read_message_id bigint NOT NULL REFERENCES direct_messages (id),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (reader_user_id, other_user_id),
  CHECK (reader_user_id <> other_user_id)
);

COMMENT ON TABLE chat_reads IS
  'How far a person has read in one conversation. A high-water mark, not a flag per message.';
COMMENT ON COLUMN chat_reads.last_read_message_id IS
  'The newest direct_messages.id this reader has seen from the other person. Never goes backwards.';

GRANT SELECT, INSERT, UPDATE ON chat_reads TO tcf_asset_app;
