-- 020 — distinguish an ordinary batch from an operator's deliberate resend.
--
-- The central queue suppresses an identical document already sent to the same
-- employee. "Send again" is the explicit exception; recording that intent on
-- the durable job keeps a server restart from turning into an automatic retry.

ALTER TABLE mail_jobs
  ADD COLUMN allow_duplicate boolean NOT NULL DEFAULT false;
