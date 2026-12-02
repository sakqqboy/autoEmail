-- Physical IT assets extend the existing stock ledger and asset_units.
CREATE TABLE it_asset_categories (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name text NOT NULL CHECK (btrim(name) <> ''),
  kind text NOT NULL CHECK (kind IN ('COMPUTER','EQUIPMENT')),
  color text NOT NULL DEFAULT 'blue' CHECK (color IN ('blue','violet','teal','amber','rose')),
  sort_order integer NOT NULL DEFAULT 0,
  is_active boolean NOT NULL DEFAULT true
);
CREATE UNIQUE INDEX it_asset_categories_name ON it_asset_categories (lower(name)) WHERE is_active;
INSERT INTO it_asset_categories (name,kind,color,sort_order) VALUES
 ('Computers','COMPUTER','blue',0), ('IT equipment','EQUIPMENT','violet',1);

CREATE TABLE it_asset_details (
  asset_id bigint PRIMARY KEY REFERENCES asset_units(id),
  category_id bigint NOT NULL REFERENCES it_asset_categories(id),
  name text NOT NULL CHECK (btrim(name) <> ''),
  attributes jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(attributes) = 'object'),
  row_version integer NOT NULL DEFAULT 1
);
CREATE TABLE it_asset_assignments (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  asset_id bigint NOT NULL REFERENCES asset_units(id),
  employee_id bigint NOT NULL REFERENCES users(id),
  employee_name text NOT NULL,
  employee_code text,
  department_name text NOT NULL,
  start_date date NOT NULL,
  end_date date CHECK (end_date >= start_date),
  note text NOT NULL DEFAULT '',
  return_note text,
  issue_document_id bigint NOT NULL REFERENCES stock_documents(id),
  issue_line_id bigint NOT NULL REFERENCES stock_document_lines(id),
  created_by bigint NOT NULL REFERENCES users(id),
  closed_by bigint REFERENCES users(id)
);
CREATE UNIQUE INDEX it_asset_current_assignment ON it_asset_assignments(asset_id) WHERE end_date IS NULL;
CREATE TABLE it_asset_repairs (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  asset_id bigint NOT NULL REFERENCES asset_units(id),
  issue text NOT NULL CHECK (btrim(issue) <> ''),
  vendor text NOT NULL,
  reference text NOT NULL DEFAULT '',
  start_date date NOT NULL,
  end_date date CHECK (end_date >= start_date),
  resolution text,
  cost numeric(14,2) CHECK (cost >= 0),
  issue_document_id bigint NOT NULL REFERENCES stock_documents(id),
  issue_line_id bigint NOT NULL REFERENCES stock_document_lines(id),
  created_by bigint NOT NULL REFERENCES users(id),
  closed_by bigint REFERENCES users(id)
);
CREATE UNIQUE INDEX it_asset_current_repair ON it_asset_repairs(asset_id) WHERE end_date IS NULL;
CREATE TRIGGER it_asset_details_audit AFTER INSERT OR UPDATE ON it_asset_details FOR EACH ROW EXECUTE FUNCTION audit_row_change();
CREATE TRIGGER it_asset_categories_audit AFTER INSERT OR UPDATE ON it_asset_categories FOR EACH ROW EXECUTE FUNCTION audit_row_change();
CREATE TRIGGER it_asset_assignments_audit AFTER INSERT OR UPDATE ON it_asset_assignments FOR EACH ROW EXECUTE FUNCTION audit_row_change();
CREATE TRIGGER it_asset_repairs_audit AFTER INSERT OR UPDATE ON it_asset_repairs FOR EACH ROW EXECUTE FUNCTION audit_row_change();
CREATE TRIGGER it_asset_assignments_no_delete BEFORE DELETE ON it_asset_assignments FOR EACH ROW EXECUTE FUNCTION refuse_delete();
CREATE TRIGGER it_asset_repairs_no_delete BEFORE DELETE ON it_asset_repairs FOR EACH ROW EXECUTE FUNCTION refuse_delete();

-- Old stock document routes must not bypass an open employee/repair record.
CREATE FUNCTION protect_it_asset_custody() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF (NEW.status,NEW.warehouse_id,NEW.location_id,NEW.holder_user_id,NEW.holder_department_id)
    IS DISTINCT FROM (OLD.status,OLD.warehouse_id,OLD.location_id,OLD.holder_user_id,OLD.holder_department_id)
    AND (EXISTS (SELECT 1 FROM it_asset_assignments WHERE asset_id=OLD.id AND end_date IS NULL)
      OR EXISTS (SELECT 1 FROM it_asset_repairs WHERE asset_id=OLD.id AND end_date IS NULL)) THEN
   RAISE EXCEPTION 'Return the asset or close its repair in IT Asset before moving it.' USING ERRCODE='TA020';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER asset_units_custody BEFORE UPDATE ON asset_units FOR EACH ROW EXECUTE FUNCTION protect_it_asset_custody();
GRANT SELECT,INSERT,UPDATE ON it_asset_categories,it_asset_details,it_asset_assignments,it_asset_repairs TO tcf_asset_app;
GRANT USAGE,SELECT ON ALL SEQUENCES IN SCHEMA public TO tcf_asset_app;
