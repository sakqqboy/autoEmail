-- Each department's access is explicit. Missing entries fail closed.
CREATE TABLE department_program_access (
 department text NOT NULL CHECK (department IN ('accounting','hr','it','legal','ma')),
 module_id text NOT NULL,
 level text NOT NULL CHECK (level IN ('none','view','manage')),
 revision integer NOT NULL DEFAULT 1,
 updated_at timestamptz NOT NULL DEFAULT now(),
 updated_by bigint REFERENCES users(id),
 PRIMARY KEY(department,module_id)
);
INSERT INTO department_program_access(department,module_id,level)
SELECT d.department,p.module_id,CASE
 WHEN p.module_id='it-issue-report' THEN 'manage'
 WHEN p.module_id LIKE 'asset-%' THEN CASE WHEN p.module_id='asset-it' AND d.department<>'it' THEN 'none' ELSE 'manage' END
 WHEN p.module_id='announcement-'||d.department THEN 'manage'
 WHEN d.department='hr' AND p.module_id IN ('attendance-mail-sender','time-attendance','document-mail-sender','employee-directory','new-employee-email') THEN 'manage'
 WHEN d.department='it' AND p.module_id IN ('document-mail-sender','email-signature','employee-directory','configuration-reminders','network-monitor','new-employee-computers','reset-email-password') THEN 'manage'
 ELSE 'none' END
FROM unnest(ARRAY['accounting','hr','it','legal','ma']) d(department)
CROSS JOIN unnest(ARRAY['attendance-mail-sender','time-attendance','document-mail-sender','email-signature','employee-directory','it-issue-report','configuration-reminders','network-monitor','new-employee-email','new-employee-computers','reset-email-password','asset-accounting','asset-hr','asset-it','asset-legal','asset-ma','announcement-accounting','announcement-hr','announcement-it','announcement-legal','announcement-ma']) p(module_id);
CREATE TRIGGER audit_department_program_access AFTER INSERT OR UPDATE OR DELETE ON department_program_access FOR EACH ROW EXECUTE FUNCTION audit_row_change();
GRANT SELECT,UPDATE ON department_program_access TO tcf_asset_app;
