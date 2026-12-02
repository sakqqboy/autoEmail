import type { Client, Database } from '../../db/pool.ts'

export interface AnnouncementRow {
  id: number
  title: string
  body: string
  postedAt: string
  startsAt: string
  endsAt: string
  allDepartments: boolean
  /** The department it was posted from, as TCF Connect names it. */
  fromDepartment: string
  fromDepartmentName: string
  postedByName: string
  postedByEmployeeCode: string | null
  /** The departments it is addressed to, in reference-data order. */
  audience: string[]
  /** Whether the caller posted it. */
  mine: boolean
}

export interface DepartmentRef {
  id: number
  code: string
  portalDepartment: string
}

const UTC = (column: string): string => `to_char(${column} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')`

/**
 * The departments TCF Connect opens onto, by the id the portal uses.
 *
 * The portal sends `hr`, `it`, `accounting` — its own ids — and never this
 * server's codes. `departments.portal_department` is the column that exists to
 * translate, and using it here means the two never have to agree on whether
 * Accounting is `ACC` or `ACCOUNTING`. Departments with no portal page (JPM,
 * MGMT in the reference data) are simply not addressable. Audit has its own portal page.
 */
export function portalDepartments(db: Database): Promise<DepartmentRef[]> {
  return db.query<DepartmentRef>(
    `SELECT id::int AS "id", code, portal_department AS "portalDepartment"
     FROM departments
     WHERE portal_department IS NOT NULL
     ORDER BY id`
  )
}

const COLUMNS = `
  a.id::int AS "id", a.title, a.body, ${UTC('a.posted_at')} AS "postedAt",
  ${UTC('a.starts_at')} AS "startsAt", ${UTC('a.ends_at')} AS "endsAt",
  a.all_departments AS "allDepartments",
  d.portal_department AS "fromDepartment", d.name_en AS "fromDepartmentName",
  u.display_name AS "postedByName", u.employee_code AS "postedByEmployeeCode",
  (a.posted_by = $1) AS "mine",
  coalesce((
    SELECT array_agg(ad.portal_department ORDER BY ad.id)
    FROM announcement_audiences aa
    JOIN departments ad ON ad.id = aa.department_id
    WHERE aa.announcement_id = a.id AND ad.portal_department IS NOT NULL
  ), ARRAY[]::text[]) AS "audience"
FROM announcements a
JOIN departments d ON d.id = a.department_id
JOIN users u ON u.id = a.posted_by`

/** Addressed to the department in `$2` — always the caller's own. */
const ADDRESSED = `EXISTS (
  SELECT 1 FROM announcement_audiences aa
  WHERE aa.announcement_id = a.id AND aa.department_id = $2)`

/**
 * What one department has announced — its Announcement program's page.
 *
 * ── Who may read what ─────────────────────────────────────────────────────
 *
 * The author can review their own future posts; everyone else sees an item
 * only after it starts and only if their department is in its audience.
 */
export function announcementsPostedBy(
  db: Database,
  callerId: number,
  callerDepartmentId: number | null,
  departmentId: number,
  limit = 200
): Promise<AnnouncementRow[]> {
  return db.query<AnnouncementRow>(
    `SELECT ${COLUMNS}
     WHERE a.department_id = $3 AND (a.posted_by = $1 OR
       (a.starts_at <= now() AND ((a.all_departments AND $2::bigint IS NOT NULL) OR ${ADDRESSED})))
     ORDER BY a.id DESC LIMIT $4`,
    [callerId, callerDepartmentId, departmentId, limit]
  )
}

/** What has been addressed to the caller — the home screen's panel. */
export function announcementsForMe(
  db: Database,
  callerId: number,
  callerDepartmentId: number | null,
  limit = 200
): Promise<AnnouncementRow[]> {
  return db.query<AnnouncementRow>(
    `SELECT ${COLUMNS}
     WHERE a.starts_at <= now() AND a.ends_at > now()
       AND (a.all_departments OR ${ADDRESSED})
     ORDER BY a.id LIMIT $3`,
    [callerId, callerDepartmentId, limit]
  )
}

export async function insertAnnouncement(
  client: Client,
  input: { departmentId: number; postedBy: number; title: string; body: string; audienceIds: number[];
    allDepartments: boolean; startsAt: Date; endsAt: Date }
): Promise<number> {
  const inserted = await client.query<{ id: number }>(
    `INSERT INTO announcements (department_id, posted_by, title, body, all_departments, starts_at, ends_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id::int AS "id"`,
    [input.departmentId, input.postedBy, input.title, input.body, input.allDepartments, input.startsAt, input.endsAt]
  )
  const id = inserted.rows[0]!.id
  // One statement rather than a loop: the audience is written with the
  // announcement or not at all, and the caller's transaction is what makes
  // that true.
  await client.query(
    `INSERT INTO announcement_audiences (announcement_id, department_id)
     SELECT $1, unnest($2::bigint[])`,
    [id, input.audienceIds]
  )
  return id
}

export function announcementById(
  db: Database,
  callerId: number,
  callerDepartmentId: number | null,
  id: number
): Promise<AnnouncementRow | undefined> {
  return db.one<AnnouncementRow>(
    `SELECT ${COLUMNS} WHERE a.id = $3 AND (a.posted_by = $1 OR ${ADDRESSED})`,
    [callerId, callerDepartmentId, id]
  )
}
