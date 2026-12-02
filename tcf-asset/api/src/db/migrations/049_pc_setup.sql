INSERT INTO program_catalog(module_id,scope,owner_department) VALUES ('pc-setup','department','it');
INSERT INTO department_program_access(department,module_id,level)
SELECT department,'pc-setup',CASE WHEN department='it' THEN 'manage' ELSE 'none' END
FROM unnest(ARRAY['accounting','audit','hr','it','legal','ma']) department;
CREATE TABLE pc_setup_accounts (
  pool text NOT NULL CHECK (pool IN ('md','act','legal')),
  slot integer NOT NULL CHECK (slot BETWEEN 1 AND 50 AND (pool<>'md' OR slot<=10)),
  department text NOT NULL,
  workstation text NOT NULL,
  employee text NOT NULL,
  assigned_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(pool,slot),
  UNIQUE(department,workstation,employee)
);
CREATE TRIGGER audit_pc_setup_accounts AFTER INSERT OR UPDATE OR DELETE ON pc_setup_accounts
 FOR EACH ROW EXECUTE FUNCTION audit_row_change();
GRANT SELECT,INSERT ON pc_setup_accounts TO tcf_asset_app;
