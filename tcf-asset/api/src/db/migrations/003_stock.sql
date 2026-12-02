-- 003 — stock: documents, their lines, the ledger, balances, tracked assets
-- and period locks. The rules that guard these tables are in 006.

CREATE TABLE stock_documents (
  id                         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  doc_no                     text NOT NULL UNIQUE,
  doc_type                   text NOT NULL CHECK (doc_type IN ('RECEIVE', 'ISSUE', 'TRANSFER', 'RETURN', 'ADJUST', 'SCRAP')),
  status                     text NOT NULL DEFAULT 'DRAFT'
                               CHECK (status IN ('DRAFT', 'WAITING_APPROVAL', 'APPROVED', 'IN_TRANSIT', 'POSTED', 'CANCELLED')),
  warehouse_id               bigint NOT NULL REFERENCES warehouses (id),
  to_warehouse_id            bigint REFERENCES warehouses (id),
  posting_date               date,
  ref_document_id            bigint REFERENCES stock_documents (id),
  reversal_of_id             bigint UNIQUE REFERENCES stock_documents (id),
  requisition_id             bigint,
  count_session_id           bigint,
  counterparty_department_id bigint REFERENCES departments (id),
  reason_code                text CHECK (reason_code IN ('DAMAGED', 'LOST', 'EXPIRED', 'DATA_ERROR', 'COUNT_VARIANCE', 'OTHER')),
  remark                     text,
  created_by                 bigint NOT NULL REFERENCES users (id),
  created_at                 timestamptz NOT NULL DEFAULT now(),
  updated_at                 timestamptz NOT NULL DEFAULT now(),
  submitted_at               timestamptz,
  approved_by                bigint REFERENCES users (id),
  approved_at                timestamptz,
  posted_by                  bigint REFERENCES users (id),
  posted_at                  timestamptz,
  received_by                bigint REFERENCES users (id),
  received_at                timestamptz,
  cancelled_by               bigint REFERENCES users (id),
  cancelled_at               timestamptz,
  cancel_reason              text,
  row_version                integer NOT NULL DEFAULT 1,

  UNIQUE (id, doc_type),
  UNIQUE (id, warehouse_id),
  UNIQUE (id, to_warehouse_id),

  CONSTRAINT stock_documents_transfer_target CHECK ((doc_type = 'TRANSFER') = (to_warehouse_id IS NOT NULL)),
  CONSTRAINT stock_documents_transfer_elsewhere CHECK (to_warehouse_id IS NULL OR to_warehouse_id <> warehouse_id),
  CONSTRAINT stock_documents_in_transit_is_transfer CHECK (status <> 'IN_TRANSIT' OR doc_type = 'TRANSFER'),
  CONSTRAINT stock_documents_reason_required CHECK ((doc_type IN ('ADJUST', 'SCRAP')) = (reason_code IS NOT NULL)),
  CONSTRAINT stock_documents_other_needs_remark CHECK (reason_code IS DISTINCT FROM 'OTHER' OR coalesce(btrim(remark), '') <> ''),
  CONSTRAINT stock_documents_return_refers CHECK ((doc_type = 'RETURN') = (ref_document_id IS NOT NULL)),
  CONSTRAINT stock_documents_requisition_is_issue CHECK (requisition_id IS NULL OR doc_type = 'ISSUE'),
  CONSTRAINT stock_documents_count_is_adjust CHECK (count_session_id IS NULL OR doc_type = 'ADJUST'),
  CONSTRAINT stock_documents_posted_complete CHECK (
    status NOT IN ('IN_TRANSIT', 'POSTED') OR (posting_date IS NOT NULL AND posted_by IS NOT NULL AND posted_at IS NOT NULL)
  ),
  CONSTRAINT stock_documents_received_complete CHECK (
    doc_type <> 'TRANSFER' OR status <> 'POSTED' OR reversal_of_id IS NOT NULL OR (received_by IS NOT NULL AND received_at IS NOT NULL)
  ),
  -- Adjustments and write-offs are always approved, and never by whoever raised them (BR-08).
  CONSTRAINT stock_documents_adjust_approved CHECK (
    doc_type NOT IN ('ADJUST', 'SCRAP') OR status NOT IN ('APPROVED', 'POSTED') OR approved_by IS NOT NULL
  ),
  CONSTRAINT stock_documents_segregation CHECK (
    doc_type NOT IN ('ADJUST', 'SCRAP') OR approved_by IS NULL OR approved_by <> created_by
  ),
  CONSTRAINT stock_documents_cancelled_complete CHECK (
    status <> 'CANCELLED' OR (cancelled_by IS NOT NULL AND cancelled_at IS NOT NULL)
  )
);

COMMENT ON TABLE stock_documents IS 'Anything that changes stock. A DRAFT changes nothing (BR-03); only POSTED — and IN_TRANSIT for the sending half of a transfer — reaches the ledger.';
COMMENT ON COLUMN stock_documents.doc_no IS 'Issued by the database on insert (BR-09); any value the caller supplies is replaced.';
COMMENT ON COLUMN stock_documents.posting_date IS 'The Bangkok business date the stock moved. Decides the period, so it is refused once that period is locked (BR-06).';
COMMENT ON COLUMN stock_documents.reversal_of_id IS 'Set on a document that undoes a POSTED one (BR-02). A document can be reversed once.';
COMMENT ON COLUMN stock_documents.counterparty_department_id IS 'Who the stock went to or came from: the requesting department on an ISSUE, the receiving one on a TRANSFER.';
COMMENT ON COLUMN stock_documents.row_version IS 'Optimistic lock (spec §11.1). Every update must name the version it read.';

CREATE INDEX stock_documents_queue ON stock_documents (status, warehouse_id, posted_at);
CREATE INDEX stock_documents_requisition ON stock_documents (requisition_id) WHERE requisition_id IS NOT NULL;

CREATE TABLE stock_document_lines (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  document_id     bigint NOT NULL,
  doc_type        text NOT NULL,
  warehouse_id    bigint NOT NULL,
  to_warehouse_id bigint,
  line_no         integer NOT NULL CHECK (line_no > 0),
  item_id         bigint NOT NULL REFERENCES items (id),
  unit_id         bigint NOT NULL,
  qty             numeric(18, 3) NOT NULL CHECK (qty > 0),
  factor_to_base  numeric(18, 6) NOT NULL CHECK (factor_to_base > 0),
  qty_base        numeric(18, 3) NOT NULL CHECK (qty_base > 0),
  location_id     bigint NOT NULL,
  to_location_id  bigint,
  adjust_sign     smallint CHECK (adjust_sign IN (-1, 1)),
  unit_cost       numeric(18, 4) CHECK (unit_cost >= 0),
  ref_line_id     bigint REFERENCES stock_document_lines (id),
  remark          text,

  -- The line carries its document's type and warehouses so the checks below
  -- can see them; the composite keys make it impossible for them to disagree.
  FOREIGN KEY (document_id, doc_type) REFERENCES stock_documents (id, doc_type),
  FOREIGN KEY (document_id, warehouse_id) REFERENCES stock_documents (id, warehouse_id),
  FOREIGN KEY (document_id, to_warehouse_id) REFERENCES stock_documents (id, to_warehouse_id),
  FOREIGN KEY (warehouse_id, location_id) REFERENCES locations (warehouse_id, id),
  FOREIGN KEY (to_warehouse_id, to_location_id) REFERENCES locations (warehouse_id, id),
  FOREIGN KEY (item_id, unit_id) REFERENCES item_units (item_id, unit_id),

  UNIQUE (document_id, line_no),
  UNIQUE (id, document_id, item_id),

  CONSTRAINT stock_document_lines_base_qty CHECK (qty_base = round(qty * factor_to_base, 3)),
  CONSTRAINT stock_document_lines_adjust_sign CHECK ((doc_type = 'ADJUST') = (adjust_sign IS NOT NULL)),
  CONSTRAINT stock_document_lines_transfer_only CHECK (doc_type = 'TRANSFER' OR (to_warehouse_id IS NULL AND to_location_id IS NULL)),
  CONSTRAINT stock_document_lines_transfer_target CHECK (doc_type <> 'TRANSFER' OR to_warehouse_id IS NOT NULL),
  CONSTRAINT stock_document_lines_return_refers CHECK ((doc_type = 'RETURN') = (ref_line_id IS NOT NULL))
);

COMMENT ON COLUMN stock_document_lines.qty IS 'In unit_id, as the person typed it.';
COMMENT ON COLUMN stock_document_lines.factor_to_base IS 'The conversion in force when the line was written, kept so history never changes if the item''s units do.';
COMMENT ON COLUMN stock_document_lines.qty_base IS 'qty converted to the item''s base unit (BR-10). What the ledger moves.';
COMMENT ON COLUMN stock_document_lines.to_location_id IS 'TRANSFER only: where it lands in the receiving warehouse. Chosen when the transfer is received.';
COMMENT ON COLUMN stock_document_lines.adjust_sign IS 'ADJUST only: +1 found, -1 missing. Every other type''s direction follows from the type.';
COMMENT ON COLUMN stock_document_lines.unit_cost IS 'Optional and unused for now: costing is out of this version, but what was typed is kept for later.';
COMMENT ON COLUMN stock_document_lines.ref_line_id IS 'RETURN only: the ISSUE line being returned. Returns may not exceed what that line issued.';

CREATE INDEX stock_document_lines_item ON stock_document_lines (item_id);

CREATE TABLE stock_balances (
  item_id      bigint NOT NULL REFERENCES items (id),
  warehouse_id bigint NOT NULL,
  location_id  bigint NOT NULL,
  qty          numeric(18, 3) NOT NULL DEFAULT 0 CHECK (qty >= 0),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (item_id, warehouse_id, location_id),
  FOREIGN KEY (warehouse_id, location_id) REFERENCES locations (warehouse_id, id)
);

COMMENT ON TABLE stock_balances IS 'On-hand quantity in base units. Written only by the ledger trigger (006), so it always equals the sum of the ledger. Never negative (BR-01).';

CREATE INDEX stock_balances_warehouse ON stock_balances (warehouse_id, item_id);

CREATE TABLE stock_ledger (
  id                         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  entry_at                   timestamptz NOT NULL DEFAULT now(),
  posting_date               date NOT NULL,
  item_id                    bigint NOT NULL REFERENCES items (id),
  warehouse_id               bigint NOT NULL,
  location_id                bigint NOT NULL,
  qty_change                 numeric(18, 3) NOT NULL CHECK (qty_change <> 0),
  balance_after              numeric(18, 3) NOT NULL CHECK (balance_after >= 0),
  movement_type              text NOT NULL CHECK (movement_type IN (
                               'RECEIPT', 'ISSUE', 'TRANSFER_OUT', 'TRANSFER_IN', 'RETURN', 'ADJUST_IN', 'ADJUST_OUT', 'SCRAP')),
  document_id                bigint NOT NULL REFERENCES stock_documents (id),
  document_line_id           bigint NOT NULL,
  counterparty_department_id bigint REFERENCES departments (id),
  unit_cost                  numeric(18, 4) CHECK (unit_cost >= 0),
  created_by                 bigint NOT NULL REFERENCES users (id),
  reversal_of_id             bigint UNIQUE REFERENCES stock_ledger (id),

  FOREIGN KEY (warehouse_id, location_id) REFERENCES locations (warehouse_id, id),
  FOREIGN KEY (document_line_id, document_id, item_id) REFERENCES stock_document_lines (id, document_id, item_id),

  CONSTRAINT stock_ledger_direction CHECK (
       reversal_of_id IS NOT NULL
    OR (movement_type IN ('RECEIPT', 'TRANSFER_IN', 'RETURN', 'ADJUST_IN') AND qty_change > 0)
    OR (movement_type IN ('ISSUE', 'TRANSFER_OUT', 'ADJUST_OUT', 'SCRAP') AND qty_change < 0)
  )
);

COMMENT ON TABLE stock_ledger IS 'Every movement, forever (BR-02). Insert only — corrections are new rows with reversal_of_id. Inserting a row is the one way stock changes: the trigger in 006 checks it and moves the balance in the same statement.';
COMMENT ON COLUMN stock_ledger.entry_at IS 'When it was recorded. Set by the database.';
COMMENT ON COLUMN stock_ledger.posting_date IS 'The business date, from the document. Orders reports "as of" a date.';
COMMENT ON COLUMN stock_ledger.balance_after IS 'The location''s balance straight after this row, set by the database. In recording order, not posting-date order.';

CREATE INDEX stock_ledger_item_card ON stock_ledger (item_id, warehouse_id, entry_at);
CREATE INDEX stock_ledger_document ON stock_ledger (document_id);
CREATE INDEX stock_ledger_period ON stock_ledger (warehouse_id, posting_date);
-- A line is posted once per direction. Reversals are separate rows and are
-- limited by the UNIQUE on reversal_of_id instead.
CREATE UNIQUE INDEX stock_ledger_line_once ON stock_ledger (document_line_id, movement_type)
  WHERE reversal_of_id IS NULL;

-- ── assets tracked piece by piece ─────────────────────────────────────────

CREATE TABLE asset_units (
  id                   bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  item_id              bigint NOT NULL,
  -- Always 'ASSET': makes the foreign key refuse a consumable.
  item_type            text NOT NULL DEFAULT 'ASSET' CHECK (item_type = 'ASSET'),
  asset_tag            text NOT NULL UNIQUE CHECK (asset_tag ~ '^[A-Z0-9][A-Z0-9_.-]{1,39}$'),
  serial_no            text,
  status               text NOT NULL CHECK (status IN ('IN_STOCK', 'IN_TRANSIT', 'ISSUED', 'REPAIR', 'DISPOSED')),
  warehouse_id         bigint REFERENCES warehouses (id),
  location_id          bigint,
  holder_user_id       bigint REFERENCES users (id),
  holder_department_id bigint REFERENCES departments (id),
  remark               text,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (item_id, item_type) REFERENCES items (id, item_type),
  FOREIGN KEY (warehouse_id, location_id) REFERENCES locations (warehouse_id, id),
  UNIQUE (item_id, serial_no),
  CONSTRAINT asset_units_in_stock_has_place CHECK (status <> 'IN_STOCK' OR (warehouse_id IS NOT NULL AND location_id IS NOT NULL)),
  CONSTRAINT asset_units_only_stock_has_location CHECK (status = 'IN_STOCK' OR location_id IS NULL),
  CONSTRAINT asset_units_issued_has_holder CHECK (status <> 'ISSUED' OR holder_department_id IS NOT NULL)
);

COMMENT ON TABLE asset_units IS 'One row per physical piece of an ASSET item (spec 6, confirmed 2026-09-19).';
COMMENT ON COLUMN asset_units.asset_tag IS 'The company''s own tag (รหัสครุภัณฑ์). Required on every movement of the piece (BR-12).';
COMMENT ON COLUMN asset_units.warehouse_id IS 'The warehouse that owns the piece, including while it is issued out or under repair.';

CREATE TRIGGER asset_units_touch BEFORE UPDATE ON asset_units
  FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

CREATE TABLE stock_document_line_serials (
  line_id       bigint NOT NULL REFERENCES stock_document_lines (id) ON DELETE CASCADE,
  asset_unit_id bigint NOT NULL REFERENCES asset_units (id),
  PRIMARY KEY (line_id, asset_unit_id)
);

COMMENT ON TABLE stock_document_line_serials IS 'Which pieces a line moves. For an ASSET item their number must equal the line''s qty_base before it can post.';

CREATE INDEX stock_document_line_serials_asset ON stock_document_line_serials (asset_unit_id);

-- ── closed periods ────────────────────────────────────────────────────────

CREATE TABLE period_locks (
  warehouse_id     bigint NOT NULL REFERENCES warehouses (id),
  period_year      integer NOT NULL CHECK (period_year BETWEEN 2000 AND 2999),
  period_month     smallint NOT NULL CHECK (period_month BETWEEN 1 AND 12),
  locked_at        timestamptz NOT NULL DEFAULT now(),
  locked_by        bigint NOT NULL REFERENCES users (id),
  count_session_id bigint,
  PRIMARY KEY (warehouse_id, period_year, period_month)
);

COMMENT ON TABLE period_locks IS 'Written when a monthly count closes. Locking a month also closes every month before it for that warehouse. There is no unlock from the application.';
