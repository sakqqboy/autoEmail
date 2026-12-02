import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { loadConfig } from '../../src/config.ts'
import { createDatabase } from '../../src/db/pool.ts'
import { presence } from '../../src/modules/workforce/workforce.service.ts'
import { readTcgAttendance } from '../../src/modules/workforce/tcg-attendance.ts'
import { APP_URL, freshDatabase } from '../support/db.ts'

const scanner = vi.hoisted(() => ({
  records: [] as Array<{ deviceUserId: string; recordTime: string }>,
  unavailable: false
}))

vi.mock('../../src/modules/workforce/hip-reader.ts',()=>({readHipScanner:async()=>{if(scanner.unavailable)throw new Error('Connection timeout');return scanner.records}}))

vi.mock('@graphland/zkteco', () => ({
  ZKTecoClient: class {
    async connect() {
      if (scanner.unavailable) throw new Error('Connection timeout')
    }
    async getAttendances() { return scanner.records }
    async disconnect() {}
  }
}))
vi.mock('../../src/modules/workforce/tcg-attendance.ts', () => ({ readTcgAttendance: vi.fn() }))

const db = createDatabase({ databaseUrl: APP_URL() })
const config = loadConfig({ DATABASE_URL: APP_URL(), WORKFORCE_ENABLED: 'true', WORKFORCE_SOURCE: 'scanners',IAPF_FINGERPRINT_ENABLED:'true' }).workforce

beforeAll(async () => {
  await freshDatabase()
  await db.transaction({ userId: null }, async (client) => {
    for (const [id, code] of [['arrival-a', 'TH9001'], ['arrival-b', 'TH9002']] as const) {
      await client.query(
        `WITH person AS (
           INSERT INTO users (tcg_user_id, employee_code, display_name)
           VALUES ($1, $2, $1) RETURNING id
         ) INSERT INTO workspace_employee_profiles (user_id, external_id, status, source_payload)
           SELECT id, $1, 'Active', jsonb_build_object('deviceUserId',$3::text) FROM person`, [id, code, code.slice(2)]
      )
    }
  })
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-10-07T05:00:00Z'))
})

afterAll(async () => {
  vi.useRealTimers()
  await db.close()
})

const stored = () => db.query(
  `SELECT u.employee_code AS code, s.arrival_rank AS rank, s.points,
          to_char(s.first_scan_at AT TIME ZONE 'Asia/Bangkok', 'HH24:MI') AS time
   FROM workforce_arrival_scores s JOIN users u ON u.id = s.user_id
   WHERE s.work_date = '2026-10-07' ORDER BY s.arrival_rank`
)

describe('central attendance refresh as the restricted API database role', () => {
  it('replaces a previous snapshot and recalculates the first arrival and ranks', async () => {
    scanner.records = [
      { deviceUserId: '9001', recordTime: '2026-10-07T08:30:00+07:00' },
      { deviceUserId: '9002', recordTime: '2026-10-07T09:00:00+07:00' }
    ]
    expect(await presence(db, config, true)).toMatchObject({ present: 2, status: 'live' })
    expect(await stored()).toEqual([
      { code: 'TH9001', rank: 1, points: 5, time: '08:30' },
      { code: 'TH9002', rank: 2, points: 3, time: '09:00' }
    ])

    scanner.records.push({ deviceUserId: '9002', recordTime: '2026-10-07T08:00:00+07:00' })
    await presence(db, config, true)
    expect(await stored()).toEqual([
      { code: 'TH9002', rank: 1, points: 5, time: '08:00' },
      { code: 'TH9001', rank: 2, points: 3, time: '08:30' }
    ])
  })

  it('preserves the last stored scores when the sources cannot be reached', async () => {
    const before = await stored()
    scanner.unavailable = true
    expect(await presence(db, config, true)).toMatchObject({ present: null, status: 'unavailable' })
    expect(await stored()).toEqual(before)
  })

  it('ignores a legacy TCG source setting and never fetches TCG clock-ins', async () => {
    scanner.unavailable = false
    scanner.records = [{ deviceUserId: '9001', recordTime: '2026-10-07T08:00:00+07:00' }]
    const legacy = loadConfig({ DATABASE_URL: APP_URL(), WORKFORCE_ENABLED: 'true', WORKFORCE_SOURCE: 'tcg' }).workforce
    expect(legacy.source).toBe('scanners')
    expect(await presence(db, legacy, true)).toMatchObject({ present: 1, arrivals: [{ employeeId: 'arrival-a', sourceId: 'tcf' }] })
    expect(readTcgAttendance).not.toHaveBeenCalled()
  })

  it('shows only genuine current Bangkok-day ledger entries during a scanner outage', async () => {
    await db.transaction({userId:null}, client => client.query(
      `INSERT INTO terminal_scans(terminal_id,device_user_id,scanned_at,fingerprint,device_ip,device_port)
       VALUES ('tcf','9001','2026-10-07T08:12:00+07',repeat('a',64),'192.168.1.163',4370),
              ('tcf','9002','2026-10-06T23:59:00+07',repeat('b',64),'192.168.1.163',4370)`))
    scanner.unavailable = true
    const before = await stored()
    expect(await presence(db,config,true)).toMatchObject({status:'stale',present:1,arrivals:[{employeeId:'arrival-a',sourceId:'tcf'}]})
    expect(await stored()).toEqual(before)
    let release!: () => void
    const waiting = new Promise<void>(resolve=>{release=resolve})
    const slow = {...config, readScanner: async () => {await waiting;return []}}
    try {
      expect(await presence(db,slow,false,true)).toMatchObject({present:1,status:'stale',arrivals:[{employeeId:'arrival-a'}]})
    } finally {release();await presence(db,slow)}
    vi.setSystemTime(new Date('2026-10-08T00:01:00+07:00'))
    expect(await presence(db,config)).toMatchObject({status:'unavailable',present:null,arrivals:[]})
  })
})
