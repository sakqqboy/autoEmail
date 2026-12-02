import { afterEach,beforeEach,describe,expect,it,vi } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import { MIGRATIONS } from '../src/main/database/migrations'
import { readTerminalSettings,saveTerminalSettings } from '../src/main/database/time-attendance'
import { DEFAULT_TERMINAL } from '../src/shared/timeAttendance'

const scope=vi.hoisted(()=>({
  handlers:new Map<string,(...args:unknown[])=>Promise<unknown>>(),
  session:{user:{id:'hr-user',employeeId:'TH1001'}} as {user:{id:string;employeeId:string}}|null,
  department:'hr',disabled:[] as string[],databaseReads:0,database:null as unknown,packaged:false,centralSource:false,
  api:vi.fn(),write:vi.fn(),saveDialog:vi.fn(),connect:vi.fn()
}))
vi.mock('electron',()=>({app:{get isPackaged(){return scope.packaged}},ipcMain:{handle:(name:string,action:(...args:unknown[])=>Promise<unknown>)=>scope.handlers.set(name,action)},
  BrowserWindow:{fromWebContents:()=>null},dialog:{showSaveDialog:scope.saveDialog}}))
vi.mock('node:fs/promises',()=>({writeFile:scope.write}))
vi.mock('../src/main/auth/session',()=>({requireSignedIn:()=>{
  if(!scope.session)throw new Error('Please sign in to TCF Connect first.')
  return scope.session
}}))
vi.mock('../src/main/api/tcf-asset',()=>({
  assetApiUrl:()=>'https://central.example/api/v1', usesProductionData:()=>scope.packaged||scope.centralSource,
  getMe:async()=>({department:{portalDepartment:scope.department},roles:[]}),requestFromRenderer:scope.api
}))
vi.mock('../src/main/database/connection',()=>({getAppDatabase:()=>{scope.databaseReads++;return scope.database}}))
vi.mock('@graphland/zkteco',()=>({COMMANDS:{},ZKTecoClient:class {connect=scope.connect}}))
import { registerTimeAttendanceHandlers,stopTimeAttendanceForSignOut } from '../src/main/ipc/time-attendance'

const target={...DEFAULT_TERMINAL,id:'tcf',supported:true,enabled:true,message:null}
const iapfTarget={...target,id:'iapf',label:'IAPF office',ip:'192.168.10.10',port:5005,driver:'hip'}
const centralState={terminalId:'tcf',supported:true,busy:false,lastSyncAt:'2026-11-04T03:00:00Z',lastAttemptAt:'2026-11-04T03:00:00Z',
  phase:'ready',automatic:false,status:'READY',downloaded:5,added:2,message:'Read by the central server through the office VPN.',device:null,errorCode:null}
const records=[{id:501,userId:'00017',uid:'',employeeName:'Central employee',scannedAt:'2026-11-04T08:30:00+07:00',status:null,punch:null,deviceIp:target.ip,devicePort:target.port}]
const page={records,total:1,summary:{total:1,today:1,peopleToday:1,hourly:Array(24).fill(0)}}
const csv='\uFEFF"Scan time (device local)","Device user ID"\r\n"2026-11-04 08:30:00+07:00","00017"\r\n'
beforeEach(()=>{
  scope.session={user:{id:'hr-user',employeeId:'TH1001'}};scope.department='hr';scope.disabled=[];scope.databaseReads=0;scope.packaged=false;scope.centralSource=false;scope.handlers.clear()
  scope.api.mockReset();scope.write.mockReset();scope.connect.mockReset();scope.saveDialog.mockReset();scope.saveDialog.mockResolvedValue({canceled:true})
  scope.api.mockImplementation(async(request:{path:string})=>{
    if(request.path==='/app-control')return {disabled:scope.disabled,enabled:[],canManage:false,access:{'time-attendance':scope.department==='hr'?'manage':'none'}}
    if(request.path==='/scanner-attendance/settings')return {enabled:true,source:'central-scanner',terminals:[target,iapfTarget]}
    if(request.path.endsWith('/scans'))return page
    if(request.path.endsWith('/export'))return {csv,records:1}
    return centralState
  })
  const db=new DatabaseSync(':memory:');for(const migration of MIGRATIONS.filter(value=>value.version>=8))db.exec(migration.sql)
  scope.database=db;registerTimeAttendanceHandlers()
})
afterEach(()=>{stopTimeAttendanceForSignOut();(scope.database as DatabaseSync).close()})
const call=(channel:string,input?:unknown):Promise<unknown>=>scope.handlers.get(`time-attendance:${channel}`)!({sender:{}},input)

describe('central Time Attendance IPC',()=>{
  it.each(['installed viewer','source viewer using the central API'])('lets a %s read stored records while refusing scanner actions',async viewer=>{
    scope.packaged=viewer==='installed viewer'
    scope.centralSource=!scope.packaged
    expect(await call('settings')).toMatchObject({ok:true,value:{readOnly:true}})
    expect(await call('records',target)).toMatchObject({ok:true,value:page})
    for(const action of ['test','sync','start'])expect(await call(action,target)).toMatchObject({ok:false})
    expect(scope.api.mock.calls.some(([request])=>request.path.endsWith('/sync'))).toBe(false)
    expect(scope.connect).not.toHaveBeenCalled()
  })
  it('selects IAPF through the configured server identity and routes its history separately',async()=>{
    expect(await call('settings','iapf')).toMatchObject({ok:true,value:{settings:{ip:'192.168.10.10',port:5005,driver:'hip'}}})
    expect(await call('sync',iapfTarget)).toMatchObject({ok:true})
    expect(scope.api).toHaveBeenLastCalledWith({method:'POST',path:'/scanner-attendance/terminals/iapf/sync',body:{}})
    await call('records',iapfTarget)
    expect(scope.api.mock.calls.at(-1)?.[0].path).toBe('/scanner-attendance/terminals/iapf/scans')
    expect(await call('settings','other')).toMatchObject({ok:false})
    expect(scope.connect).not.toHaveBeenCalled()
  })
  it('uses configured central settings while preserving a different legacy desktop endpoint',async()=>{
    const legacy={...DEFAULT_TERMINAL,ip:'192.168.1.120',port:5055,intervalSeconds:90}
    saveTerminalSettings(scope.database as DatabaseSync,'hr-user',legacy)
    expect(await call('settings')).toMatchObject({ok:true,value:{settings:{ip:target.ip,port:target.port},state:{automatic:false,device:null,phase:'ready'}}})
    expect(readTerminalSettings(scope.database as DatabaseSync,'hr-user')).toEqual(legacy)
    expect(scope.databaseReads).toBe(0);expect(scope.connect).not.toHaveBeenCalled()
  })
  it('refuses signed-out access before querying any central or legacy attendance',async()=>{
    scope.session=null
    expect(await call('settings')).toMatchObject({ok:false})
    expect(scope.api).not.toHaveBeenCalled();expect(scope.databaseReads).toBe(0)
  })
  it('refuses another department invoking the IPC directly',async()=>{
    scope.department='accounting'
    expect(await call('records',{ip:target.ip,port:target.port})).toMatchObject({ok:false})
    expect(scope.api.mock.calls.map(([request])=>request.path)).toEqual(['/app-control']);expect(scope.databaseReads).toBe(0)
  })
  it('honours IT disabling the module for an otherwise authorised HR caller',async()=>{
    scope.disabled=['time-attendance']
    expect(await call('settings')).toMatchObject({ok:false})
    expect(scope.api.mock.calls.map(([request])=>request.path)).toEqual(['/app-control'])
  })
  it('returns shared raw scans without inventing a terminal UID or verification codes',async()=>{
    expect(await call('records',{ip:target.ip,port:target.port})).toEqual({ok:true,value:page})
    expect(scope.api).toHaveBeenLastCalledWith({path:'/scanner-attendance/terminals/tcf/scans',query:{from:'',to:'',search:'',limit:100,offset:0}})
    expect(records[0]).toMatchObject({uid:'',status:null,punch:null})
    expect(scope.databaseReads).toBe(0);expect(scope.connect).not.toHaveBeenCalled()
  })
  it('requests a server sync using only the fixed terminal identity',async()=>{
    expect(await call('sync',DEFAULT_TERMINAL)).toMatchObject({ok:true,value:{phase:'ready',automatic:false,downloaded:5,added:2}})
    expect(scope.api).toHaveBeenLastCalledWith({method:'POST',path:'/scanner-attendance/terminals/tcf/sync',body:{}})
    expect(scope.connect).not.toHaveBeenCalled()
  })
  it('rejects desktop target overrides and communication keys instead of forwarding them',async()=>{
    expect(await call('sync',{...DEFAULT_TERMINAL,ip:'192.168.1.120'})).toMatchObject({ok:false})
    expect(await call('sync',{...DEFAULT_TERMINAL,commKey:123})).toMatchObject({ok:false})
    expect(scope.api.mock.calls.some(([request])=>request.method==='POST')).toBe(false)
    expect(scope.connect).not.toHaveBeenCalled()
  })
  it('does not fall back to local records when the central server is unavailable',async()=>{
    scope.api.mockImplementation(async(request:{path:string})=>{
      if(request.path==='/app-control')return {disabled:[],enabled:[],canManage:false,access:{'time-attendance':scope.department==='hr'?'manage':'none'}}
      throw new Error('Central server unavailable')
    })
    expect(await call('records',{ip:target.ip,port:target.port})).toMatchObject({ok:false,error:{message:'Central server unavailable'}})
    expect(scope.databaseReads).toBe(0);expect(scope.connect).not.toHaveBeenCalled()
  })
  it('discards an in-flight response after sign-out',async()=>{
    scope.api.mockImplementation(async(request:{path:string})=>{
      if(request.path==='/app-control')return {disabled:[],enabled:[],canManage:false,access:{'time-attendance':scope.department==='hr'?'manage':'none'}}
      if(request.path==='/scanner-attendance/settings')return {enabled:true,source:'central-scanner',terminals:[target,iapfTarget]}
      stopTimeAttendanceForSignOut();return page
    })
    expect(await call('records',{ip:target.ip,port:target.port})).toMatchObject({ok:false,error:{message:'Please sign in again.'}})
  })
  it('exports the filtered central CSV through the native save dialog',async()=>{
    scope.saveDialog.mockResolvedValue({canceled:false,filePath:'C:\\Temp\\central-attendance.csv'})
    expect(await call('export',{ip:target.ip,port:target.port,search:'00017'})).toMatchObject({ok:true,value:{canceled:false,records:1}})
    expect(scope.api).toHaveBeenLastCalledWith({path:'/scanner-attendance/terminals/tcf/export',query:{from:'',to:'',search:'00017',limit:100,offset:0}})
    expect(scope.write).toHaveBeenCalledExactlyOnceWith('C:\\Temp\\central-attendance.csv',csv,'utf8')
    expect(scope.databaseReads).toBe(0)
  })
  it('leaves files untouched when CSV export is cancelled',async()=>{
    expect(await call('export',{ip:target.ip,port:target.port})).toEqual({ok:true,value:{canceled:true}})
    expect(scope.write).not.toHaveBeenCalled()
  })
})
