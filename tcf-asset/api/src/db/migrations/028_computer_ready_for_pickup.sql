-- Preparing a computer does not release its reservation or reduce physical stock.
ALTER TABLE it_computer_requests
  DROP CONSTRAINT it_computer_requests_status_check,
  ADD CONSTRAINT it_computer_requests_status_check
    CHECK (status IN ('REQUESTED', 'READY', 'FULFILLED', 'UNABLE', 'CANCELLED')),
  ADD COLUMN ready_by bigint REFERENCES users(id),
  ADD COLUMN ready_at timestamptz,
  ADD CONSTRAINT it_computer_requests_ready_pair CHECK ((ready_by IS NULL) = (ready_at IS NULL)),
  ADD CONSTRAINT it_computer_requests_ready_picked
    CHECK (status <> 'READY' OR (ready_by IS NOT NULL AND ready_at IS NOT NULL AND picked_by IS NOT NULL));
