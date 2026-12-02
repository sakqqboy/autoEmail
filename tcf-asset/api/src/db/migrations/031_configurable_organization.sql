-- Organization structure and local entitlements are independently configured.
-- Imported TCG policy is reference data, never an automatic SYS_ADMIN grant.
CREATE TABLE workspace_unit_types (
  code text PRIMARY KEY CHECK (code ~ '^[A-Z][A-Z0-9_]{0,49}$'),
  name text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('ROOT','ENTITY','UNIT','TEAM'))
);
INSERT INTO workspace_unit_types VALUES
 ('GROUP','Group','ROOT'),('COMPANY','Company','ENTITY'),
 ('DEPARTMENT','Department','UNIT'),('TEAM','Team','TEAM');
ALTER TABLE workspace_organization_units DROP CONSTRAINT workspace_organization_units_unit_type_check;
ALTER TABLE workspace_organization_units ADD CONSTRAINT workspace_unit_type_fk
 FOREIGN KEY (unit_type) REFERENCES workspace_unit_types(code);
ALTER TABLE workspace_organization_units ADD COLUMN managed_locally boolean NOT NULL DEFAULT false;
ALTER TABLE workspace_positions ADD COLUMN managed_locally boolean NOT NULL DEFAULT false;

CREATE TABLE workspace_external_snapshot (
 id integer PRIMARY KEY CHECK (id=1), captured_at timestamptz NOT NULL,
 source text NOT NULL, payload jsonb NOT NULL, imported_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE workspace_external_roles (
 code text PRIMARY KEY, rank_order integer NOT NULL DEFAULT 0, hidden boolean NOT NULL DEFAULT false
);
-- These initial compatibility mappings migrate existing behavior into editable
-- data. Runtime checks do not know the names of upstream roles.
INSERT INTO workspace_external_roles VALUES
 ('Junior',1,false),('Admin Junior',1,false),('Assistant Senior',2,false),
 ('Senior',3,false),('Assistant Manager',4,false),('Assistant HR',5,false),
 ('HR',6,false),('Management',7,false),('Super Admin',99,true);
CREATE TABLE workspace_access_profiles (
 id text PRIMARY KEY, name text NOT NULL,
 attendance_scope text NOT NULL CHECK (attendance_scope IN ('SELF','REPORTS','UNIT','SUBTREE','TEAM','ALL')),
 lower_rank_only boolean NOT NULL DEFAULT false,
 grants jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(grants)='object'),
 is_active boolean NOT NULL DEFAULT true, updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE workspace_access_bindings (
 id text PRIMARY KEY, profile_id text NOT NULL REFERENCES workspace_access_profiles(id),
 target_type text NOT NULL CHECK (target_type IN ('EVERYONE','EMPLOYEE','SOURCE_ROLE','POSITION','UNIT','SUBTREE')),
 target_id text NOT NULL DEFAULT '', is_active boolean NOT NULL DEFAULT true
);
INSERT INTO workspace_access_profiles(id,name,attendance_scope,lower_rank_only,grants) VALUES
 ('employee','Employee','SELF',false,'{}'),
 ('team-lead','Team attendance','TEAM',true,'{"postAnnouncements":true}'),
 ('people','People operations','ALL',false,'{"manageDirectory":true,"syncDirectory":true,"manageStructure":true,"attendanceMail":true,"provisionMail":true,"postAnnouncements":true}'),
 ('management','Management attendance','ALL',false,'{"postAnnouncements":true}'),
 ('announcement','Department announcements','SELF',false,'{"postAnnouncements":true}');
INSERT INTO workspace_access_bindings(id,profile_id,target_type,target_id) VALUES
 ('everyone','employee','EVERYONE',''),
 ('senior','team-lead','SOURCE_ROLE','Senior'),('assistant-senior','team-lead','SOURCE_ROLE','Assistant Senior'),
 ('hr','people','SOURCE_ROLE','HR'),('assistant-hr','people','SOURCE_ROLE','Assistant HR'),
 ('management','management','SOURCE_ROLE','Management'),('assistant-manager','management','SOURCE_ROLE','Assistant Manager'),
 ('super-admin','management','SOURCE_ROLE','Super Admin');

CREATE TABLE workspace_scanner_lookups (
 terminal_id text NOT NULL, device_user_id text NOT NULL, state text NOT NULL,
 attempted_at timestamptz NOT NULL DEFAULT now(), retry_after timestamptz NOT NULL,
 employee_external_id text, PRIMARY KEY(terminal_id,device_user_id)
);

CREATE TRIGGER workspace_unit_types_audit AFTER INSERT OR UPDATE ON workspace_unit_types
 FOR EACH ROW EXECUTE FUNCTION audit_row_change();
CREATE TRIGGER workspace_units_audit AFTER INSERT OR UPDATE ON workspace_organization_units
 FOR EACH ROW EXECUTE FUNCTION audit_row_change();
CREATE TRIGGER workspace_positions_audit AFTER INSERT OR UPDATE ON workspace_positions
 FOR EACH ROW EXECUTE FUNCTION audit_row_change();
CREATE TRIGGER workspace_profiles_audit AFTER INSERT OR UPDATE ON workspace_access_profiles
 FOR EACH ROW EXECUTE FUNCTION audit_row_change();
CREATE TRIGGER workspace_bindings_audit AFTER INSERT OR UPDATE ON workspace_access_bindings
 FOR EACH ROW EXECUTE FUNCTION audit_row_change();
GRANT SELECT,INSERT,UPDATE ON workspace_unit_types,workspace_external_snapshot,
 workspace_external_roles,workspace_access_profiles,workspace_access_bindings,
 workspace_scanner_lookups TO tcf_asset_app;
