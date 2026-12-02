-- 012 — department announcements for TCF Connect.
--
-- Every department has an Announcement program. Somebody senior enough posts
-- from their own department, and chooses which departments the announcement is
-- addressed to; everyone in one of those departments reads it on their home
-- screen. Who may post is `src/auth/rank.ts` — it is a rank in the TCG
-- directory, not a role in this system, and it is checked at the API.
--
-- Append-only, like `direct_messages` in 011 and for the same reason: an
-- announcement people have already read must not quietly change or vanish
-- underneath them. Taking one down is not built; when it is, it will be a
-- `withdrawn_at` column and a route, not an UPDATE from a console.

CREATE TABLE announcements (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  -- The department it is posted *from*: whose Announcement program it belongs
  -- to, and the name the reader sees it under.
  department_id bigint NOT NULL REFERENCES departments (id),
  posted_by     bigint NOT NULL REFERENCES users (id),
  title         text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 200),
  body          text NOT NULL CHECK (char_length(btrim(body)) BETWEEN 1 AND 8000),
  posted_at     timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX announcements_by_department ON announcements (department_id, id DESC);

-- The departments an announcement is addressed to. A row per department rather
-- than an array so the reading query is a join the planner understands, and so
-- a department that is dropped from the reference data cannot leave an
-- announcement pointing at a number that means nothing.
CREATE TABLE announcement_audiences (
  announcement_id bigint NOT NULL REFERENCES announcements (id) ON DELETE CASCADE,
  department_id   bigint NOT NULL REFERENCES departments (id),
  PRIMARY KEY (announcement_id, department_id)
);

CREATE INDEX announcement_audiences_by_department
  ON announcement_audiences (department_id, announcement_id DESC);

CREATE TRIGGER announcements_append_only
  BEFORE UPDATE OR DELETE ON announcements
  FOR EACH ROW EXECUTE FUNCTION refuse_change();

COMMENT ON TABLE announcements IS
  'Department announcements shown in TCF Connect. Append-only; the audience is in announcement_audiences.';
COMMENT ON COLUMN announcements.department_id IS
  'The department that posted it — whose Announcement program it belongs to.';
COMMENT ON TABLE announcement_audiences IS
  'Which departments may read an announcement. Its author always may, whatever this says.';

GRANT SELECT, INSERT ON announcements TO tcf_asset_app;
GRANT USAGE, SELECT ON SEQUENCE announcements_id_seq TO tcf_asset_app;
GRANT SELECT, INSERT ON announcement_audiences TO tcf_asset_app;
