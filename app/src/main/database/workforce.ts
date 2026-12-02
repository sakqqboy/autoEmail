import type { DatabaseSync } from 'node:sqlite'
import type {
  WorkforceArrivalScore,
  WorkforceLeaderboardEntry,
  WorkforceRecognition,
  WorkforceScoringPeriod
} from '../../shared/workforcePresence'

interface RecognitionRow {
  period_start: string
  period_end: string
  announced_on: string
  leaders_json: string
  created_at: string
}

interface LeaderRow {
  employee_id: string
  employee_code: string | null
  full_name: string
  points: number
  first_place_days: number
  second_place_days: number
  third_place_days: number
}

/** Replaces the scanner-derived scores in a date range as one atomic snapshot. */
export function replaceWorkforceArrivalScores(
  database: DatabaseSync,
  startDate: string,
  endDate: string,
  scores: readonly WorkforceArrivalScore[]
): void {
  const insert = database.prepare(`
    INSERT INTO workforce_arrival_scores
      (work_date, employee_id, first_scan_at, arrival_rank, points, recorded_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `)
  const recordedAt = new Date().toISOString()
  database.exec('BEGIN IMMEDIATE')
  try {
    database.prepare('DELETE FROM workforce_arrival_scores WHERE work_date BETWEEN ? AND ?')
      .run(startDate, endDate)
    for (const score of scores) {
      insert.run(
        score.workDate,
        score.employeeId,
        score.firstScanAt,
        score.rank,
        score.points,
        recordedAt
      )
    }
    database.exec('COMMIT')
  } catch (error) {
    database.exec('ROLLBACK')
    throw error
  }
}

/**
 * Freezes the leaderboard the first time the app successfully reads the
 * scanner on or after the 21st. Later historical device changes cannot rewrite
 * an announcement that people have already seen.
 */
export function readOrCreateWorkforceRecognition(
  database: DatabaseSync,
  period: WorkforceScoringPeriod,
  now = new Date()
): WorkforceRecognition | null {
  const existing = readWorkforceRecognition(database, period.announcedOn)
  if (existing) return existing

  const leaders = database.prepare(`
    SELECT
      scores.employee_id,
      employees.employee_code,
      employees.full_name,
      SUM(scores.points) AS points,
      SUM(CASE WHEN scores.arrival_rank = 1 THEN 1 ELSE 0 END) AS first_place_days,
      SUM(CASE WHEN scores.arrival_rank = 2 THEN 1 ELSE 0 END) AS second_place_days,
      SUM(CASE WHEN scores.arrival_rank = 3 THEN 1 ELSE 0 END) AS third_place_days
    FROM workforce_arrival_scores AS scores
    JOIN employees ON employees.id = scores.employee_id
    WHERE scores.work_date BETWEEN ? AND ?
    GROUP BY scores.employee_id, employees.employee_code, employees.full_name
    HAVING SUM(scores.points) > 0
    ORDER BY
      points DESC,
      first_place_days DESC,
      second_place_days DESC,
      third_place_days DESC,
      employees.full_name COLLATE NOCASE ASC
    LIMIT 3
  `).all(period.startDate, period.endDate) as unknown as LeaderRow[]

  if (leaders.length === 0) return null
  const entries = leaders.map(toLeaderboardEntry)
  const createdAt = now.toISOString()
  database.prepare(`
    INSERT INTO workforce_monthly_recognitions
      (announced_on, period_start, period_end, leaders_json, created_at)
    VALUES (?, ?, ?, ?, ?)
  `).run(period.announcedOn, period.startDate, period.endDate, JSON.stringify(entries), createdAt)
  return {
    periodStart: period.startDate,
    periodEnd: period.endDate,
    announcedOn: period.announcedOn,
    createdAt,
    leaders: entries
  }
}

export function readWorkforceRecognition(
  database: DatabaseSync,
  announcedOn: string
): WorkforceRecognition | null {
  const row = database.prepare(`
    SELECT period_start, period_end, announced_on, leaders_json, created_at
    FROM workforce_monthly_recognitions
    WHERE announced_on = ?
  `).get(announcedOn) as RecognitionRow | undefined
  if (!row) return null
  try {
    const leaders = JSON.parse(row.leaders_json) as WorkforceLeaderboardEntry[]
    if (!Array.isArray(leaders)) return null
    return {
      periodStart: row.period_start,
      periodEnd: row.period_end,
      announcedOn: row.announced_on,
      createdAt: row.created_at,
      leaders
    }
  } catch {
    return null
  }
}

function toLeaderboardEntry(row: LeaderRow): WorkforceLeaderboardEntry {
  return {
    employeeId: row.employee_id,
    employeeCode: row.employee_code ?? '',
    fullName: row.full_name,
    points: Number(row.points),
    firstPlaceDays: Number(row.first_place_days),
    secondPlaceDays: Number(row.second_place_days),
    thirdPlaceDays: Number(row.third_place_days)
  }
}
