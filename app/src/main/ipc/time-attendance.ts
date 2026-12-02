import { requireOfficeFile } from '../network-monitor/office-target'
import { requireProgramAccess } from '../auth/program-access'
import { BrowserWindow, dialog, ipcMain } from 'electron'
import { writeFile } from 'node:fs/promises'
import type { IpcResult } from '../../shared/types'
import type { TerminalSettings,TimeAttendancePage,TimeAttendanceState } from '../../shared/timeAttendance'
import { attendanceQuery, attendanceToday, terminalRequest } from '../../shared/timeAttendance'
import { requireSignedIn } from '../auth/session'
import { requestFromRenderer, usesProductionData } from '../api/tcf-asset'
import { localDeviceRoute } from '../network-monitor/local-office-device'

interface CentralTerminal extends TerminalSettings {id:string;supported:boolean;enabled:boolean;message:string|null}
interface CentralSettings {enabled:boolean;source:'central-scanner';terminals:CentralTerminal[]}
interface CentralState {
  terminalId:string;supported:boolean;busy:boolean;lastSyncAt:string|null;lastAttemptAt:string|null
  phase:'idle'|'reading'|'ready'|'error';automatic:boolean;status:'IDLE'|'READY'|'ERROR';downloaded:number;added:number
  message:string|null;device:null;errorCode:'network'|null
}
let generation=0
/** Signing out invalidates in-flight desktop responses; the shared server read is independent. */
export function stopTimeAttendanceForSignOut():void {generation++}

async function authorize(owner:string):Promise<void> {
  const session=requireSignedIn()
  if(session.user.id!==owner)throw new Error('Please sign in again.')
  await requireProgramAccess('time-attendance')
  if(requireSignedIn().user.id!==owner)throw new Error('Please sign in again.')
}
async function terminals():Promise<CentralTerminal[]> {
  const config=await requestFromRenderer<CentralSettings>({path:'/scanner-attendance/settings'})
  return config.terminals.filter(value=>value.supported)
}
async function terminal(input?:{ip:string;port:number}|string,choices?:CentralTerminal[]):Promise<CentralTerminal> {
  const selected=(choices??await terminals()).find(value=>typeof input==='string'?value.id===input:input?value.ip===input.ip&&value.port===input.port:value.id==='tcf')
  if(!selected)throw new Error('Use a fingerprint terminal configured on the central server.')
  return selected
}
const path=(value:CentralTerminal):string=>`/scanner-attendance/terminals/${encodeURIComponent(value.id)}`
const settings=(value:CentralTerminal):TerminalSettings=>({label:value.label,ip:value.ip,port:value.port,timeoutMs:value.timeoutMs,intervalSeconds:value.intervalSeconds,...(value.driver?{driver:value.driver}:{})})
function state(value:CentralState,target:CentralTerminal):TimeAttendanceState {
  return {phase:value.busy?'reading':value.phase,automatic:value.automatic,message:value.message??`${target.label} records are read by the API server through the configured office connection.`,progress:null,
    lastSyncAt:value.lastSyncAt,downloaded:value.downloaded,added:value.added,device:null,settings:settings(target),errorCode:value.errorCode}
}
function sameEndpoint(input:{ip:string;port:number},target:CentralTerminal):void {
  if(input.ip!==target.ip||input.port!==target.port)throw new Error('Use a terminal configured on the central server. Desktop connection settings are not used.')
}
export function registerTimeAttendanceHandlers():void {
  const handle=<T>(channel:string,action:(event:Electron.IpcMainInvokeEvent,input:unknown,current:()=>void)=>Promise<T>):void=>{
    ipcMain.handle(channel,async(event,input):Promise<IpcResult<T>>=>{
      try {
        const owner=requireSignedIn().user.id,revision=generation
        const current=():void=>{if(generation!==revision||requireSignedIn().user.id!==owner)throw new Error('Please sign in again.')}
        await authorize(owner);current()
        const value=await action(event,input,current);current()
        return {ok:true,value}
      }catch(error){
        const message=error instanceof Error?error.message:'Central Time Attendance could not complete this action.'
        return {ok:false,error:{message:/comm.?key|password/i.test(message)?'Check the terminal credentials on the central server.':message.slice(0,250)}}
      }
    })
  }
  handle('time-attendance:settings',async(_event,input,current)=>{
    if(input!==undefined&&(typeof input!=='string'||!['tcf','iapf'].includes(input)))throw new Error('Invalid terminal selection.')
    const choices=await terminals(),target=await terminal(input as string|undefined,choices);current()
    const result=await requestFromRenderer<CentralState>({path:`${path(target)}/state`})
    return {settings:settings(target),state:state(result,target),terminals:choices,readOnly:usesProductionData()}
  })
  handle('time-attendance:records',async(_event,input,current)=>{
    const query=attendanceQuery(input),target=await terminal(query);current();sameEndpoint(query,target)
    const {ip:_,port:__,...filters}=query
    return requestFromRenderer<TimeAttendancePage>({path:`${path(target)}/scans`,query:filters})
  })
  for(const channel of ['time-attendance:test','time-attendance:sync','time-attendance:start'])handle(channel,async(_event,input,current)=>{
    if(usesProductionData())throw new Error('This viewer reads attendance records saved on Production.')
    await requireProgramAccess('time-attendance', true)
    const request=terminalRequest(input),target=await terminal(request);current();sameEndpoint(request,target)
    if(request.commKey!==undefined)throw new Error('Terminal credentials are managed on the central server.')
    const route=await localDeviceRoute(target.ip);current()
    const sync = {method:'POST' as const,path:`${path(target)}/sync`,body:{}}
    const result=route ? await requestFromRenderer<CentralState>(sync,undefined,route) : await requestFromRenderer<CentralState>(sync)
    return state(result,target)
  })
  handle('time-attendance:stop',async()=>{throw new Error('Terminal reads are managed by the central server and cannot be stopped from this desktop.')})
  handle('time-attendance:export',async(event,input,current)=>{
    const query=attendanceQuery(input),target=await terminal(query);current();sameEndpoint(query,target)
    const {ip:_,port:__,...filters}=query
    const exported=await requestFromRenderer<{csv:string;records:number}>({path:`${path(target)}/export`,query:filters});current()
    if(!exported.records)throw new Error('No central scan records match these filters.')
    const window=BrowserWindow.fromWebContents(event.sender)
    const options={title:'Export central time attendance',defaultPath:`time-attendance-${attendanceToday()}.csv`,filters:[{name:'CSV for Excel',extensions:['csv']}]}
    const result=window?await dialog.showSaveDialog(window,options):await dialog.showSaveDialog(options)
    if(result.canceled||!result.filePath)return {canceled:true as const}
    current()
    await requireOfficeFile(result.filePath)
    await writeFile(result.filePath,exported.csv,'utf8')
    return {canceled:false as const,path:result.filePath,records:exported.records}
  })
}
