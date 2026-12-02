-- Reuse the existing Financial Audit identity. It remains request-only for stock.
ALTER TABLE departments DROP CONSTRAINT departments_portal_department_check;
ALTER TABLE departments ADD CONSTRAINT departments_portal_department_check
  CHECK (portal_department IN ('accounting','audit','hr','it','legal','ma'));
UPDATE departments SET portal_department='audit' WHERE code='AUDIT';

INSERT INTO department_aliases(alias,department_id)
SELECT alias,d.id FROM departments d CROSS JOIN unnest(ARRAY['Audit','Audit Department','Financial Audit Department']) AS alias
WHERE d.code='AUDIT' ON CONFLICT DO NOTHING;

ALTER TABLE department_program_access DROP CONSTRAINT department_program_access_department_check;
ALTER TABLE department_program_access ADD CONSTRAINT department_program_access_department_check
  CHECK (department IN ('accounting','audit','hr','it','legal','ma'));

-- Existing choices and revisions stay intact. IT explicitly grants Audit other programs.
INSERT INTO department_program_access(department,module_id,level)
SELECT 'audit',module_id,CASE WHEN module_id='it-issue-report' THEN 'manage' ELSE 'none' END
FROM (SELECT DISTINCT module_id FROM department_program_access) programs
ON CONFLICT DO NOTHING;
INSERT INTO department_program_access(department,module_id,level)
SELECT department,'announcement-audit',CASE WHEN department='audit' THEN 'manage' ELSE 'none' END
FROM unnest(ARRAY['accounting','audit','hr','it','legal','ma']) department
ON CONFLICT DO NOTHING;
