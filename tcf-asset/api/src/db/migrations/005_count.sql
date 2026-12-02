-- 005 — the monthly count (รอบตรวจนับ).
--
-- The problem this exists to solve (spec §2): counts done on paper lost their
-- differences when somebody typed over the figure. So a counted figure is never
-- overwritten here. Each count is a new row in count_line_entries, and the
-- line only shows the latest one.

CREATE TABLE count_sessions (
  id                     bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  doc_no                 text NOT NULL UNIQUE,
  warehouse_id           bigint NOT NULL REFERENCES warehouses (id),
  period_year            integer NOT NULL CHECK (period_year BETWEEN 2000 AND 2999),
  period_month           smallint NOT NULL CHECK (period_month BETWEEN 1 AND 12),
  mode                   text NOT NULL CHECK (mode IN ('FREEZE', 'SNAPSHOT')),
  is_blind               boolean NOT NULL DEFAULT true,
  status                 text NOT NULL DEFAULT 'OPEN'
                           CHECK (status IN ('OPEN', 'COUNTING', 'REVIEW', 'ADJUSTED', 'CLOSED', 'CANCELLED')),
  snapshot_at            timestamptz NOT NULL DEFAULT now(),
  opened_by              bigint NOT NULL REFERENCES users (id),
  started_at             timestamptz,
  submitted_by           bigint REFERENCES users (id),
  submitted_at           timestamptz,
  approved_by            bigint REFERENCES users (id),
  approved_at            timestamptz,
  adjustment_document_id bigint REFERENCES stock_documents (id),
  closed_by              bigint REFERENCES users (id),
  closed_at              timestamptz,
  cancelled_by           bigint REFERENCES users (id),
  cancelled_at           timestamptz,
  cancel_reason          text,
  lines_total            integer CHECK (lines_total >= 0),
  lines_matched          integer CHECK (lines_matched >= 0 AND lines_matched <= lines_total),
  accuracy_rate          numeric(5, 2) CHECK (accuracy_rate BETWEEN 0 AND 100),
  created_at             timestamptz NOT NULL DEFAULT now(),
  updated_at             timestamptz NOT NULL DEFAULT now(),
  row_version            integer NOT NULL DEFAULT 1,
  UNIQUE (id, warehouse_id),
  CONSTRAINT count_sessions_segregation CHECK (approved_by IS NULL OR approved_by <> opened_by),
  CONSTRAINT count_sessions_approved_complete CHECK (
    status NOT IN ('ADJUSTED', 'CLOSED') OR (approved_by IS NOT NULL AND approved_at IS NOT NULL)
  ),
  CONSTRAINT count_sessions_closed_complete CHECK (
    status <> 'CLOSED' OR (closed_by IS NOT NULL AND closed_at IS NOT NULL AND accuracy_rate IS NOT NULL)
  ),
  CONSTRAINT count_sessions_cancelled_complete CHECK (
    status <> 'CANCELLED' OR (cancelled_by IS NOT NULL AND cancelled_at IS NOT NULL)
  )
);

COMMENT ON TABLE count_sessions IS 'One count of one warehouse for one calendar month (decision D6).';
COMMENT ON COLUMN count_sessions.mode IS 'FREEZE: no stock may move in the warehouse from OPEN until the count is approved. SNAPSHOT: stock may move; each line''s expected figure adds what moved after snapshot_at.';
COMMENT ON COLUMN count_sessions.is_blind IS 'Counters do not see the system figure while counting.';
COMMENT ON COLUMN count_sessions.snapshot_at IS 'When system_qty was taken. Never changes.';
COMMENT ON COLUMN count_sessions.accuracy_rate IS 'lines_matched / lines_total × 100 at close: the spec §3 inventory-accuracy KPI.';

-- BR-05: one live count per warehouse per month…
CREATE UNIQUE INDEX count_sessions_one_per_period ON count_sessions (warehouse_id, period_year, period_month)
  WHERE status <> 'CANCELLED';
-- …and one unfinished count per warehouse at any time.
CREATE UNIQUE INDEX count_sessions_one_open ON count_sessions (warehouse_id)
  WHERE status IN ('OPEN', 'COUNTING', 'REVIEW', 'ADJUSTED');

CREATE TRIGGER count_sessions_touch BEFORE UPDATE ON count_sessions
  FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

CREATE TABLE count_lines (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  session_id    bigint NOT NULL,
  warehouse_id  bigint NOT NULL,
  item_id       bigint NOT NULL REFERENCES items (id),
  location_id   bigint NOT NULL,
  system_qty    numeric(18, 3) NOT NULL CHECK (system_qty >= 0),
  movement_qty  numeric(18, 3) NOT NULL DEFAULT 0,
  expected_qty  numeric(18, 3) GENERATED ALWAYS AS (system_qty + movement_qty) STORED,
  counted_qty   numeric(18, 3) CHECK (counted_qty >= 0),
  recount_no    integer,
  variance_qty  numeric(18, 3) GENERATED ALWAYS AS (counted_qty - (system_qty + movement_qty)) STORED,
  needs_recount boolean NOT NULL DEFAULT false,
  reason_code   text CHECK (reason_code IN ('DAMAGED', 'LOST', 'EXPIRED', 'DATA_ERROR', 'COUNT_VARIANCE', 'OTHER')),
  note          text,
  counted_by    bigint REFERENCES users (id),
  counted_at    timestamptz,
  FOREIGN KEY (session_id, warehouse_id) REFERENCES count_sessions (id, warehouse_id),
  FOREIGN KEY (warehouse_id, location_id) REFERENCES locations (warehouse_id, id),
  UNIQUE (session_id, item_id, location_id),
  CONSTRAINT count_lines_other_needs_note CHECK (reason_code IS DISTINCT FROM 'OTHER' OR coalesce(btrim(note), '') <> '')
);

COMMENT ON COLUMN count_lines.system_qty IS 'The balance at snapshot_at. Never changes once written.';
COMMENT ON COLUMN count_lines.movement_qty IS 'SNAPSHOT mode only: net ledger movement at this location after snapshot_at, filled in at review. Zero under FREEZE.';
COMMENT ON COLUMN count_lines.counted_qty IS 'The latest entry in count_line_entries, kept here for reading. The database refuses any other value.';
COMMENT ON COLUMN count_lines.variance_qty IS 'Counted minus expected. Must have a reason before the count can be approved.';

CREATE TABLE count_line_entries (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  line_id     bigint NOT NULL REFERENCES count_lines (id),
  recount_no  integer NOT NULL CHECK (recount_no >= 0),
  counted_qty numeric(18, 3) NOT NULL CHECK (counted_qty >= 0),
  counted_by  bigint NOT NULL REFERENCES users (id),
  counted_at  timestamptz NOT NULL DEFAULT now(),
  note        text,
  UNIQUE (line_id, recount_no)
);

COMMENT ON TABLE count_line_entries IS 'Every figure anyone counted, in order, never edited. recount_no is set by the database: 0, 1, 2 …';

ALTER TABLE stock_documents ADD CONSTRAINT stock_documents_count_session_fk
  FOREIGN KEY (count_session_id) REFERENCES count_sessions (id);

ALTER TABLE period_locks ADD CONSTRAINT period_locks_count_session_fk
  FOREIGN KEY (count_session_id) REFERENCES count_sessions (id);
