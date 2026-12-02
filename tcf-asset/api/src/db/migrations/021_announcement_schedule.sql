-- Keep previous posts in the archive. Their original two-day display window
-- has already passed; new posts receive an explicit window at creation.
ALTER TABLE announcements
  ADD COLUMN starts_at timestamptz,
  ADD COLUMN ends_at timestamptz,
  ADD COLUMN all_departments boolean NOT NULL DEFAULT false;

ALTER TABLE announcements DISABLE TRIGGER announcements_append_only;
UPDATE announcements
SET starts_at = posted_at, ends_at = posted_at + interval '2 days';
ALTER TABLE announcements ENABLE TRIGGER announcements_append_only;

ALTER TABLE announcements
  ALTER COLUMN starts_at SET NOT NULL,
  ALTER COLUMN ends_at SET NOT NULL,
  ADD CONSTRAINT announcement_window CHECK (
    ends_at > starts_at AND ends_at <= starts_at + interval '2 days'
  );

CREATE INDEX announcements_active_window ON announcements (starts_at, ends_at, id);
