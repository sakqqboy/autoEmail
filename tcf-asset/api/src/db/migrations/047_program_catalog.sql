-- Classify the existing catalogue without changing any saved department grants.
CREATE TABLE program_catalog (
 module_id text PRIMARY KEY,
 scope text NOT NULL CHECK (scope IN ('department','public')),
 owner_department text NOT NULL CHECK (owner_department IN ('accounting','audit','hr','it','legal','ma')),
 revision integer NOT NULL DEFAULT 1,
 updated_at timestamptz NOT NULL DEFAULT now(),
 updated_by bigint REFERENCES users(id),
 CHECK (module_id <> 'app-control' OR (scope='department' AND owner_department='it'))
);
INSERT INTO program_catalog(module_id,scope,owner_department)
SELECT p.id,CASE WHEN EXISTS (
 SELECT 1 FROM department_program_access a
 WHERE a.module_id=p.id AND a.department<>p.owner AND a.level<>'none'
) THEN 'public' ELSE 'department' END,p.owner
FROM (VALUES
 ('attendance-mail-sender','hr'),('time-attendance','hr'),('document-mail-sender','hr'),
 ('email-signature','it'),('employee-directory','hr'),('it-issue-report','it'),
 ('configuration-reminders','it'),('network-monitor','it'),('new-employee-email','hr'),
 ('new-employee-computers','it'),('reset-email-password','it'),('app-control','it'),
 ('asset-accounting','accounting'),('asset-hr','hr'),('asset-it','it'),('asset-legal','legal'),('asset-ma','ma'),
 ('announcement-accounting','accounting'),('announcement-audit','audit'),('announcement-hr','hr'),
 ('announcement-it','it'),('announcement-legal','legal'),('announcement-ma','ma')
) AS p(id,owner);
CREATE TRIGGER audit_program_catalog AFTER INSERT OR UPDATE OR DELETE ON program_catalog
 FOR EACH ROW EXECUTE FUNCTION audit_row_change();
GRANT SELECT,UPDATE ON program_catalog TO tcf_asset_app;
