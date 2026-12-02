-- 004 — requisitions (ใบขอเบิก) and their approvals.
--
-- A requisition moves no stock. Stock moves when the owning warehouse issues
-- against it, through an ISSUE stock document that names it.

CREATE TABLE requisitions (
  id                      bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  doc_no                  text NOT NULL UNIQUE,
  requester_id            bigint NOT NULL REFERENCES users (id),
  requester_department_id bigint NOT NULL REFERENCES departments (id),
  source_warehouse_id     bigint NOT NULL REFERENCES warehouses (id),
  is_cross_department     boolean NOT NULL,
  need_by_date            date,
  purpose                 text NOT NULL CHECK (btrim(purpose) <> ''),
  status                  text NOT NULL DEFAULT 'DRAFT' CHECK (status IN (
                            'DRAFT', 'SUBMITTED', 'APPROVED_BY_REQUESTER_DEPT', 'APPROVED',
                            'PARTIALLY_ISSUED', 'ISSUED', 'RECEIVED', 'REJECTED', 'CANCELLED')),
  submitted_at            timestamptz,
  approved_at             timestamptz,
  rejected_by             bigint REFERENCES users (id),
  rejected_at             timestamptz,
  rejection_reason        text,
  short_closed_by         bigint REFERENCES users (id),
  short_closed_at         timestamptz,
  short_close_reason      text,
  received_at             timestamptz,
  cancelled_at            timestamptz,
  cancel_reason           text,
  created_at              timestamptz NOT NULL DEFAULT now(),
  updated_at              timestamptz NOT NULL DEFAULT now(),
  row_version             integer NOT NULL DEFAULT 1,
  CONSTRAINT requisitions_rejection_explained CHECK (
    status <> 'REJECTED' OR (rejected_by IS NOT NULL AND rejected_at IS NOT NULL AND coalesce(btrim(rejection_reason), '') <> '')
  ),
  CONSTRAINT requisitions_short_close_explained CHECK (
    short_closed_at IS NULL OR (short_closed_by IS NOT NULL AND coalesce(btrim(short_close_reason), '') <> '')
  ),
  CONSTRAINT requisitions_received_complete CHECK (status <> 'RECEIVED' OR received_at IS NOT NULL),
  CONSTRAINT requisitions_cancelled_complete CHECK (status <> 'CANCELLED' OR cancelled_at IS NOT NULL)
);

COMMENT ON TABLE requisitions IS 'A request for stock from one warehouse. Cross-department requests always need the owning department''s approval (BR-07).';
COMMENT ON COLUMN requisitions.requester_department_id IS 'Must be the requester''s own department when the requisition is created; the database refuses anything else.';
COMMENT ON COLUMN requisitions.is_cross_department IS 'Set by the database from the warehouse''s owner. Never taken from the caller.';
COMMENT ON COLUMN requisitions.short_closed_at IS 'Set when a PARTIALLY_ISSUED requisition is closed without the rest (spec 8.3). Its status becomes ISSUED.';

CREATE INDEX requisitions_warehouse_queue ON requisitions (source_warehouse_id, status);
CREATE INDEX requisitions_requester ON requisitions (requester_id, status);
CREATE INDEX requisitions_department_queue ON requisitions (requester_department_id, status);

CREATE TRIGGER requisitions_touch BEFORE UPDATE ON requisitions
  FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

CREATE TABLE requisition_lines (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  requisition_id bigint NOT NULL REFERENCES requisitions (id),
  line_no        integer NOT NULL CHECK (line_no > 0),
  item_id        bigint NOT NULL,
  unit_id        bigint NOT NULL,
  factor_to_base numeric(18, 6) NOT NULL CHECK (factor_to_base > 0),
  qty_requested  numeric(18, 3) NOT NULL CHECK (qty_requested > 0),
  qty_approved   numeric(18, 3) CHECK (qty_approved >= 0),
  qty_issued     numeric(18, 3) NOT NULL DEFAULT 0 CHECK (qty_issued >= 0),
  remark         text,
  FOREIGN KEY (item_id, unit_id) REFERENCES item_units (item_id, unit_id),
  UNIQUE (requisition_id, line_no),
  CONSTRAINT requisition_lines_approve_within_request CHECK (qty_approved IS NULL OR qty_approved <= qty_requested),
  CONSTRAINT requisition_lines_issue_within_approval CHECK (qty_issued <= coalesce(qty_approved, 0))
);

COMMENT ON COLUMN requisition_lines.qty_approved IS 'Set by the approver; may be lower than requested. Every quantity on this line is in unit_id.';
COMMENT ON COLUMN requisition_lines.qty_issued IS 'Running total issued against this line. Only ever grows.';

CREATE TABLE requisition_approvals (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  requisition_id bigint NOT NULL REFERENCES requisitions (id),
  step_no        smallint NOT NULL CHECK (step_no IN (1, 2)),
  step           text NOT NULL CHECK (step IN ('REQUESTER_DEPARTMENT', 'OWNER_DEPARTMENT')),
  approver_id    bigint NOT NULL REFERENCES users (id),
  acted_as_role  text NOT NULL REFERENCES roles (code),
  action         text NOT NULL CHECK (action IN ('APPROVE', 'REJECT')),
  comment        text,
  acted_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (requisition_id, step_no),
  CONSTRAINT requisition_approvals_step_matches CHECK ((step_no = 1) = (step = 'REQUESTER_DEPARTMENT')),
  CONSTRAINT requisition_approvals_reject_explained CHECK (action <> 'REJECT' OR coalesce(btrim(comment), '') <> '')
);

COMMENT ON TABLE requisition_approvals IS 'One decision per step, never edited. Step 1 (requester''s department) is optional by setting; step 2 (owning department) always happens (BR-07).';

ALTER TABLE stock_documents ADD CONSTRAINT stock_documents_requisition_fk
  FOREIGN KEY (requisition_id) REFERENCES requisitions (id);

ALTER TABLE stock_document_lines
  ADD COLUMN requisition_line_id bigint REFERENCES requisition_lines (id),
  ADD CONSTRAINT stock_document_lines_requisition_is_issue CHECK (requisition_line_id IS NULL OR doc_type = 'ISSUE');

COMMENT ON COLUMN stock_document_lines.requisition_line_id IS 'ISSUE only: the requisition line this line fills, in the same unit.';

CREATE INDEX stock_document_lines_requisition_line ON stock_document_lines (requisition_line_id)
  WHERE requisition_line_id IS NOT NULL;
