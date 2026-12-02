import type { Client, Database } from '../../db/pool.ts'

export type ConfigurationKind = 'PERMANENT' | 'EXPIRING'

export interface PersonRef {
  id: number
  displayName: string
  employeeCode: string | null
}

export interface ConfigurationReminderRow {
  id: number
  kind: ConfigurationKind
  configurationKey: string | null
  programName: string
  configurationName: string
  expiresOn: string | null
  remindOn: string | null
  details: string | null
  status: 'ACTIVE' | 'COMPLETED'
  isDue: boolean
  secretConfigured: boolean
  createdBy: PersonRef
  completedBy: PersonRef | null
  updatedBy: PersonRef | null
  createdAt: string
  completedAt: string | null
  updatedAt: string | null
}

const UTC = (column: string): string => `to_char(${column} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')`
const PERSON = (alias: string): string => `jsonb_build_object('id', ${alias}.id::int, 'displayName', ${alias}.display_name,
    'employeeCode', ${alias}.employee_code)`
const COLUMNS = `
  r.id::int AS "id", r.kind, r.configuration_key AS "configurationKey",
  r.program_name AS "programName", r.configuration_name AS "configurationName",
  CASE WHEN r.expires_on IS NULL THEN NULL ELSE to_char(r.expires_on, 'YYYY-MM-DD') END AS "expiresOn",
  CASE WHEN r.remind_on IS NULL THEN NULL ELSE to_char(r.remind_on, 'YYYY-MM-DD') END AS "remindOn",
  r.details, r.status,
  (r.kind = 'EXPIRING' AND r.status = 'ACTIVE' AND r.remind_on <= (now() AT TIME ZONE 'Asia/Bangkok')::date) AS "isDue",
  (r.encrypted_payload IS NOT NULL) AS "secretConfigured",
  ${PERSON('creator')} AS "createdBy",
  CASE WHEN completer.id IS NULL THEN NULL ELSE ${PERSON('completer')} END AS "completedBy",
  CASE WHEN updater.id IS NULL THEN NULL ELSE ${PERSON('updater')} END AS "updatedBy",
  ${UTC('r.created_at')} AS "createdAt",
  CASE WHEN r.completed_at IS NULL THEN NULL ELSE ${UTC('r.completed_at')} END AS "completedAt",
  CASE WHEN r.updated_at IS NULL THEN NULL ELSE ${UTC('r.updated_at')} END AS "updatedAt"
FROM configuration_reminders r
JOIN users creator ON creator.id = r.created_by
LEFT JOIN users completer ON completer.id = r.completed_by
LEFT JOIN users updater ON updater.id = r.updated_by`

export function list(db: Database, activeExpiringOnly = false): Promise<ConfigurationReminderRow[]> {
  return db.query<ConfigurationReminderRow>(
    `SELECT ${COLUMNS}
     ${activeExpiringOnly ? "WHERE r.status = 'ACTIVE' AND r.kind = 'EXPIRING'" : ''}
     ORDER BY (r.status = 'ACTIVE') DESC, (r.kind = 'PERMANENT') DESC,
       r.remind_on NULLS LAST, r.id DESC
     LIMIT 500`
  )
}

export function byId(db: Database, id: number): Promise<ConfigurationReminderRow | undefined> {
  return db.one<ConfigurationReminderRow>(`SELECT ${COLUMNS} WHERE r.id = $1`, [id])
}

export async function insert(client: Client, input: {
  kind: ConfigurationKind
  programName: string
  configurationName: string
  expiresOn: string | null
  remindOn: string | null
  details: string | null
  createdBy: number
}): Promise<number> {
  const result = await client.query<{ id: number }>(
    `INSERT INTO configuration_reminders
       (kind, program_name, configuration_name, expires_on, remind_on, details, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     RETURNING id::int AS "id"`,
    [input.kind, input.programName, input.configurationName, input.expiresOn, input.remindOn, input.details, input.createdBy]
  )
  return result.rows[0]!.id
}

export async function update(client: Client, id: number, input: {
  kind: ConfigurationKind
  programName: string
  configurationName: string
  expiresOn: string | null
  remindOn: string | null
  details: string | null
  updatedBy: number
}): Promise<boolean> {
  const result = await client.query(
    `UPDATE configuration_reminders SET
       kind = $2, program_name = $3, configuration_name = $4,
       expires_on = $5, remind_on = $6, details = $7,
       updated_by = $8, updated_at = now()
     WHERE id = $1 AND status = 'ACTIVE' AND configuration_key IS NULL`,
    [id, input.kind, input.programName, input.configurationName, input.expiresOn, input.remindOn, input.details, input.updatedBy]
  )
  return result.rowCount === 1
}

export async function complete(client: Client, id: number, completedBy: number): Promise<boolean> {
  const result = await client.query(
    `UPDATE configuration_reminders
     SET status = 'COMPLETED', completed_by = $2, completed_at = now(), updated_by = $2, updated_at = now()
     WHERE id = $1 AND status = 'ACTIVE' AND kind = 'EXPIRING'`,
    [id, completedBy]
  )
  return result.rowCount === 1
}

export interface StoredDirectAdminCredential {
  encryptedPayload: string
  updatedAt: string
  updatedBy: PersonRef
}

export interface StoredThaiDataCredential extends StoredDirectAdminCredential {
  expiresOn: string
  remindOn: string
}

export type StoredThaiDataRenewalAccount = StoredDirectAdminCredential

export function directAdminCredential(db: Database): Promise<StoredDirectAdminCredential | undefined> {
  return db.one<StoredDirectAdminCredential>(
    `SELECT r.encrypted_payload AS "encryptedPayload", ${UTC('COALESCE(r.updated_at, r.created_at)')} AS "updatedAt",
       ${PERSON('editor')} AS "updatedBy"
     FROM configuration_reminders r
     JOIN users editor ON editor.id = COALESCE(r.updated_by, r.created_by)
     WHERE r.configuration_key = 'directadmin-login-key' AND r.encrypted_payload IS NOT NULL`
  )
}

export async function upsertDirectAdminCredential(client: Client, input: {
  encryptedPayload: string
  actorId: number
}): Promise<number> {
  const result = await client.query<{ id: number }>(
    `INSERT INTO configuration_reminders
       (kind, configuration_key, program_name, configuration_name, details, encrypted_payload,
        created_by, updated_by, updated_at)
     VALUES ('PERMANENT', 'directadmin-login-key', 'Email for New Employee',
       'DirectAdmin and Login Key',
       'Permanent server-side credential. Edit here when IT rotates the restricted Login Key.',
       $1, $2, $2, now())
     ON CONFLICT (configuration_key) DO UPDATE SET
       encrypted_payload = EXCLUDED.encrypted_payload,
       updated_by = EXCLUDED.updated_by,
       updated_at = now(),
       status = 'ACTIVE', completed_by = NULL, completed_at = NULL
     RETURNING id::int AS "id"`,
    [input.encryptedPayload, input.actorId]
  )
  return result.rows[0]!.id
}

export function thaiDataRenewalAccount(db: Database): Promise<StoredThaiDataRenewalAccount | undefined> {
  return db.one<StoredThaiDataRenewalAccount>(
    `SELECT r.encrypted_payload AS "encryptedPayload", ${UTC('COALESCE(r.updated_at, r.created_at)')} AS "updatedAt",
       ${PERSON('editor')} AS "updatedBy"
     FROM configuration_reminders r
     JOIN users editor ON editor.id = COALESCE(r.updated_by, r.created_by)
     WHERE r.configuration_key = 'thaidata-renewal-account' AND r.encrypted_payload IS NOT NULL`
  )
}

export async function upsertThaiDataRenewalAccount(client: Client, input: {
  encryptedPayload: string
  actorId: number
}): Promise<number> {
  const result = await client.query<{ id: number }>(
    `INSERT INTO configuration_reminders
       (kind, configuration_key, program_name, configuration_name, details, encrypted_payload,
        created_by, updated_by, updated_at)
     VALUES ('PERMANENT', 'thaidata-renewal-account', 'Email for New Employee',
       'THAI DATA Renewal Account',
       'Encrypted server-side account used only when IT explicitly renews the provider token.',
       $1, $2, $2, now())
     ON CONFLICT (configuration_key) DO UPDATE SET
       encrypted_payload = EXCLUDED.encrypted_payload,
       updated_by = EXCLUDED.updated_by,
       updated_at = now(),
       status = 'ACTIVE', completed_by = NULL, completed_at = NULL
     RETURNING id::int AS "id"`,
    [input.encryptedPayload, input.actorId]
  )
  return result.rows[0]!.id
}

export function thaiDataCredential(db: Database): Promise<StoredThaiDataCredential | undefined> {
  return db.one<StoredThaiDataCredential>(
    `SELECT r.encrypted_payload AS "encryptedPayload",
       to_char(r.expires_on, 'YYYY-MM-DD') AS "expiresOn",
       to_char(r.remind_on, 'YYYY-MM-DD') AS "remindOn",
       ${UTC('COALESCE(r.updated_at, r.created_at)')} AS "updatedAt",
       ${PERSON('editor')} AS "updatedBy"
     FROM configuration_reminders r
     JOIN users editor ON editor.id = COALESCE(r.updated_by, r.created_by)
     WHERE r.configuration_key = 'thaidata-provider-token' AND r.encrypted_payload IS NOT NULL`
  )
}

export async function upsertThaiDataCredential(client: Client, input: {
  encryptedPayload: string
  expiresOn: string
  remindOn: string
  actorId: number
}): Promise<number> {
  const result = await client.query<{ id: number }>(
    `INSERT INTO configuration_reminders
       (kind, configuration_key, program_name, configuration_name, expires_on, remind_on,
        details, encrypted_payload, created_by, updated_by, updated_at)
     VALUES ('EXPIRING', 'thaidata-provider-token', 'Email for New Employee',
       'THAI DATA Mail Provider Token', $2, $3,
       'Encrypted server-side token. IT renews it before expiry; HR never enters or receives it.',
       $1, $4, $4, now())
     ON CONFLICT (configuration_key) DO UPDATE SET
       kind = 'EXPIRING', expires_on = EXCLUDED.expires_on, remind_on = EXCLUDED.remind_on,
       encrypted_payload = EXCLUDED.encrypted_payload,
       updated_by = EXCLUDED.updated_by, updated_at = now(),
       status = 'ACTIVE', completed_by = NULL, completed_at = NULL
     RETURNING id::int AS "id"`,
    [input.encryptedPayload, input.expiresOn, input.remindOn, input.actorId]
  )
  return result.rows[0]!.id
}
