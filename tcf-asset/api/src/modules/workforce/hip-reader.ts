import { spawn } from 'node:child_process'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { WorkforceScannerConfig } from '../../config.ts'
import type { ScanRecord } from './scanner-reader.ts'

const script = fileURLToPath(new URL('../../native/hip/read-attendance.ps1', import.meta.url))
export interface HipRequest { ip:string; port:number; machineNumber:number; commKey:number; credentialFile:string }
export type HipRunner = (request:HipRequest)=>Promise<string>

/** Windows vendor SDK, isolated from the API process. No credentials in arguments or logs. */
export const runHipSdk:HipRunner = request => new Promise((resolve,reject) => {
  if(process.platform!=='win32'){reject(new Error('HIP requires the configured Windows SDK reader.'));return}
  const executable=join(process.env.SystemRoot??'C:\\Windows','SysWOW64','WindowsPowerShell','v1.0','powershell.exe')
  const child=spawn(executable,['-NoProfile','-NonInteractive','-File',script],{windowsHide:true,stdio:['pipe','pipe','pipe']})
  const chunks:Buffer[]=[];let size=0,settled=false
  const finish=(error?:Error)=>{if(settled)return;settled=true;clearTimeout(timer);if(error){child.kill();reject(error)}else resolve(Buffer.concat(chunks).toString('utf8'))}
  const timer=setTimeout(()=>finish(new Error('HIP scanner read timed out.')),65_000)
  child.on('error',()=>finish(new Error('HIP SDK reader could not start.')))
  child.stdout.on('data',(chunk:Buffer)=>{size+=chunk.length;if(size>64*1024*1024)finish(new Error('HIP scanner response exceeded its limit.'));else chunks.push(chunk)})
  child.stderr.resume() // Never forward native exceptions or credential material to logs/clients.
  child.stdin.on('error',()=>finish(new Error('HIP SDK input could not be delivered.')))
  child.on('close',code=>finish(code===0?undefined:new Error('HIP SDK reader did not complete.')))
  child.stdin.end(JSON.stringify(request)+'\n')
})

export function parseHipRecords(text:string):ScanRecord[]{
  let data:any
  try{data=JSON.parse(text.replace(/^\uFEFF/,''))}catch{throw new Error('HIP returned an invalid response.')}
  if(data?.ok!==true||data.complete!==true||data.loadResult!==1||data.endResult!==-7||!Array.isArray(data.records)||data.records.length>250_000||data.recordsRead!==data.records.length)
    throw new Error('HIP did not return a complete attendance read.')
  return data.records.map((row:any)=>{
    // HIP Premium's FK623F63.GetLog uses the first space-delimited field.
    // The SDK's ANSI BSTR includes fixed-width padding and trailing protocol bytes.
    // Decode the field without the vendor application's lossy integer conversion.
    const userId=typeof row?.deviceUserId==='string'?row.deviceUserId.split(/[ \0]/,1)[0]??'':''
    const blankField=typeof row?.deviceUserId==='string'&&(row.deviceUserId===''||/^ {16}/.test(row.deviceUserId))
    if(typeof row?.deviceUserId!=='string'||row.deviceUserId.length>128||
      (!userId&&!blankField)||/[\x00-\x1f\x7f-\x9f]/.test(userId)||
      typeof row.recordTime!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\+07:00$/.test(row.recordTime)||!Number.isFinite(Date.parse(row.recordTime))||
      !Number.isInteger(row.status)||!Number.isInteger(row.punch))throw new Error('HIP returned an invalid attendance record.')
    return {deviceUserId:userId,recordTime:row.recordTime,status:row.status,punch:row.punch}
  })
}

export async function readHipScanner(scanner:WorkforceScannerConfig,ip:string,port:number,run:HipRunner=runHipSdk):Promise<ScanRecord[]>{
  if(scanner.id!=='iapf'||scanner.privateIp!=='192.168.10.10'||scanner.port!==5005||
    !['192.168.10.10','127.0.0.1'].includes(ip)||!Number.isInteger(port)||port<1||port>65535||
    (ip==='192.168.10.10'&&port!==5005))throw new Error('Use the configured private IAPF HIP endpoint.')
  return parseHipRecords(await run({ip,port,machineNumber:scanner.hip?.machineNumber??1,commKey:scanner.commKey,credentialFile:scanner.hip?.credentialFile??''}))
}
