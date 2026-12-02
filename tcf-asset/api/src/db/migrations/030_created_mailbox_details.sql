-- A created mailbox remains immutable as a mailbox. HR may correct the
-- separate intake details after creation, including the computer choice.
CREATE OR REPLACE FUNCTION provisioning_items_guard() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status = 'CREATED' AND (
    NEW.request_id IS DISTINCT FROM OLD.request_id OR
    NEW.line_no IS DISTINCT FROM OLD.line_no OR
    NEW.employee_ref IS DISTINCT FROM OLD.employee_ref OR
    NEW.employee_user_id IS DISTINCT FROM OLD.employee_user_id OR
    NEW.email_address IS DISTINCT FROM OLD.email_address OR
    NEW.display_name IS DISTINCT FROM OLD.display_name OR
    NEW.status IS DISTINCT FROM OLD.status OR
    NEW.error_message IS DISTINCT FROM OLD.error_message OR
    NEW.provisioned_at IS DISTINCT FROM OLD.provisioned_at
  ) THEN
    RAISE EXCEPTION 'mailbox % has been created; its identity and outcome are final', OLD.email_address
      USING ERRCODE = 'TA002';
  END IF;
  IF NEW.request_id <> OLD.request_id OR NEW.line_no <> OLD.line_no THEN
    RAISE EXCEPTION 'a provisioning line stays in the request it was raised in'
      USING ERRCODE = 'TA002';
  END IF;
  RETURN NEW;
END $$;

COMMENT ON FUNCTION provisioning_items_guard() IS
  'Freezes the created mailbox identity and outcome while allowing HR to correct intake details.';
