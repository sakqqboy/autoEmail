export interface Migration {
  version: number
  name: string
  sql: string
}

export const MIGRATIONS: readonly Migration[] = [
  {
    version: 1,
    name: 'employee directory and organization foundation',
    sql: `
      CREATE TABLE data_sources (
        id TEXT PRIMARY KEY,
        code TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        base_url TEXT NOT NULL,
        is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      ) STRICT;

      CREATE TABLE legal_entities (
        id TEXT PRIMARY KEY,
        code TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        external_id TEXT UNIQUE,
        is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      ) STRICT;

      CREATE TABLE organization_units (
        id TEXT PRIMARY KEY,
        code TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        unit_type TEXT NOT NULL CHECK (unit_type IN ('GROUP', 'COMPANY', 'DEPARTMENT', 'TEAM')),
        parent_id TEXT REFERENCES organization_units(id),
        legal_entity_id TEXT REFERENCES legal_entities(id),
        sort_order INTEGER NOT NULL DEFAULT 0,
        is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CHECK (id <> parent_id)
      ) STRICT;

      CREATE INDEX idx_organization_units_parent ON organization_units(parent_id);
      CREATE INDEX idx_organization_units_entity ON organization_units(legal_entity_id);

      CREATE TABLE organization_aliases (
        id INTEGER PRIMARY KEY,
        source_id TEXT NOT NULL REFERENCES data_sources(id),
        source_field TEXT NOT NULL CHECK (source_field IN ('entity_id', 'department', 'team_id', 'team_name')),
        alias_normalized TEXT NOT NULL,
        organization_unit_id TEXT NOT NULL REFERENCES organization_units(id),
        priority INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(source_id, source_field, alias_normalized)
      ) STRICT;

      CREATE TABLE positions (
        id TEXT PRIMARY KEY,
        code TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        rank_order INTEGER NOT NULL,
        is_management INTEGER NOT NULL DEFAULT 0 CHECK (is_management IN (0, 1)),
        is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1))
      ) STRICT;

      CREATE TABLE position_aliases (
        id INTEGER PRIMARY KEY,
        source_id TEXT NOT NULL REFERENCES data_sources(id),
        alias_normalized TEXT NOT NULL,
        position_id TEXT NOT NULL REFERENCES positions(id),
        UNIQUE(source_id, alias_normalized)
      ) STRICT;

      CREATE TABLE employee_sync_runs (
        id TEXT PRIMARY KEY,
        source_id TEXT NOT NULL REFERENCES data_sources(id),
        status TEXT NOT NULL CHECK (status IN ('RUNNING', 'SUCCESS', 'PARTIAL', 'FAILED')),
        started_at TEXT NOT NULL,
        completed_at TEXT,
        received_count INTEGER NOT NULL DEFAULT 0,
        inserted_count INTEGER NOT NULL DEFAULT 0,
        updated_count INTEGER NOT NULL DEFAULT 0,
        unchanged_count INTEGER NOT NULL DEFAULT 0,
        deactivated_count INTEGER NOT NULL DEFAULT 0,
        failed_count INTEGER NOT NULL DEFAULT 0,
        resolved_assignment_count INTEGER NOT NULL DEFAULT 0,
        partial_assignment_count INTEGER NOT NULL DEFAULT 0,
        unresolved_assignment_count INTEGER NOT NULL DEFAULT 0,
        error_message TEXT
      ) STRICT;

      CREATE TABLE employees (
        id TEXT PRIMARY KEY,
        source_id TEXT NOT NULL REFERENCES data_sources(id),
        external_id TEXT NOT NULL,
        employee_code TEXT,
        full_name TEXT NOT NULL,
        first_name TEXT NOT NULL,
        last_name TEXT NOT NULL DEFAULT '',
        nickname TEXT,
        email TEXT,
        email_normalized TEXT,
        phone TEXT,
        status TEXT NOT NULL,
        employment_status TEXT,
        joining_date TEXT,
        resigned_date TEXT,
        source_updated_at TEXT,
        last_synced_at TEXT NOT NULL,
        seen_in_sync_run_id TEXT REFERENCES employee_sync_runs(id),
        is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
        source_snapshot_json TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(source_id, external_id)
      ) STRICT;

      CREATE INDEX idx_employees_code ON employees(employee_code);
      CREATE INDEX idx_employees_email ON employees(email_normalized);
      CREATE INDEX idx_employees_active ON employees(is_active, full_name);

      CREATE TABLE employee_assignments (
        id TEXT PRIMARY KEY,
        employee_id TEXT NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
        organization_unit_id TEXT NOT NULL REFERENCES organization_units(id),
        position_id TEXT REFERENCES positions(id),
        assignment_type TEXT NOT NULL DEFAULT 'PRIMARY' CHECK (assignment_type IN ('PRIMARY', 'SECONDARY', 'ACTING')),
        assignment_source TEXT NOT NULL CHECK (assignment_source IN ('API', 'MANUAL')),
        resolution_status TEXT NOT NULL CHECK (resolution_status IN ('RESOLVED', 'PARTIAL', 'UNRESOLVED')),
        external_entity_id TEXT,
        external_department TEXT,
        external_team_id TEXT,
        external_position TEXT,
        started_at TEXT,
        ended_at TEXT,
        is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      ) STRICT;

      CREATE UNIQUE INDEX idx_one_api_primary_assignment
        ON employee_assignments(employee_id)
        WHERE assignment_source = 'API' AND assignment_type = 'PRIMARY' AND is_active = 1;
      CREATE INDEX idx_assignments_unit ON employee_assignments(organization_unit_id, is_active);

      CREATE TABLE reporting_lines (
        id TEXT PRIMARY KEY,
        employee_id TEXT NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
        manager_employee_id TEXT NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
        organization_unit_id TEXT REFERENCES organization_units(id),
        relationship_type TEXT NOT NULL DEFAULT 'DIRECT' CHECK (relationship_type IN ('DIRECT', 'FUNCTIONAL', 'PROJECT')),
        source TEXT NOT NULL DEFAULT 'MANUAL' CHECK (source IN ('API', 'MANUAL')),
        started_at TEXT,
        ended_at TEXT,
        is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
        CHECK (employee_id <> manager_employee_id)
      ) STRICT;

      CREATE TABLE cross_company_assignments (
        id TEXT PRIMARY KEY,
        employee_id TEXT NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
        source_legal_entity_id TEXT NOT NULL REFERENCES legal_entities(id),
        target_legal_entity_id TEXT NOT NULL REFERENCES legal_entities(id),
        service_type TEXT NOT NULL,
        allocation_percent REAL CHECK (allocation_percent IS NULL OR (allocation_percent >= 0 AND allocation_percent <= 100)),
        started_at TEXT,
        ended_at TEXT,
        is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CHECK (source_legal_entity_id <> target_legal_entity_id)
      ) STRICT;

      CREATE TABLE employee_sync_errors (
        id INTEGER PRIMARY KEY,
        sync_run_id TEXT NOT NULL REFERENCES employee_sync_runs(id) ON DELETE CASCADE,
        external_id TEXT,
        employee_code TEXT,
        message TEXT NOT NULL,
        source_snapshot_json TEXT,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      ) STRICT;

      INSERT INTO data_sources (id, code, name, base_url)
      VALUES ('source_tcg_workspace', 'TCG_WORKSPACE', 'TCG Workspace', 'https://tcgworkspace.com');

      INSERT INTO legal_entities (id, code, name, external_id) VALUES
        ('entity_tcf', 'TCF', 'Tokyo Consulting Firm Company Limited', 'entity_tcf'),
        ('entity_tcf_legal', 'TCF_LEGAL', 'TCF Legal Firm Co., Ltd.', 'entity_tcflegal'),
        ('entity_iapf', 'IAPF', 'International Audit Professional Firm Co., Ltd.', 'entity_iapf'),
        ('entity_tcf_ma', 'TCF_MA', 'TCF M&A', NULL),
        ('entity_tcf_recruitment', 'TCF_RECRUITMENT', 'TCF Management Recruitment Co., Ltd.', 'entity_tcfmanagement');

      INSERT INTO organization_units (id, code, name, unit_type, parent_id, legal_entity_id, sort_order) VALUES
        ('org_tcf_group', 'TCF_GROUP', 'TCF Group', 'GROUP', NULL, NULL, 10),
        ('org_tcf', 'TCF', 'Tokyo Consulting Firm', 'COMPANY', 'org_tcf_group', 'entity_tcf', 20),
        ('org_tcf_accounting', 'TCF_ACCOUNTING', 'Accounting Department', 'DEPARTMENT', 'org_tcf', 'entity_tcf', 30),
        ('org_tcf_accounting_a', 'TCF_ACCOUNTING_A', 'Accounting Team A', 'TEAM', 'org_tcf_accounting', 'entity_tcf', 31),
        ('org_tcf_accounting_b', 'TCF_ACCOUNTING_B', 'Accounting Team B', 'TEAM', 'org_tcf_accounting', 'entity_tcf', 32),
        ('org_tcf_accounting_c', 'TCF_ACCOUNTING_C', 'Accounting Team C', 'TEAM', 'org_tcf_accounting', 'entity_tcf', 33),
        ('org_tcf_it', 'TCF_IT', 'IT Department', 'DEPARTMENT', 'org_tcf', 'entity_tcf', 40),
        ('org_tcf_it_team', 'TCF_IT_TEAM', 'IT Team', 'TEAM', 'org_tcf_it', 'entity_tcf', 41),
        ('org_tcf_legal', 'TCF_LEGAL', 'TCF Legal Firm', 'COMPANY', 'org_tcf_group', 'entity_tcf_legal', 50),
        ('org_iapf', 'IAPF', 'International Audit Professional Firm', 'COMPANY', 'org_tcf_group', 'entity_iapf', 60),
        ('org_tcf_ma', 'TCF_MA', 'TCF M&A', 'COMPANY', 'org_tcf_group', 'entity_tcf_ma', 70),
        ('org_tcf_recruitment', 'TCF_RECRUITMENT', 'TCF Recruitment', 'COMPANY', 'org_tcf_group', 'entity_tcf_recruitment', 80);

      INSERT INTO positions (id, code, name, rank_order, is_management) VALUES
        ('position_group_head', 'GROUP_HEAD', 'Group Head', 100, 1),
        ('position_manager', 'MANAGER', 'Manager', 90, 1),
        ('position_assistant_manager', 'ASSISTANT_MANAGER', 'Assistant Manager', 80, 1),
        ('position_senior', 'SENIOR', 'Senior', 60, 0),
        ('position_assistant_senior', 'ASSISTANT_SENIOR', 'Assistant Senior', 50, 0),
        ('position_junior', 'JUNIOR', 'Junior', 40, 0),
        ('position_staff', 'STAFF', 'Staff', 30, 0);

      INSERT INTO organization_aliases (source_id, source_field, alias_normalized, organization_unit_id, priority) VALUES
        ('source_tcg_workspace', 'entity_id', 'entity tcf', 'org_tcf', 10),
        ('source_tcg_workspace', 'entity_id', 'entity tcflegal', 'org_tcf_legal', 10),
        ('source_tcg_workspace', 'entity_id', 'entity iapf', 'org_iapf', 10),
        ('source_tcg_workspace', 'entity_id', 'entity tcfmanagement', 'org_tcf_recruitment', 10),
        ('source_tcg_workspace', 'department', 'accounting', 'org_tcf_accounting', 20),
        ('source_tcg_workspace', 'department', 'accounting department', 'org_tcf_accounting', 20),
        ('source_tcg_workspace', 'department', 'it', 'org_tcf_it_team', 20),
        ('source_tcg_workspace', 'department', 'information technology', 'org_tcf_it_team', 20),
        ('source_tcg_workspace', 'department', 'legal', 'org_tcf_legal', 30),
        ('source_tcg_workspace', 'department', 'audit', 'org_iapf', 30),
        ('source_tcg_workspace', 'department', 'm and a', 'org_tcf_ma', 30),
        ('source_tcg_workspace', 'department', 'recruitment', 'org_tcf_recruitment', 30),
        ('source_tcg_workspace', 'team_name', 'team a', 'org_tcf_accounting_a', 40),
        ('source_tcg_workspace', 'team_name', 'team b', 'org_tcf_accounting_b', 40),
        ('source_tcg_workspace', 'team_name', 'team c', 'org_tcf_accounting_c', 40),
        ('source_tcg_workspace', 'team_name', 'it team', 'org_tcf_it_team', 40);

      INSERT INTO position_aliases (source_id, alias_normalized, position_id) VALUES
        ('source_tcg_workspace', 'management', 'position_group_head'),
        ('source_tcg_workspace', 'manager', 'position_manager'),
        ('source_tcg_workspace', 'assistant manager', 'position_assistant_manager'),
        ('source_tcg_workspace', 'senior', 'position_senior'),
        ('source_tcg_workspace', 'assistant senior', 'position_assistant_senior'),
        ('source_tcg_workspace', 'assistance senior', 'position_assistant_senior'),
        ('source_tcg_workspace', 'junior', 'position_junior'),
        ('source_tcg_workspace', 'staff', 'position_staff');
    `
  },
  {
    version: 2,
    name: 'manual organization management indexes',
    sql: `
      CREATE UNIQUE INDEX idx_one_manual_primary_assignment
        ON employee_assignments(employee_id)
        WHERE assignment_source = 'MANUAL' AND assignment_type = 'PRIMARY' AND is_active = 1;
      CREATE UNIQUE INDEX idx_one_direct_manager
        ON reporting_lines(employee_id)
        WHERE relationship_type = 'DIRECT' AND is_active = 1;
      CREATE INDEX idx_reporting_manager ON reporting_lines(manager_employee_id, is_active);
      CREATE INDEX idx_cross_company_employee ON cross_company_assignments(employee_id, is_active);
    `
  },
  {
    version: 3,
    name: 'workforce arrival scoring and monthly recognition',
    sql: `
      CREATE TABLE workforce_arrival_scores (
        work_date TEXT NOT NULL,
        employee_id TEXT NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
        first_scan_at TEXT NOT NULL,
        arrival_rank INTEGER NOT NULL CHECK (arrival_rank >= 1),
        points INTEGER NOT NULL CHECK (points IN (0, 1, 3, 5)),
        recorded_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (work_date, employee_id)
      ) STRICT;

      CREATE INDEX idx_workforce_scores_period
        ON workforce_arrival_scores(work_date, points, arrival_rank);

      CREATE TABLE workforce_monthly_recognitions (
        announced_on TEXT PRIMARY KEY,
        period_start TEXT NOT NULL,
        period_end TEXT NOT NULL,
        leaders_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      ) STRICT;
    `
  },
  {
    version: 4,
    name: 'personal password helper vault',
    sql: `
      CREATE TABLE password_helper_vaults (
        user_id TEXT PRIMARY KEY,
        salt TEXT NOT NULL,
        verifier TEXT NOT NULL
      ) STRICT;
      CREATE TABLE password_helper_entries (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES password_helper_vaults(user_id) ON DELETE CASCADE,
        target_hash TEXT NOT NULL,
        ciphertext TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      ) STRICT;
      CREATE INDEX idx_password_helper_target ON password_helper_entries(user_id, target_hash);
      CREATE TABLE password_helper_pairings (
        user_id TEXT PRIMARY KEY,
        token_hash TEXT NOT NULL
      ) STRICT;
    `
  },
  {
    version: 5,
    name: 'password helper TCF sign-in lookup',
    sql: `
      CREATE TABLE password_helper_login_aliases (
        employee_id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES password_helper_vaults(user_id) ON DELETE CASCADE
      ) STRICT;
    `
  },
  {
    version: 6,
    name: 'password helper device protected PIN',
    sql: `ALTER TABLE password_helper_vaults ADD COLUMN device_secret TEXT;`
  },
  {
    version: 7,
    name: 'My Sign in opt-in and persistent browser tokens',
    sql: `
      CREATE TABLE password_helper_preferences (
        user_id TEXT PRIMARY KEY,
        enabled INTEGER NOT NULL CHECK (enabled IN (0, 1)),
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      ) STRICT;
      CREATE TABLE password_helper_browser_tokens (
        token_hash TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        created_at INTEGER NOT NULL
      ) STRICT;
      CREATE INDEX idx_password_helper_browser_tokens_user ON password_helper_browser_tokens(user_id, created_at);
    `
  },
  {
    version: 8,
    name: 'raw fingerprint time attendance records',
    sql: `
      CREATE TABLE time_attendance_settings (
        user_id TEXT PRIMARY KEY,
        settings_json TEXT NOT NULL
      ) STRICT;
      CREATE TABLE time_attendance_scans (
        id INTEGER PRIMARY KEY,
        device_ip TEXT NOT NULL,
        device_port INTEGER NOT NULL,
        user_id TEXT NOT NULL,
        device_uid TEXT NOT NULL,
        scanned_at TEXT NOT NULL,
        verify_status INTEGER NOT NULL,
        punch INTEGER NOT NULL,
        UNIQUE(device_ip,device_port,user_id,device_uid,scanned_at,verify_status,punch)
      ) STRICT;
      CREATE INDEX idx_time_attendance_device_time ON time_attendance_scans(device_ip,device_port,scanned_at DESC);
    `
  },
  {
    version: 9,
    name: 'account-scoped shared employee directory cache',
    sql: `
      CREATE TABLE directory_cache (
        owner_id TEXT NOT NULL, resource TEXT NOT NULL, value_json TEXT NOT NULL,
        updated_at TEXT NOT NULL, PRIMARY KEY(owner_id,resource)
      ) STRICT;
      CREATE TABLE directory_cached_people (
        owner_id TEXT NOT NULL, external_id TEXT NOT NULL, employee_code TEXT,
        device_user_id TEXT, full_name TEXT NOT NULL, PRIMARY KEY(owner_id,external_id)
      ) STRICT;
      CREATE INDEX idx_directory_cached_scan_id ON directory_cached_people(owner_id,device_user_id);
    `
  }
]
