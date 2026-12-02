-- 006 — the rules the database enforces itself.
--
-- The API checks all of these first, so a person sees a clear message. These
-- are the second line: they hold even if the API has a bug, and they are the
-- only thing that settles two requests racing each other.
--
-- Contents
--   1. document numbers (BR-09)
--   2. nothing is deleted, and history is append-only (BR-02)
--   3. master data that history depends on stops changing once used
--   4. stock documents: numbering, allowed status changes, frozen lines
--   5. the ledger: the only way stock moves (BR-01, 03, 04, 06, 10, 12)
--   6. requisitions (BR-07)
--   7. counts (spec 8.7)
--
-- Lock order, for anyone adding to this: a count opening takes its warehouse
-- FOR NO KEY UPDATE; every ledger insert takes it FOR SHARE. So a count cannot
-- snapshot a balance that a posting is still changing, and a posting cannot
-- slip into a warehouse that has just been frozen. Ledger rows for one document
-- should be inserted ordered by (item_id, location_id) to avoid deadlocks.

-- ═══ 1. document numbers ═══════════════════════════════════════════════════

CREATE TABLE document_sequences (
  prefix     text NOT NULL CHECK (prefix IN ('RCV', 'ISS', 'TRF', 'RTN', 'ADJ', 'SCR', 'REQ', 'CNT')),
  period_key text NOT NULL CHECK (period_key ~ '^[0-9]{6}$'),
  last_no    integer NOT NULL CHECK (last_no > 0),
  PRIMARY KEY (prefix, period_key)
);

COMMENT ON TABLE document_sequences IS 'Last number issued per prefix per Bangkok month. The upsert in next_doc_no() takes the row lock, so simultaneous requests queue rather than collide, and a rolled-back transaction gives its number back.';

CREATE FUNCTION next_doc_no(p_prefix text) RETURNS text
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  v_period text := to_char(bangkok_today(), 'YYYYMM');
  v_no     integer;
BEGIN
  INSERT INTO document_sequences AS s (prefix, period_key, last_no)
  VALUES (p_prefix, v_period, 1)
  ON CONFLICT (prefix, period_key) DO UPDATE SET last_no = s.last_no + 1
  RETURNING s.last_no INTO v_no;
  -- At least four digits, never truncated: the 10,000th is 10000, not 1000.
  RETURN p_prefix || '-' || v_period || '-' || lpad(v_no::text, greatest(4, length(v_no::text)), '0');
END $$;

COMMENT ON FUNCTION next_doc_no(text) IS 'e.g. REQ-202609-0001. Called by the insert triggers below; callers never choose a number.';

-- ═══ 2. nothing is deleted; history is append-only ═════════════════════════

CREATE FUNCTION refuse_delete() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% rows are never deleted; cancel or deactivate instead', TG_TABLE_NAME
    USING ERRCODE = 'TA001';
END $$;

CREATE TRIGGER stock_ledger_append_only BEFORE UPDATE OR DELETE ON stock_ledger
  FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER stock_ledger_no_truncate BEFORE TRUNCATE ON stock_ledger
  FOR EACH STATEMENT EXECUTE FUNCTION refuse_change();
CREATE TRIGGER requisition_approvals_append_only BEFORE UPDATE OR DELETE ON requisition_approvals
  FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER count_line_entries_append_only BEFORE UPDATE OR DELETE ON count_line_entries
  FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER period_locks_append_only BEFORE UPDATE OR DELETE ON period_locks
  FOR EACH ROW EXECUTE FUNCTION refuse_change();

CREATE TRIGGER stock_documents_no_delete BEFORE DELETE ON stock_documents
  FOR EACH ROW EXECUTE FUNCTION refuse_delete();
CREATE TRIGGER requisitions_no_delete BEFORE DELETE ON requisitions
  FOR EACH ROW EXECUTE FUNCTION refuse_delete();
CREATE TRIGGER count_sessions_no_delete BEFORE DELETE ON count_sessions
  FOR EACH ROW EXECUTE FUNCTION refuse_delete();
CREATE TRIGGER departments_no_delete BEFORE DELETE ON departments
  FOR EACH ROW EXECUTE FUNCTION refuse_delete();
CREATE TRIGGER warehouses_no_delete BEFORE DELETE ON warehouses
  FOR EACH ROW EXECUTE FUNCTION refuse_delete();
CREATE TRIGGER users_no_delete BEFORE DELETE ON users
  FOR EACH ROW EXECUTE FUNCTION refuse_delete();

-- ═══ 3. master data that history depends on ════════════════════════════════

CREATE FUNCTION items_guard() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.base_unit_id <> OLD.base_unit_id OR NEW.item_type <> OLD.item_type)
     AND EXISTS (SELECT 1 FROM stock_document_lines WHERE item_id = OLD.id) THEN
    RAISE EXCEPTION 'item % has moved; its base unit and type are fixed', OLD.code USING ERRCODE = 'TA002';
  END IF;
  IF NEW.base_unit_id <> OLD.base_unit_id AND EXISTS (
    SELECT 1 FROM item_units WHERE item_id = NEW.id AND unit_id = NEW.base_unit_id AND factor_to_base <> 1
  ) THEN
    RAISE EXCEPTION 'the base unit of % must have factor 1', NEW.code USING ERRCODE = 'TA020';
  END IF;
  IF NEW.item_type = 'ASSET' AND EXISTS (
    SELECT 1 FROM item_units WHERE item_id = NEW.id AND factor_to_base <> trunc(factor_to_base)
  ) THEN
    RAISE EXCEPTION 'asset % can only be counted in whole pieces', NEW.code USING ERRCODE = 'TA020';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER items_rules BEFORE UPDATE ON items
  FOR EACH ROW EXECUTE FUNCTION items_guard();

CREATE FUNCTION item_units_guard() RETURNS trigger
  LANGUAGE plpgsql AS $$
DECLARE
  v_item items%ROWTYPE;
BEGIN
  IF TG_OP IN ('UPDATE', 'DELETE') AND (
       EXISTS (SELECT 1 FROM stock_document_lines WHERE item_id = OLD.item_id AND unit_id = OLD.unit_id)
    OR EXISTS (SELECT 1 FROM requisition_lines WHERE item_id = OLD.item_id AND unit_id = OLD.unit_id)
  ) THEN
    RAISE EXCEPTION 'this unit has been used for the item; its conversion is fixed' USING ERRCODE = 'TA002';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  SELECT * INTO v_item FROM items WHERE id = NEW.item_id;
  IF NEW.unit_id = v_item.base_unit_id AND NEW.factor_to_base <> 1 THEN
    RAISE EXCEPTION 'the base unit of % must have factor 1', v_item.code USING ERRCODE = 'TA020';
  END IF;
  IF v_item.item_type = 'ASSET' AND NEW.factor_to_base <> trunc(NEW.factor_to_base) THEN
    RAISE EXCEPTION 'asset % can only be counted in whole pieces', v_item.code USING ERRCODE = 'TA020';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER item_units_rules BEFORE INSERT OR UPDATE OR DELETE ON item_units
  FOR EACH ROW EXECUTE FUNCTION item_units_guard();

-- ═══ 4. stock documents ════════════════════════════════════════════════════

CREATE FUNCTION stock_documents_before_insert() RETURNS trigger
  LANGUAGE plpgsql AS $$
DECLARE
  v_original stock_documents%ROWTYPE;
BEGIN
  IF NEW.status <> 'DRAFT' THEN
    RAISE EXCEPTION 'a stock document starts as DRAFT' USING ERRCODE = 'TA003';
  END IF;
  NEW.doc_no := next_doc_no(CASE NEW.doc_type
    WHEN 'RECEIVE' THEN 'RCV' WHEN 'ISSUE' THEN 'ISS' WHEN 'TRANSFER' THEN 'TRF'
    WHEN 'RETURN' THEN 'RTN' WHEN 'ADJUST' THEN 'ADJ' ELSE 'SCR' END);
  NEW.row_version := 1;
  NEW.created_at := now();

  IF NEW.reversal_of_id IS NOT NULL THEN
    SELECT * INTO v_original FROM stock_documents WHERE id = NEW.reversal_of_id;
    IF v_original.status IS DISTINCT FROM 'POSTED' OR v_original.reversal_of_id IS NOT NULL
       OR v_original.doc_type <> NEW.doc_type OR v_original.warehouse_id <> NEW.warehouse_id
       OR v_original.to_warehouse_id IS DISTINCT FROM NEW.to_warehouse_id THEN
      RAISE EXCEPTION 'a reversal must mirror a posted document that is not itself a reversal' USING ERRCODE = 'TA020';
    END IF;
  END IF;

  IF NEW.requisition_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM requisitions WHERE id = NEW.requisition_id AND source_warehouse_id = NEW.warehouse_id
  ) THEN
    RAISE EXCEPTION 'an issue against a requisition must come from the warehouse it asked' USING ERRCODE = 'TA020';
  END IF;

  IF NEW.doc_type = 'RETURN' AND NOT EXISTS (
    SELECT 1 FROM stock_documents
    WHERE id = NEW.ref_document_id AND doc_type = 'ISSUE' AND status = 'POSTED' AND warehouse_id = NEW.warehouse_id
  ) THEN
    RAISE EXCEPTION 'a return must refer to a posted issue from the same warehouse' USING ERRCODE = 'TA020';
  END IF;

  IF NEW.count_session_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM count_sessions WHERE id = NEW.count_session_id AND warehouse_id = NEW.warehouse_id
  ) THEN
    RAISE EXCEPTION 'a count adjustment belongs to that count''s warehouse' USING ERRCODE = 'TA020';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER stock_documents_insert BEFORE INSERT ON stock_documents
  FOR EACH ROW EXECUTE FUNCTION stock_documents_before_insert();

CREATE FUNCTION stock_documents_before_update() RETURNS trigger
  LANGUAGE plpgsql AS $$
DECLARE
  v_allowed boolean;
BEGIN
  IF OLD.status IN ('POSTED', 'CANCELLED') THEN
    RAISE EXCEPTION 'stock document % is % and final', OLD.doc_no, OLD.status USING ERRCODE = 'TA002';
  END IF;
  IF NEW.doc_no <> OLD.doc_no OR NEW.doc_type <> OLD.doc_type OR NEW.warehouse_id <> OLD.warehouse_id
     OR NEW.to_warehouse_id IS DISTINCT FROM OLD.to_warehouse_id OR NEW.reversal_of_id IS DISTINCT FROM OLD.reversal_of_id
     OR NEW.created_by <> OLD.created_by OR NEW.created_at <> OLD.created_at THEN
    RAISE EXCEPTION 'the identity of stock document % never changes', OLD.doc_no USING ERRCODE = 'TA002';
  END IF;
  IF OLD.status <> 'DRAFT' AND (
       NEW.ref_document_id IS DISTINCT FROM OLD.ref_document_id OR NEW.requisition_id IS DISTINCT FROM OLD.requisition_id
    OR NEW.count_session_id IS DISTINCT FROM OLD.count_session_id OR NEW.reason_code IS DISTINCT FROM OLD.reason_code
    OR NEW.counterparty_department_id IS DISTINCT FROM OLD.counterparty_department_id
  ) THEN
    RAISE EXCEPTION 'only a draft can be edited' USING ERRCODE = 'TA002';
  END IF;
  IF OLD.posting_date IS NOT NULL AND NEW.posting_date IS DISTINCT FROM OLD.posting_date THEN
    RAISE EXCEPTION 'the posting date of % is fixed once set', OLD.doc_no USING ERRCODE = 'TA002';
  END IF;

  IF NEW.status <> OLD.status THEN
    v_allowed := CASE OLD.status
      WHEN 'DRAFT' THEN
           NEW.status = 'CANCELLED'
        OR (NEW.status = 'WAITING_APPROVAL' AND OLD.doc_type IN ('ADJUST', 'SCRAP'))
        OR (NEW.status = 'IN_TRANSIT' AND OLD.doc_type = 'TRANSFER' AND OLD.reversal_of_id IS NULL)
        OR (NEW.status = 'POSTED' AND (OLD.doc_type IN ('RECEIVE', 'ISSUE', 'RETURN')
                                       OR (OLD.doc_type = 'TRANSFER' AND OLD.reversal_of_id IS NOT NULL)))
      WHEN 'WAITING_APPROVAL' THEN NEW.status IN ('APPROVED', 'DRAFT', 'CANCELLED')
      WHEN 'APPROVED' THEN NEW.status IN ('POSTED', 'CANCELLED')
      WHEN 'IN_TRANSIT' THEN NEW.status = 'POSTED'
      ELSE false
    END;
    IF NOT v_allowed THEN
      RAISE EXCEPTION 'stock document % cannot go from % to %', OLD.doc_no, OLD.status, NEW.status USING ERRCODE = 'TA003';
    END IF;
  END IF;

  IF NEW.posting_date IS NOT NULL AND NEW.posting_date > bangkok_today() THEN
    RAISE EXCEPTION 'posting date % is in the future', NEW.posting_date USING ERRCODE = 'TA020';
  END IF;

  NEW.row_version := OLD.row_version + 1;
  RETURN NEW;
END $$;

CREATE TRIGGER stock_documents_update BEFORE UPDATE ON stock_documents
  FOR EACH ROW EXECUTE FUNCTION stock_documents_before_update();

CREATE FUNCTION stock_document_lines_guard() RETURNS trigger
  LANGUAGE plpgsql AS $$
DECLARE
  v_status   text;
  v_document stock_documents%ROWTYPE;
BEGIN
  SELECT * INTO v_document FROM stock_documents WHERE id = coalesce(NEW.document_id, OLD.document_id);
  v_status := v_document.status;

  -- Receiving a transfer chooses where it lands; nothing else about the line moves.
  IF TG_OP = 'UPDATE' AND v_status = 'IN_TRANSIT'
     AND (to_jsonb(NEW) - 'to_location_id') = (to_jsonb(OLD) - 'to_location_id') THEN
    RETURN NEW;
  END IF;
  IF v_status <> 'DRAFT' THEN
    RAISE EXCEPTION 'the lines of % (%) can no longer change', v_document.doc_no, v_status USING ERRCODE = 'TA002';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;

  IF (SELECT item_type FROM items WHERE id = NEW.item_id) = 'ASSET' AND NEW.qty_base <> trunc(NEW.qty_base) THEN
    RAISE EXCEPTION 'assets move in whole pieces' USING ERRCODE = 'TA020';
  END IF;
  IF NEW.doc_type = 'RETURN' AND NOT EXISTS (
    SELECT 1 FROM stock_document_lines issued
    WHERE issued.id = NEW.ref_line_id AND issued.document_id = v_document.ref_document_id AND issued.item_id = NEW.item_id
  ) THEN
    RAISE EXCEPTION 'a return line must refer to a line of the issue it returns, for the same item' USING ERRCODE = 'TA020';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER stock_document_lines_rules BEFORE INSERT OR UPDATE OR DELETE ON stock_document_lines
  FOR EACH ROW EXECUTE FUNCTION stock_document_lines_guard();

CREATE FUNCTION stock_document_line_serials_guard() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  IF (SELECT d.status FROM stock_document_lines l JOIN stock_documents d ON d.id = l.document_id
      WHERE l.id = coalesce(NEW.line_id, OLD.line_id)) <> 'DRAFT' THEN
    RAISE EXCEPTION 'the pieces on a line are fixed once it leaves draft' USING ERRCODE = 'TA002';
  END IF;
  IF TG_OP = 'INSERT' AND NOT EXISTS (
    SELECT 1 FROM stock_document_lines l JOIN asset_units a ON a.item_id = l.item_id
    WHERE l.id = NEW.line_id AND a.id = NEW.asset_unit_id
  ) THEN
    RAISE EXCEPTION 'that piece is not of the line''s item' USING ERRCODE = 'TA020';
  END IF;
  RETURN coalesce(NEW, OLD);
END $$;

CREATE TRIGGER stock_document_line_serials_rules BEFORE INSERT OR DELETE ON stock_document_line_serials
  FOR EACH ROW EXECUTE FUNCTION stock_document_line_serials_guard();

-- ═══ 5. the ledger ═════════════════════════════════════════════════════════
--
-- Inserting a ledger row is the only way stock moves. This trigger derives
-- everything it can from the document instead of trusting the caller, checks
-- every rule that decides whether the movement may happen, and moves the
-- balance in the same statement. It runs as the schema owner because the API's
-- role may read stock_balances but never write it.

CREATE FUNCTION stock_ledger_before_insert() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  d            stock_documents%ROWTYPE;
  l            stock_document_lines%ROWTYPE;
  o            stock_ledger%ROWTYPE;
  v_movement   text;
  v_warehouse  bigint;
  v_location   bigint;
  v_sign       integer;
  v_item_type  text;
  v_pieces     integer;
  v_issued     numeric;
  v_returned   numeric;
  v_balance    numeric;
  v_after      numeric;
BEGIN
  NEW.entry_at := now();

  SELECT * INTO d FROM stock_documents WHERE id = NEW.document_id;
  SELECT * INTO l FROM stock_document_lines WHERE id = NEW.document_line_id AND document_id = NEW.document_id;
  IF l.id IS NULL THEN
    RAISE EXCEPTION 'ledger row must name a line of its document' USING ERRCODE = 'TA020';
  END IF;

  -- Which way, where, and how much: all from the document.
  v_movement := CASE d.doc_type
    WHEN 'RECEIVE' THEN 'RECEIPT'
    WHEN 'ISSUE'   THEN 'ISSUE'
    WHEN 'RETURN'  THEN 'RETURN'
    WHEN 'SCRAP'   THEN 'SCRAP'
    WHEN 'ADJUST'  THEN CASE WHEN l.adjust_sign = 1 THEN 'ADJUST_IN' ELSE 'ADJUST_OUT' END
    WHEN 'TRANSFER' THEN CASE WHEN NEW.movement_type = 'TRANSFER_IN' THEN 'TRANSFER_IN' ELSE 'TRANSFER_OUT' END
  END;
  IF NEW.movement_type IS DISTINCT FROM v_movement THEN
    RAISE EXCEPTION 'a % line moves as %, not %', d.doc_type, v_movement, NEW.movement_type USING ERRCODE = 'TA020';
  END IF;
  IF v_movement = 'TRANSFER_IN' THEN
    v_warehouse := d.to_warehouse_id;
    v_location  := l.to_location_id;
  ELSE
    v_warehouse := d.warehouse_id;
    v_location  := l.location_id;
  END IF;
  IF NEW.warehouse_id IS DISTINCT FROM v_warehouse OR NEW.location_id IS DISTINCT FROM v_location
     OR NEW.item_id IS DISTINCT FROM l.item_id THEN
    RAISE EXCEPTION 'ledger row must match its line''s item, warehouse and location' USING ERRCODE = 'TA020';
  END IF;
  v_sign := CASE WHEN v_movement IN ('RECEIPT', 'TRANSFER_IN', 'RETURN', 'ADJUST_IN') THEN 1 ELSE -1 END;
  IF d.reversal_of_id IS NOT NULL THEN
    v_sign := -v_sign;
  END IF;
  IF NEW.qty_change <> v_sign * l.qty_base THEN
    RAISE EXCEPTION 'ledger quantity must be % (the line''s base quantity)', v_sign * l.qty_base USING ERRCODE = 'TA020';
  END IF;

  -- BR-03: only a posted document moves stock. A transfer's sending half moves
  -- when it is dispatched (IN_TRANSIT); its receiving half when it is received.
  IF v_movement = 'TRANSFER_OUT' AND d.reversal_of_id IS NULL THEN
    IF d.status <> 'IN_TRANSIT' THEN
      RAISE EXCEPTION 'a transfer leaves the warehouse only when dispatched' USING ERRCODE = 'TA003';
    END IF;
  ELSIF d.status <> 'POSTED' THEN
    RAISE EXCEPTION 'only a posted document moves stock (% is %)', d.doc_no, d.status USING ERRCODE = 'TA003';
  END IF;

  -- BR-02: a correction reverses one earlier row exactly.
  IF (d.reversal_of_id IS NULL) <> (NEW.reversal_of_id IS NULL) THEN
    RAISE EXCEPTION 'reversal rows belong to reversal documents, and only there' USING ERRCODE = 'TA020';
  END IF;
  IF NEW.reversal_of_id IS NOT NULL THEN
    SELECT * INTO o FROM stock_ledger WHERE id = NEW.reversal_of_id;
    IF o.id IS NULL OR o.document_id <> d.reversal_of_id OR o.reversal_of_id IS NOT NULL
       OR o.item_id <> NEW.item_id OR o.warehouse_id <> NEW.warehouse_id OR o.location_id <> NEW.location_id
       OR o.movement_type <> NEW.movement_type OR o.qty_change <> -NEW.qty_change THEN
      RAISE EXCEPTION 'a reversal must undo exactly one row of the document it reverses' USING ERRCODE = 'TA020';
    END IF;
  END IF;

  -- The business date comes from the document; only a transfer's arrival may be later.
  IF v_movement = 'TRANSFER_IN' AND d.reversal_of_id IS NULL THEN
    IF NEW.posting_date < d.posting_date THEN
      RAISE EXCEPTION 'a transfer cannot arrive before it left' USING ERRCODE = 'TA020';
    END IF;
  ELSIF NEW.posting_date IS DISTINCT FROM d.posting_date THEN
    RAISE EXCEPTION 'ledger posting date must be the document''s' USING ERRCODE = 'TA020';
  END IF;
  IF NEW.posting_date > bangkok_today() THEN
    RAISE EXCEPTION 'posting date % is in the future', NEW.posting_date USING ERRCODE = 'TA020';
  END IF;

  NEW.unit_cost := l.unit_cost;
  NEW.counterparty_department_id := CASE v_movement
    WHEN 'TRANSFER_OUT' THEN (SELECT department_id FROM warehouses WHERE id = d.to_warehouse_id)
    WHEN 'TRANSFER_IN'  THEN (SELECT department_id FROM warehouses WHERE id = d.warehouse_id)
    ELSE d.counterparty_department_id
  END;

  -- BR-12: tracked assets move in whole, named pieces.
  SELECT item_type INTO v_item_type FROM items WHERE id = NEW.item_id;
  IF v_item_type = 'ASSET' THEN
    SELECT count(*) INTO v_pieces FROM stock_document_line_serials WHERE line_id = l.id;
    IF NEW.qty_change <> trunc(NEW.qty_change) OR v_pieces <> abs(NEW.qty_change) THEN
      RAISE EXCEPTION 'name every piece moved: % tagged for a quantity of %', v_pieces, abs(NEW.qty_change)
        USING ERRCODE = 'TA020';
    END IF;
  END IF;

  -- Spec 8.5: never return more than was issued (net of reversals on both sides).
  IF v_movement = 'RETURN' AND NEW.qty_change > 0 THEN
    PERFORM 1 FROM stock_document_lines WHERE id = l.ref_line_id FOR UPDATE;
    SELECT coalesce(-sum(e.qty_change + coalesce(r.qty_change, 0)), 0) INTO v_issued
    FROM stock_ledger e LEFT JOIN stock_ledger r ON r.reversal_of_id = e.id
    WHERE e.document_line_id = l.ref_line_id AND e.reversal_of_id IS NULL;
    SELECT coalesce(sum(e.qty_change + coalesce(r.qty_change, 0)), 0) INTO v_returned
    FROM stock_ledger e
    JOIN stock_document_lines rl ON rl.id = e.document_line_id
    LEFT JOIN stock_ledger r ON r.reversal_of_id = e.id
    WHERE rl.ref_line_id = l.ref_line_id AND e.reversal_of_id IS NULL AND e.movement_type = 'RETURN';
    IF v_returned + NEW.qty_change > v_issued THEN
      RAISE EXCEPTION 'cannot return % when % of % issued is still out', NEW.qty_change, v_issued - v_returned, v_issued
        USING ERRCODE = 'TA020';
    END IF;
  END IF;

  -- Wait for any count being opened in this warehouse; then refuse if it froze it.
  PERFORM 1 FROM warehouses WHERE id = NEW.warehouse_id FOR SHARE;
  IF EXISTS (
    SELECT 1 FROM count_sessions
    WHERE warehouse_id = NEW.warehouse_id AND mode = 'FREEZE' AND status IN ('OPEN', 'COUNTING', 'REVIEW')
  ) THEN
    RAISE EXCEPTION 'warehouse is frozen for counting' USING ERRCODE = 'TA012';
  END IF;

  -- BR-06: locking a month closes it and every month before it.
  IF EXISTS (
    SELECT 1 FROM period_locks
    WHERE warehouse_id = NEW.warehouse_id
      AND (period_year, period_month) >= (extract(year FROM NEW.posting_date)::integer,
                                          extract(month FROM NEW.posting_date)::integer)
  ) THEN
    RAISE EXCEPTION 'period %-% is closed for this warehouse',
      extract(year FROM NEW.posting_date), lpad(extract(month FROM NEW.posting_date)::text, 2, '0')
      USING ERRCODE = 'TA011';
  END IF;

  -- BR-01 / BR-04: lock the balance row, then move it. Under READ COMMITTED the
  -- lock returns the latest committed quantity, so of two people taking the last
  -- piece at once the second is refused here rather than driving it negative.
  INSERT INTO stock_balances (item_id, warehouse_id, location_id, qty)
  VALUES (NEW.item_id, NEW.warehouse_id, NEW.location_id, 0)
  ON CONFLICT DO NOTHING;
  SELECT qty INTO v_balance FROM stock_balances
  WHERE item_id = NEW.item_id AND warehouse_id = NEW.warehouse_id AND location_id = NEW.location_id
  FOR UPDATE;
  v_after := v_balance + NEW.qty_change;
  IF v_after < 0 THEN
    RAISE EXCEPTION 'insufficient stock'
      USING ERRCODE = 'TA010', DETAIL = format('available=%s requested=%s', v_balance, -NEW.qty_change);
  END IF;
  UPDATE stock_balances SET qty = v_after, updated_at = now()
  WHERE item_id = NEW.item_id AND warehouse_id = NEW.warehouse_id AND location_id = NEW.location_id;
  NEW.balance_after := v_after;
  RETURN NEW;
END $$;

CREATE TRIGGER stock_ledger_insert BEFORE INSERT ON stock_ledger
  FOR EACH ROW EXECUTE FUNCTION stock_ledger_before_insert();

-- ═══ 6. requisitions ═══════════════════════════════════════════════════════

CREATE FUNCTION requisitions_before_insert() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status <> 'DRAFT' THEN
    RAISE EXCEPTION 'a requisition starts as DRAFT' USING ERRCODE = 'TA003';
  END IF;
  IF NEW.requester_department_id IS DISTINCT FROM (SELECT department_id FROM users WHERE id = NEW.requester_id) THEN
    RAISE EXCEPTION 'a requisition is raised for the requester''s own department' USING ERRCODE = 'TA020';
  END IF;
  NEW.doc_no := next_doc_no('REQ');
  NEW.row_version := 1;
  NEW.created_at := now();
  NEW.is_cross_department :=
    (SELECT department_id FROM warehouses WHERE id = NEW.source_warehouse_id) <> NEW.requester_department_id;
  RETURN NEW;
END $$;

CREATE TRIGGER requisitions_insert BEFORE INSERT ON requisitions
  FOR EACH ROW EXECUTE FUNCTION requisitions_before_insert();

CREATE FUNCTION requisitions_before_update() RETURNS trigger
  LANGUAGE plpgsql AS $$
DECLARE
  v_allowed boolean;
BEGIN
  IF OLD.status IN ('RECEIVED', 'REJECTED', 'CANCELLED') THEN
    RAISE EXCEPTION 'requisition % is % and final', OLD.doc_no, OLD.status USING ERRCODE = 'TA002';
  END IF;
  IF NEW.doc_no <> OLD.doc_no OR NEW.requester_id <> OLD.requester_id
     OR NEW.requester_department_id <> OLD.requester_department_id OR NEW.source_warehouse_id <> OLD.source_warehouse_id
     OR NEW.is_cross_department <> OLD.is_cross_department OR NEW.created_at <> OLD.created_at THEN
    RAISE EXCEPTION 'the identity of requisition % never changes', OLD.doc_no USING ERRCODE = 'TA002';
  END IF;
  IF OLD.status <> 'DRAFT' AND (NEW.purpose <> OLD.purpose OR NEW.need_by_date IS DISTINCT FROM OLD.need_by_date) THEN
    RAISE EXCEPTION 'only a draft requisition can be edited' USING ERRCODE = 'TA002';
  END IF;

  IF NEW.status <> OLD.status THEN
    v_allowed := CASE OLD.status
      WHEN 'DRAFT'                      THEN NEW.status IN ('SUBMITTED', 'CANCELLED')
      WHEN 'SUBMITTED'                  THEN NEW.status IN ('APPROVED_BY_REQUESTER_DEPT', 'APPROVED', 'REJECTED', 'CANCELLED')
      WHEN 'APPROVED_BY_REQUESTER_DEPT' THEN NEW.status IN ('APPROVED', 'REJECTED', 'CANCELLED')
      WHEN 'APPROVED'                   THEN NEW.status IN ('PARTIALLY_ISSUED', 'ISSUED', 'REJECTED', 'CANCELLED')
      WHEN 'PARTIALLY_ISSUED'           THEN NEW.status = 'ISSUED'
      WHEN 'ISSUED'                     THEN NEW.status = 'RECEIVED'
      ELSE false
    END;
    IF NOT v_allowed THEN
      RAISE EXCEPTION 'requisition % cannot go from % to %', OLD.doc_no, OLD.status, NEW.status USING ERRCODE = 'TA003';
    END IF;

    -- BR-07: the owning department's decision is on record before anything is issued.
    IF NEW.status = 'APPROVED_BY_REQUESTER_DEPT' AND NOT EXISTS (
      SELECT 1 FROM requisition_approvals WHERE requisition_id = NEW.id AND step_no = 1 AND action = 'APPROVE'
    ) THEN
      RAISE EXCEPTION 'record the requesting department''s approval first' USING ERRCODE = 'TA003';
    END IF;
    IF NEW.status = 'APPROVED' AND NOT EXISTS (
      SELECT 1 FROM requisition_approvals WHERE requisition_id = NEW.id AND step_no = 2 AND action = 'APPROVE'
    ) THEN
      RAISE EXCEPTION 'record the owning department''s approval first' USING ERRCODE = 'TA003';
    END IF;
    IF NEW.status = 'APPROVED' AND NOT EXISTS (
      SELECT 1 FROM requisition_lines WHERE requisition_id = NEW.id AND qty_approved > 0
    ) THEN
      RAISE EXCEPTION 'an approval must approve something; reject it instead' USING ERRCODE = 'TA020';
    END IF;
    IF NEW.status = 'ISSUED' AND NEW.short_closed_at IS NULL AND EXISTS (
      SELECT 1 FROM requisition_lines WHERE requisition_id = NEW.id AND qty_issued < coalesce(qty_approved, 0)
    ) THEN
      RAISE EXCEPTION 'not everything approved has been issued; issue the rest or close it short with a reason'
        USING ERRCODE = 'TA020';
    END IF;
  END IF;

  NEW.row_version := OLD.row_version + 1;
  RETURN NEW;
END $$;

CREATE TRIGGER requisitions_update BEFORE UPDATE ON requisitions
  FOR EACH ROW EXECUTE FUNCTION requisitions_before_update();

CREATE FUNCTION requisition_lines_guard() RETURNS trigger
  LANGUAGE plpgsql AS $$
DECLARE
  v_status text;
BEGIN
  SELECT status INTO v_status FROM requisitions WHERE id = coalesce(NEW.requisition_id, OLD.requisition_id);
  IF TG_OP <> 'UPDATE' THEN
    IF v_status <> 'DRAFT' THEN
      RAISE EXCEPTION 'lines can be added or removed only while the requisition is a draft' USING ERRCODE = 'TA002';
    END IF;
    RETURN coalesce(NEW, OLD);
  END IF;
  IF NEW.requisition_id <> OLD.requisition_id OR NEW.line_no <> OLD.line_no OR NEW.item_id <> OLD.item_id
     OR NEW.unit_id <> OLD.unit_id OR NEW.factor_to_base <> OLD.factor_to_base
     OR (NEW.qty_requested <> OLD.qty_requested AND v_status <> 'DRAFT') THEN
    RAISE EXCEPTION 'only a draft line''s request can change' USING ERRCODE = 'TA002';
  END IF;
  IF NEW.qty_approved IS DISTINCT FROM OLD.qty_approved AND v_status NOT IN ('SUBMITTED', 'APPROVED_BY_REQUESTER_DEPT') THEN
    RAISE EXCEPTION 'the approved quantity is set while the requisition awaits approval' USING ERRCODE = 'TA002';
  END IF;
  IF NEW.qty_issued <> OLD.qty_issued AND (v_status NOT IN ('APPROVED', 'PARTIALLY_ISSUED') OR NEW.qty_issued < OLD.qty_issued) THEN
    RAISE EXCEPTION 'issued quantities only grow, and only while issuing' USING ERRCODE = 'TA002';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER requisition_lines_rules BEFORE INSERT OR UPDATE OR DELETE ON requisition_lines
  FOR EACH ROW EXECUTE FUNCTION requisition_lines_guard();

CREATE FUNCTION requisition_approvals_before_insert() RETURNS trigger
  LANGUAGE plpgsql AS $$
DECLARE
  r requisitions%ROWTYPE;
BEGIN
  SELECT * INTO r FROM requisitions WHERE id = NEW.requisition_id;
  IF NOT ((NEW.step_no = 1 AND r.status = 'SUBMITTED')
       OR (NEW.step_no = 2 AND r.status IN ('SUBMITTED', 'APPROVED_BY_REQUESTER_DEPT'))) THEN
    RAISE EXCEPTION 'step % cannot be decided while requisition % is %', NEW.step_no, r.doc_no, r.status
      USING ERRCODE = 'TA003';
  END IF;
  IF NEW.approver_id = r.requester_id THEN
    RAISE EXCEPTION 'nobody approves their own requisition' USING ERRCODE = 'TA020';
  END IF;
  NEW.acted_at := now();
  RETURN NEW;
END $$;

CREATE TRIGGER requisition_approvals_insert BEFORE INSERT ON requisition_approvals
  FOR EACH ROW EXECUTE FUNCTION requisition_approvals_before_insert();

-- ═══ 7. counts ═════════════════════════════════════════════════════════════

CREATE FUNCTION count_sessions_before_insert() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status <> 'OPEN' THEN
    RAISE EXCEPTION 'a count starts OPEN' USING ERRCODE = 'TA003';
  END IF;
  -- Wait for postings already under way in this warehouse, and hold new ones
  -- back until this transaction — and the snapshot it takes — has committed.
  PERFORM 1 FROM warehouses WHERE id = NEW.warehouse_id FOR NO KEY UPDATE;
  IF EXISTS (
    SELECT 1 FROM period_locks
    WHERE warehouse_id = NEW.warehouse_id AND (period_year, period_month) >= (NEW.period_year, NEW.period_month)
  ) THEN
    RAISE EXCEPTION 'period %-% is already closed for this warehouse', NEW.period_year, NEW.period_month
      USING ERRCODE = 'TA011';
  END IF;
  NEW.doc_no := next_doc_no('CNT');
  NEW.snapshot_at := now();
  NEW.row_version := 1;
  NEW.created_at := now();
  RETURN NEW;
END $$;

CREATE TRIGGER count_sessions_insert BEFORE INSERT ON count_sessions
  FOR EACH ROW EXECUTE FUNCTION count_sessions_before_insert();

CREATE FUNCTION count_sessions_before_update() RETURNS trigger
  LANGUAGE plpgsql AS $$
DECLARE
  v_allowed boolean;
BEGIN
  IF OLD.status IN ('CLOSED', 'CANCELLED') THEN
    RAISE EXCEPTION 'count % is % and final', OLD.doc_no, OLD.status USING ERRCODE = 'TA002';
  END IF;
  IF NEW.doc_no <> OLD.doc_no OR NEW.warehouse_id <> OLD.warehouse_id OR NEW.period_year <> OLD.period_year
     OR NEW.period_month <> OLD.period_month OR NEW.mode <> OLD.mode OR NEW.is_blind <> OLD.is_blind
     OR NEW.snapshot_at <> OLD.snapshot_at OR NEW.opened_by <> OLD.opened_by OR NEW.created_at <> OLD.created_at THEN
    RAISE EXCEPTION 'the identity of count % never changes', OLD.doc_no USING ERRCODE = 'TA002';
  END IF;

  IF NEW.status <> OLD.status THEN
    v_allowed := CASE OLD.status
      WHEN 'OPEN'     THEN NEW.status IN ('COUNTING', 'CANCELLED')
      WHEN 'COUNTING' THEN NEW.status IN ('REVIEW', 'CANCELLED')
      WHEN 'REVIEW'   THEN NEW.status IN ('COUNTING', 'ADJUSTED', 'CANCELLED')
      WHEN 'ADJUSTED' THEN NEW.status = 'CLOSED'
      ELSE false
    END;
    IF NOT v_allowed THEN
      RAISE EXCEPTION 'count % cannot go from % to %', OLD.doc_no, OLD.status, NEW.status USING ERRCODE = 'TA003';
    END IF;

    IF NEW.status IN ('REVIEW', 'ADJUSTED') AND EXISTS (
      SELECT 1 FROM count_lines WHERE session_id = NEW.id AND counted_qty IS NULL
    ) THEN
      RAISE EXCEPTION 'every line must be counted first' USING ERRCODE = 'TA020';
    END IF;
    IF NEW.status = 'ADJUSTED' AND EXISTS (
      SELECT 1 FROM count_lines WHERE session_id = NEW.id AND variance_qty <> 0 AND reason_code IS NULL
    ) THEN
      RAISE EXCEPTION 'every difference needs a reason before approval' USING ERRCODE = 'TA013';
    END IF;
    IF NEW.status = 'CLOSED' THEN
      IF EXISTS (SELECT 1 FROM count_lines WHERE session_id = NEW.id AND variance_qty <> 0)
         AND NOT EXISTS (SELECT 1 FROM stock_documents WHERE id = NEW.adjustment_document_id AND status = 'POSTED') THEN
        RAISE EXCEPTION 'post the count''s adjustment before closing' USING ERRCODE = 'TA003';
      END IF;
      -- The KPI is computed here, from the lines, rather than accepted from anyone.
      SELECT count(*), count(*) FILTER (WHERE variance_qty = 0)
        INTO NEW.lines_total, NEW.lines_matched
      FROM count_lines WHERE session_id = NEW.id;
      NEW.accuracy_rate := CASE WHEN NEW.lines_total = 0 THEN 100
                                ELSE round(NEW.lines_matched * 100.0 / NEW.lines_total, 2) END;
    END IF;
  END IF;

  NEW.row_version := OLD.row_version + 1;
  RETURN NEW;
END $$;

CREATE TRIGGER count_sessions_update BEFORE UPDATE ON count_sessions
  FOR EACH ROW EXECUTE FUNCTION count_sessions_before_update();

CREATE FUNCTION count_sessions_lock_period() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  INSERT INTO period_locks (warehouse_id, period_year, period_month, locked_by, count_session_id)
  VALUES (NEW.warehouse_id, NEW.period_year, NEW.period_month, NEW.closed_by, NEW.id);
  RETURN NULL;
END $$;

CREATE TRIGGER count_sessions_closed AFTER UPDATE OF status ON count_sessions
  FOR EACH ROW WHEN (NEW.status = 'CLOSED' AND OLD.status <> 'CLOSED')
  EXECUTE FUNCTION count_sessions_lock_period();

CREATE FUNCTION count_lines_guard() RETURNS trigger
  LANGUAGE plpgsql AS $$
DECLARE
  v_status text;
  v_latest count_line_entries%ROWTYPE;
BEGIN
  SELECT status INTO v_status FROM count_sessions WHERE id = coalesce(NEW.session_id, OLD.session_id);

  IF TG_OP = 'INSERT' THEN
    IF v_status <> 'OPEN' THEN
      RAISE EXCEPTION 'lines are listed while the count is OPEN' USING ERRCODE = 'TA002';
    END IF;
    -- The snapshot is the balance itself, never a figure supplied by the caller.
    NEW.system_qty := coalesce((
      SELECT qty FROM stock_balances
      WHERE item_id = NEW.item_id AND warehouse_id = NEW.warehouse_id AND location_id = NEW.location_id
    ), 0);
    NEW.movement_qty := 0;
    NEW.counted_qty := NULL;
    NEW.recount_no := NULL;
    NEW.counted_by := NULL;
    NEW.counted_at := NULL;
    RETURN NEW;
  END IF;

  IF TG_OP = 'DELETE' THEN
    IF v_status <> 'OPEN' THEN
      RAISE EXCEPTION 'lines can be removed only while the count is OPEN' USING ERRCODE = 'TA002';
    END IF;
    RETURN OLD;
  END IF;

  IF v_status NOT IN ('OPEN', 'COUNTING', 'REVIEW') THEN
    RAISE EXCEPTION 'count lines are final once the count is %', v_status USING ERRCODE = 'TA002';
  END IF;
  IF NEW.session_id <> OLD.session_id OR NEW.warehouse_id <> OLD.warehouse_id OR NEW.item_id <> OLD.item_id
     OR NEW.location_id <> OLD.location_id OR NEW.system_qty <> OLD.system_qty THEN
    RAISE EXCEPTION 'a count line''s item, place and snapshot never change' USING ERRCODE = 'TA002';
  END IF;
  IF NEW.counted_qty IS DISTINCT FROM OLD.counted_qty OR NEW.recount_no IS DISTINCT FROM OLD.recount_no
     OR NEW.counted_by IS DISTINCT FROM OLD.counted_by OR NEW.counted_at IS DISTINCT FROM OLD.counted_at THEN
    SELECT * INTO v_latest FROM count_line_entries WHERE line_id = NEW.id ORDER BY recount_no DESC LIMIT 1;
    IF v_latest.id IS NULL OR NEW.counted_qty IS DISTINCT FROM v_latest.counted_qty
       OR NEW.recount_no IS DISTINCT FROM v_latest.recount_no OR NEW.counted_by IS DISTINCT FROM v_latest.counted_by
       OR NEW.counted_at IS DISTINCT FROM v_latest.counted_at THEN
      RAISE EXCEPTION 'a counted figure is recorded as a new count entry, never typed over' USING ERRCODE = 'TA002';
    END IF;
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER count_lines_rules BEFORE INSERT OR UPDATE OR DELETE ON count_lines
  FOR EACH ROW EXECUTE FUNCTION count_lines_guard();

CREATE FUNCTION count_line_entries_before_insert() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  IF (SELECT s.status FROM count_lines l JOIN count_sessions s ON s.id = l.session_id WHERE l.id = NEW.line_id)
     <> 'COUNTING' THEN
    RAISE EXCEPTION 'figures are entered while the count is COUNTING' USING ERRCODE = 'TA003';
  END IF;
  PERFORM 1 FROM count_lines WHERE id = NEW.line_id FOR UPDATE;
  NEW.recount_no := coalesce((SELECT max(recount_no) + 1 FROM count_line_entries WHERE line_id = NEW.line_id), 0);
  NEW.counted_at := now();
  RETURN NEW;
END $$;

CREATE TRIGGER count_line_entries_insert BEFORE INSERT ON count_line_entries
  FOR EACH ROW EXECUTE FUNCTION count_line_entries_before_insert();

CREATE FUNCTION count_line_entries_after_insert() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  UPDATE count_lines
  SET counted_qty = NEW.counted_qty, recount_no = NEW.recount_no,
      counted_by = NEW.counted_by, counted_at = NEW.counted_at, needs_recount = false
  WHERE id = NEW.line_id;
  RETURN NULL;
END $$;

CREATE TRIGGER count_line_entries_apply AFTER INSERT ON count_line_entries
  FOR EACH ROW EXECUTE FUNCTION count_line_entries_after_insert();
