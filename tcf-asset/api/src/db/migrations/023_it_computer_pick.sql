-- One IT employee claims each request. A senior IT employee may resolve a
-- claimed request even when another IT employee picked it.
ALTER TABLE it_computer_requests
  ADD COLUMN picked_by bigint REFERENCES users(id),
  ADD COLUMN picked_at timestamptz,
  ADD COLUMN failure_reason text,
  DROP CONSTRAINT it_computer_requests_status_check,
  ADD CONSTRAINT it_computer_requests_status_check
    CHECK (status IN ('REQUESTED', 'FULFILLED', 'UNABLE', 'CANCELLED')),
  ADD CONSTRAINT it_computer_requests_pick_pair
    CHECK ((picked_by IS NULL) = (picked_at IS NULL)),
  ADD CONSTRAINT it_computer_requests_failure_reason
    CHECK ((status = 'UNABLE' AND nullif(btrim(failure_reason), '') IS NOT NULL)
        OR (status <> 'UNABLE' AND failure_reason IS NULL));
