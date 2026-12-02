import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import { MIGRATIONS } from '../src/main/database/migrations'
import { cacheDirectory, cachedDirectory } from '../src/main/database/directory-cache'
import { storeTerminalScans, terminalScanPage } from '../src/main/database/time-attendance'
import { attendanceCsv, DEFAULT_TERMINAL } from '../src/shared/timeAttendance'
import type { StoredEmployee } from '../src/shared/organization'

let db: DatabaseSync
const query = { ip: DEFAULT_TERMINAL.ip, port: DEFAULT_TERMINAL.port }
const person = (id: string, fullName: string, deviceUserId: string | null, employeeCode = 'A17') => ({ externalId:id,fullName,deviceUserId,employeeCode }) as StoredEmployee
beforeEach(()=>{
  db=new DatabaseSync(':memory:')
  for(const migration of MIGRATIONS.filter(m=>m.version>=8))db.exec(migration.sql)
  storeTerminalScans(db,DEFAULT_TERMINAL,[{userId:'0017',uid:'999',scannedAt:'2026-10-27T08:00:00',status:1,punch:0}])
})
afterEach(()=>db.close())
describe('local employee mirror for native scans',()=>{
  it('shows and searches cached names without an upstream attendance sync',()=>{
    cacheDirectory(db,'owner-a','employees',[person('a','Alice Example','0017')])
    const page=terminalScanPage(db,{...query,search:'alice'},new Date(),'owner-a')
    expect(page.total).toBe(1)
    expect(page.records[0]).toMatchObject({employeeName:'Alice Example',userId:'0017',uid:'999'})
    expect(attendanceCsv(page.records)).toContain('Alice Example')
  })
  it('preserves exact device identifiers and never treats internal UID as an employee ID',()=>{
    cacheDirectory(db,'owner-a','employees',[person('a','Wrong zero format','17'),person('b','Wrong internal UID','999')])
    expect(terminalScanPage(db,query,new Date(),'owner-a').records[0]?.employeeName).toBeNull()
  })
  it('refuses ambiguous identity bindings',()=>{
    cacheDirectory(db,'owner-a','employees',[person('a','Alice','0017'),person('b','Bob','0017')])
    expect(terminalScanPage(db,query,new Date(),'owner-a').records[0]?.employeeName).toBeNull()
  })
  it('never uses a different signed-in account cache',()=>{
    cacheDirectory(db,'owner-a','employees',[person('a','Alice','0017')])
    expect(cachedDirectory(db,'owner-b','employees')).toBeUndefined()
    expect(terminalScanPage(db,query,new Date(),'owner-b').records[0]?.employeeName).toBeNull()
  })
  it('replaces the mirror atomically and does not fall back from an explicit different scanner binding',()=>{
    cacheDirectory(db,'owner-a','employees',[person('a','Previous name','0017')])
    cacheDirectory(db,'owner-a','employees',[person('a','Changed binding','different','0017')])
    expect(terminalScanPage(db,query,new Date(),'owner-a').records[0]?.employeeName).toBeNull()
    expect(cachedDirectory<StoredEmployee[]>(db,'owner-a','employees')?.[0]?.fullName).toBe('Changed binding')
  })
})
