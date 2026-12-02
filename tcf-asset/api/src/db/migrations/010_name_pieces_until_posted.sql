-- 010 — a line's pieces may be named until the document moves stock.
--
-- Found while writing the API contract (Phase 3). A newly found or received
-- tracked asset gets its tag when it is posted: a receipt posts straight from
-- DRAFT, but an adjustment posts from APPROVED, after a head has approved the
-- quantity. 006 froze a line's pieces the moment it left DRAFT, so a found
-- laptop could never be tagged. The quantity is still fixed at DRAFT (the line
-- guard is unchanged); only which pieces make it up stays open until the
-- document moves stock or is cancelled.

CREATE OR REPLACE FUNCTION stock_document_line_serials_guard() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  IF (SELECT d.status FROM stock_document_lines l JOIN stock_documents d ON d.id = l.document_id
      WHERE l.id = coalesce(NEW.line_id, OLD.line_id)) NOT IN ('DRAFT', 'WAITING_APPROVAL', 'APPROVED') THEN
    RAISE EXCEPTION 'the pieces on a line are fixed once it moves stock or is cancelled' USING ERRCODE = 'TA002';
  END IF;
  IF TG_OP = 'INSERT' AND NOT EXISTS (
    SELECT 1 FROM stock_document_lines l JOIN asset_units a ON a.item_id = l.item_id
    WHERE l.id = NEW.line_id AND a.id = NEW.asset_unit_id
  ) THEN
    RAISE EXCEPTION 'that piece is not of the line''s item' USING ERRCODE = 'TA020';
  END IF;
  RETURN coalesce(NEW, OLD);
END $$;
