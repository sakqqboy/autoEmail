-- 008 — the reference data the system cannot run without (spec §10.3).
--
-- Deliberately not here: users and role assignments. Users arrive from TCG
-- Workspace the first time they are seen, and the first SYS_ADMIN is named by
-- the server's BOOTSTRAP_ADMIN_EIDS setting (TH5002), granted on first sign-in.

INSERT INTO roles (code, name, scope) VALUES
  ('SYS_ADMIN',    'System administrator', 'GLOBAL'),
  ('DEPT_HEAD',    'Department head',      'DEPARTMENT'),
  ('STOCK_KEEPER', 'Stock keeper',         'WAREHOUSE'),
  ('STAFF',        'Staff',                'IMPLICIT'),
  ('AUDITOR',      'Auditor',              'GLOBAL');

-- Five departments own stock; three may only request (decision D4). The
-- portal_department values are TCF Connect's own DepartmentIds.
INSERT INTO departments (code, name_en, owns_stock, portal_department) VALUES
  ('ACC',   'Accounting',               true,  'accounting'),
  ('HR',    'Human Resources',          true,  'hr'),
  ('IT',    'Information Technology',   true,  'it'),
  ('LEGAL', 'Legal',                    true,  'legal'),
  ('MA',    'Mergers & Acquisitions',   true,  'ma'),
  ('JPM',   'JP Management',            false, NULL),
  ('AUDIT', 'Financial Audit',          false, NULL),
  ('MGMT',  'Management',               false, NULL);

-- The department text TCG Workspace sends, exactly as it appeared in the
-- directory synced on 2026-09-17. Anything else resolves to no department.
INSERT INTO department_aliases (alias, department_id)
SELECT alias, (SELECT id FROM departments WHERE code = target)
FROM (VALUES
  ('Accounts Department', 'ACC'),
  ('HR Department',       'HR'),
  ('IT Department',       'IT'),
  ('Legal Department',    'LEGAL'),
  ('M&A Department',      'MA'),
  ('JP Management',       'JPM'),
  ('Financial Audit',     'AUDIT'),
  ('Management',          'MGMT')
) AS seed (alias, target);

-- One warehouse per stock-owning department; each gets its MAIN location from
-- the trigger in 002.
INSERT INTO warehouses (code, name, department_id)
SELECT 'WH-' || code, name_en || ' Store', id
FROM departments WHERE owns_stock ORDER BY id;

INSERT INTO units (code, name) VALUES
  ('PCS',    'Piece'),
  ('BOX',    'Box'),
  ('PACK',   'Pack'),
  ('REAM',   'Ream'),
  ('SET',    'Set'),
  ('BOTTLE', 'Bottle'),
  ('ROLL',   'Roll'),
  ('SHEET',  'Sheet'),
  ('CARTON', 'Carton'),
  ('DOZEN',  'Dozen');

INSERT INTO item_categories (code, name) VALUES ('GENERAL', 'General');

INSERT INTO app_settings (key, value) VALUES
  -- Spec 8.2: an issue inside the owning department is approved by its head by default.
  ('requisition.internal_requires_approval', 'true'),
  -- Spec 8.3 / architecture 5.5: the requesting department's own approval step. Off by default.
  ('requisition.requester_department_approval', 'false'),
  ('count.default_mode', '"FREEZE"'),
  ('count.blind_by_default', 'true'),
  ('pagination.default_page_size', '20'),
  ('pagination.max_page_size', '200');
