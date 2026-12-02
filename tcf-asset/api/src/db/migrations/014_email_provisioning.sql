-- 014 — mailboxes for new employees (TCF Connect's "Email for New Employee").
--
-- HR fills in who has just joined and what their address should be; IT checks
-- the request and creates the mailboxes against the THAI DATA shared-email API.
-- The request is the paperwork of that exchange: who asked, who checked, what
-- was asked for, and what actually happened to each person.
--
-- ── The one rule this schema exists to keep ───────────────────────────────
--
-- **There is no password column, and there never may be.** A mailbox is opened
-- with a generated one-time password; it is handed to the operator who created
-- it and forgotten. The only record kept here is that the mailbox was created
-- and when. A column added later "so HR can look it up" turns this table into
-- a list of working credentials for every employee in the company — see
-- docs/EMAIL-PROVISIONING.md, which says the same thing in the same words.
--
-- The vendor's Bearer token is under the same rule. It is pasted by IT per
-- request, lives in memory for the length of one call, and is never written
-- anywhere — not here, not in the audit log, not in the request log.
--
-- ── Not soft-deleted ──────────────────────────────────────────────────────
--
-- The design note this was built from asks for `deleted_at`. Nothing else in
-- this schema soft-deletes, and a request that has created a mailbox cannot be
-- undone by hiding the row: the mailbox exists whatever this table says. HR
-- withdraws a request it no longer wants with CANCELLED, IT turns one down
-- with REJECTED, and both stay legible.

CREATE TABLE provisioning_requests (
  id                bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  -- The THAI DATA service the mailboxes belong to, recorded per request rather
  -- than read from the configuration when the request is listed: a request
  -- created against one service must not appear to have gone to another when
  -- the setting changes.
  service_id        text NOT NULL CHECK (btrim(service_id) <> ''),
  requested_by      bigint NOT NULL REFERENCES users (id),
  -- Whose department asked. Denormalised on purpose: it decides who may read
  -- the request afterwards, and the requester's own department may be changed
  -- by an administrator long after the mailboxes were made.
  requester_department_id bigint REFERENCES departments (id),
  status            text NOT NULL DEFAULT 'DRAFT'
                      CHECK (status IN ('DRAFT', 'SUBMITTED', 'APPROVED', 'PROCESSING',
                                        'COMPLETED', 'PARTIAL', 'FAILED', 'REJECTED', 'CANCELLED')),
  -- One sentence from HR saying what this batch is: "September intake", the
  -- name of the office, whatever makes it findable in a list a month later.
  note              text CHECK (note IS NULL OR char_length(btrim(note)) BETWEEN 1 AND 500),
  reviewed_by       bigint REFERENCES users (id),
  reviewed_at       timestamptz,
  -- Why it was turned down, or what IT noted when approving it. Shown to HR.
  review_note       text CHECK (review_note IS NULL OR char_length(btrim(review_note)) BETWEEN 1 AND 500),
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  CHECK ((reviewed_by IS NULL) = (reviewed_at IS NULL))
);

CREATE INDEX provisioning_requests_by_requester ON provisioning_requests (requested_by, id DESC);
CREATE INDEX provisioning_requests_by_status ON provisioning_requests (status, id DESC);

CREATE TRIGGER provisioning_requests_touch BEFORE UPDATE ON provisioning_requests
  FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

COMMENT ON TABLE provisioning_requests IS
  'A batch of mailboxes HR has asked IT to open. Holds no password and no vendor token.';
COMMENT ON COLUMN provisioning_requests.status IS
  'DRAFT → SUBMITTED → APPROVED → PROCESSING → COMPLETED | PARTIAL | FAILED. REJECTED and CANCELLED are the two ways it ends without mailboxes.';

CREATE TABLE provisioning_items (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  request_id      bigint NOT NULL REFERENCES provisioning_requests (id) ON DELETE CASCADE,
  line_no         integer NOT NULL CHECK (line_no > 0),
  -- The employee as the directory knows them, when HR picked them from it.
  -- Both are null for somebody TCG Workspace has not been told about yet,
  -- which is the ordinary case on the day before they start.
  employee_ref    text,
  employee_user_id bigint REFERENCES users (id),
  email_address   text NOT NULL CHECK (char_length(email_address) BETWEEN 6 AND 254),
  display_name    text NOT NULL CHECK (char_length(btrim(display_name)) BETWEEN 1 AND 120),
  job_title       text CHECK (job_title IS NULL OR char_length(btrim(job_title)) <= 120),
  department      text CHECK (department IS NULL OR char_length(btrim(department)) <= 120),
  start_date      date,
  note            text CHECK (note IS NULL OR char_length(btrim(note)) <= 500),
  status          text NOT NULL DEFAULT 'PENDING'
                    CHECK (status IN ('PENDING', 'CREATED', 'FAILED', 'SKIPPED')),
  -- What the vendor said when it refused, as the operator should read it.
  error_message   text,
  provisioned_at  timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (request_id, line_no),
  CHECK ((status = 'CREATED') = (provisioned_at IS NOT NULL))
);

-- One person cannot be asked for twice in the same request. Case-insensitive,
-- because a mail server does not distinguish `S.Marisa` from `s.marisa` and a
-- request that asks for both would create one mailbox and report two.
CREATE UNIQUE INDEX provisioning_items_address
  ON provisioning_items (request_id, lower(email_address));

CREATE INDEX provisioning_items_by_request ON provisioning_items (request_id, line_no);
CREATE INDEX provisioning_items_address_lookup ON provisioning_items (lower(email_address));

CREATE TRIGGER provisioning_items_touch BEFORE UPDATE ON provisioning_items
  FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

/*
 * A mailbox that exists cannot be un-made by editing this row.
 *
 * Once an item is CREATED its address, its name and its outcome are fixed:
 * the account is on somebody else's server, and a row that says otherwise is
 * a lie the next person to read the table will believe. Re-running a request
 * skips these rather than touching them (the service calls it idempotency,
 * §11 of the design note); this is what makes the skip mandatory rather than
 * a courtesy of whoever wrote the loop.
 */
CREATE FUNCTION provisioning_items_guard() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status = 'CREATED' THEN
    RAISE EXCEPTION 'mailbox % has been created; its record is final', OLD.email_address
      USING ERRCODE = 'TA002';
  END IF;
  IF NEW.request_id <> OLD.request_id OR NEW.line_no <> OLD.line_no THEN
    RAISE EXCEPTION 'a provisioning line stays in the request it was raised in'
      USING ERRCODE = 'TA002';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER provisioning_items_before_update BEFORE UPDATE ON provisioning_items
  FOR EACH ROW EXECUTE FUNCTION provisioning_items_guard();

COMMENT ON TABLE provisioning_items IS
  'One new employee and the mailbox asked for them. No password is stored: it is generated, handed over once and forgotten.';
COMMENT ON COLUMN provisioning_items.employee_ref IS
  'The id this person has in the directory, when HR picked them from it. Null for somebody not in it yet.';
COMMENT ON COLUMN provisioning_items.status IS
  'PENDING until IT runs it. CREATED once the vendor accepted it, FAILED with the reason, SKIPPED when the mailbox was already there.';

-- Both tables are written by the API's own role; neither may be rewritten by
-- it beyond the transitions above (migration 009's rule for the ledger does
-- not apply here — a request legitimately changes as it is reviewed and run).
GRANT SELECT, INSERT, UPDATE ON provisioning_requests TO tcf_asset_app;
GRANT USAGE, SELECT ON SEQUENCE provisioning_requests_id_seq TO tcf_asset_app;
GRANT SELECT, INSERT, UPDATE ON provisioning_items TO tcf_asset_app;
GRANT USAGE, SELECT ON SEQUENCE provisioning_items_id_seq TO tcf_asset_app;
