CREATE TABLE it_asset_maintenance (
 id bigserial PRIMARY KEY,
 asset_id bigint NOT NULL REFERENCES asset_units(id),
 kind text NOT NULL CHECK(kind IN ('UPDATE','CLEANUP','REPAIR','TRANSFER')),
 reason text NOT NULL,
 note text NOT NULL DEFAULT '',
 event_date date NOT NULL,
 workstation text NOT NULL,
 operation text CHECK(operation IN ('clean','setup')),
 status text NOT NULL CHECK(status IN ('RECORDED','PREPARED','RUNNING','SUCCEEDED','FAILED')),
 employee_name text,
 before_snapshot jsonb,
 after_snapshot jsonb NOT NULL,
 hardware_snapshot jsonb NOT NULL,
 created_by bigint NOT NULL REFERENCES users(id),
 operator_name text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 finished_at timestamptz,
 result text NOT NULL DEFAULT ''
);
CREATE INDEX it_asset_maintenance_asset ON it_asset_maintenance(asset_id,id DESC);
CREATE TRIGGER it_asset_maintenance_audit AFTER INSERT OR UPDATE ON it_asset_maintenance FOR EACH ROW EXECUTE FUNCTION audit_row_change();
CREATE TRIGGER it_asset_maintenance_no_delete BEFORE DELETE ON it_asset_maintenance FOR EACH ROW EXECUTE FUNCTION refuse_delete();
CREATE FUNCTION protect_it_asset_maintenance() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF (to_jsonb(NEW)-ARRAY['status','finished_at','result']) IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['status','finished_at','result'])
  OR NOT ((OLD.status='PREPARED' AND NEW.status='RUNNING') OR (OLD.status='RUNNING' AND NEW.status IN ('SUCCEEDED','FAILED'))) THEN
  RAISE EXCEPTION 'Asset history is immutable except for the recorded operation outcome.' USING ERRCODE='TA020';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER it_asset_maintenance_immutable BEFORE UPDATE ON it_asset_maintenance FOR EACH ROW EXECUTE FUNCTION protect_it_asset_maintenance();
GRANT SELECT,INSERT,UPDATE ON it_asset_maintenance TO tcf_asset_app;
GRANT USAGE,SELECT ON SEQUENCE it_asset_maintenance_id_seq TO tcf_asset_app;
