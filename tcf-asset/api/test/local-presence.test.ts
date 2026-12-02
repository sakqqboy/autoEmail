import {describe,it,expect,vi,beforeEach} from 'vitest'
import {loadConfig} from '../src/config.ts'
const doubles=vi.hoisted(()=>({createDatabase:vi.fn(),presence:vi.fn(),attendance:vi.fn(),save:vi.fn(),close:vi.fn()}))
vi.mock('../src/db/pool.ts',()=>({createDatabase:doubles.createDatabase}))
vi.mock('../src/modules/workforce/workforce.service.ts',()=>({storedPresence:doubles.presence}))
vi.mock('../src/modules/workforce/attendance-records.ts',()=>({attendanceRecords:doubles.attendance,saveAttendanceChoice:doubles.save}))
import {createLocalPresence,localAttendanceUrl} from '../src/modules/workforce/local-presence.ts'
const base={env:'development',host:'127.0.0.1',databaseUrl:'postgresql://fixture:fixture@127.0.0.1:5440/tcf_asset'}
beforeEach(()=>{vi.clearAllMocks();doubles.createDatabase.mockReturnValue({close:doubles.close})})
describe('Home development attendance data source',()=>{
 it('reads attendance from the isolated ledger while preserving the authenticated caller and authorization database',async()=>{
  const config=loadConfig({NODE_ENV:'development',HOST:base.host,DATABASE_URL:base.databaseUrl} as NodeJS.ProcessEnv)
  const source=createLocalPresence(config,'tcf_attendance_local')!
  const context={db:{authorization:true},caller:{user:{id:52}},audit:{}} as unknown as import('../src/common/context.ts').RequestContext
  const period={startDate:'2026-11-16',endDate:'2026-11-16'}
  await source.attendance(context,period)
  expect(doubles.attendance).toHaveBeenCalledWith(context,expect.objectContaining({enabled:false}),period,doubles.createDatabase.mock.results[0]!.value)
  const choice={employeeId:'fixture',workDate:'2026-11-16',enabled:true,revision:0}
  await source.save(context,'overnight',choice)
  expect(doubles.save).toHaveBeenCalledWith(context,expect.objectContaining({enabled:false}),'overnight',choice,doubles.createDatabase.mock.results[0]!.value)
  await source.close()
 })
 it('selects only the collector Local DB and enforces a read-only connection',()=>{
  const url=new URL(localAttendanceUrl(base,'tcf_attendance_local')!)
  expect(url.pathname).toBe('/tcf_attendance_local');expect(url.searchParams.get('options')).toContain('default_transaction_read_only=on')
  expect(localAttendanceUrl(base)).toBeUndefined()
 })
 it('uses the live collector destination for shared Local reads instead of the obsolete isolated database',async()=>{
  const config=loadConfig({NODE_ENV:'development',HOST:base.host,DATABASE_URL:base.databaseUrl} as NodeJS.ProcessEnv)
  const policies={close:vi.fn()} as unknown as import('../src/db/pool.ts').Database
  const source=createLocalPresence(config,'shared',policies)!
  const url=new URL(doubles.createDatabase.mock.calls[0]![0].databaseUrl)
  expect(url.pathname).toBe('/tcf_asset')
  expect(url.searchParams.get('options')).toBe('-c default_transaction_read_only=on')
  doubles.presence.mockResolvedValue({present:9})
  expect(await source.read(false)).toEqual({present:9})
  expect(await source.read(true)).toEqual({present:9})
  const [ledger,workforce,policy]=doubles.presence.mock.calls[0]!
  expect(ledger).toBe(doubles.createDatabase.mock.results[0]!.value)
  expect(policy).toBe(policies);expect(workforce.enabled).toBe(false)
  await expect(workforce.readScanner()).rejects.toThrow(/stored scans only/)
  await expect(workforce.connectionReady()).rejects.toThrow(/does not open office connections/)
  await source.close();expect(policies.close).not.toHaveBeenCalled()
 })
 it('rejects shared reads against production, remote or simulation databases',()=>{
  for(const config of [{...base,env:'production'},{...base,host:'0.0.0.0'},
   {...base,databaseUrl:'postgresql://fixture@remote:5440/tcf_asset'},
   {...base,databaseUrl:'postgresql://fixture@127.0.0.1:5432/tcf_asset'},
   {...base,databaseUrl:'postgresql://fixture@127.0.0.1:5440/tcf_asset_test'}])
   expect(()=>localAttendanceUrl(config,'shared')).toThrow(/Local attendance/)
  expect(doubles.createDatabase).not.toHaveBeenCalled()
 })
 it('rejects Production, remote hosts and other databases before opening a connection',()=>{
  for(const [config,name] of [[{...base,env:'production'},'tcf_attendance_local'],[{...base,host:'0.0.0.0'},'tcf_attendance_local'],[{...base,databaseUrl:'postgresql://fixture@remote:5440/db'},'tcf_attendance_local'],[base,'production']] as const)
   expect(()=>localAttendanceUrl(config,name)).toThrow(/Local attendance/)
  expect(doubles.createDatabase).not.toHaveBeenCalled()
 })
 it('serves persisted presence on normal and forced refresh without enabling scanner reads',async()=>{
  const config=loadConfig({NODE_ENV:'development',HOST:base.host,DATABASE_URL:base.databaseUrl} as NodeJS.ProcessEnv)
  const policies={close:vi.fn()} as unknown as import('../src/db/pool.ts').Database
  const source=createLocalPresence(config,'tcf_attendance_local',policies)!
  const summary={present:46,unmatchedScans:1};doubles.presence.mockResolvedValue(summary)
  expect(await source.read(false)).toBe(summary);expect(await source.read(true)).toBe(summary)
  const [,workforce]=doubles.presence.mock.calls[1]!
  expect(workforce.enabled).toBe(false);expect(doubles.presence).toHaveBeenCalledTimes(2)
  expect(doubles.presence.mock.calls[1]![2]).toBe(policies)
  await expect(workforce.readScanner()).rejects.toThrow(/stored scans only/)
  await expect(workforce.connectionReady()).rejects.toThrow(/does not open office connections/)
  await source.close();expect(doubles.close).toHaveBeenCalledOnce()
 })
})
