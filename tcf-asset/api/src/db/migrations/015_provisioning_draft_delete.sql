-- A draft edit replaces its lines. Migration 014 did not grant DELETE, so a
-- second Check failed under the application role. Permit only draft deletion;
-- created mailboxes and every submitted request remain immutable here.
CREATE FUNCTION provisioning_items_delete_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE request_status text;
BEGIN
  SELECT status INTO request_status FROM provisioning_requests WHERE id = OLD.request_id FOR UPDATE;
  IF request_status IS DISTINCT FROM 'DRAFT' OR OLD.status <> 'PENDING' THEN
    RAISE EXCEPTION 'only pending lines in a draft may be removed' USING ERRCODE = 'TA002';
  END IF;
  RETURN OLD;
END $$;
CREATE TRIGGER provisioning_items_before_delete BEFORE DELETE ON provisioning_items
  FOR EACH ROW EXECUTE FUNCTION provisioning_items_delete_guard();
GRANT DELETE ON provisioning_items TO tcf_asset_app;
