import type { Config } from '../../config.ts'
import { createDatabase,type Database } from '../../db/pool.ts'
import { storedPresence } from './workforce.service.ts'
import { localPresenceEvents, type PresenceSubscription } from './local-presence-events.ts'
import { attendanceRecords,saveAttendanceChoice,type AttendanceChoice } from './attendance-records.ts'
import type { RequestContext } from '../../common/context.ts'

/** Read the shared Local collector ledger, or explicitly select the old isolated ledger. */
export function localAttendanceUrl(config: Pick<Config,'env'|'host'|'databaseUrl'>, name?: string): string | undefined {
 if(!name)return undefined
 const url=new URL(config.databaseUrl)
 const shared=name==='shared'&&url.pathname==='/tcf_asset'
 if(config.env!=='development'||config.host!=='127.0.0.1'||(!shared&&name!=='tcf_attendance_local')||url.hostname!=='127.0.0.1'||url.port!=='5440')
  throw new Error('Local attendance requires Development, loopback API and PostgreSQL 127.0.0.1:5440 (shared tcf_asset or isolated tcf_attendance_local).')
 if(!shared)url.pathname='/tcf_attendance_local'
 url.searchParams.set('options','-c default_transaction_read_only=on')
 return url.href
}

export type LocalPresenceReader=(force:boolean)=>ReturnType<typeof storedPresence>
export type LocalAttendanceReader=(context:RequestContext,input:Parameters<typeof attendanceRecords>[2])=>ReturnType<typeof attendanceRecords>
export type LocalAttendanceWriter=(context:RequestContext,kind:'overnight'|'review',input:AttendanceChoice)=>ReturnType<typeof saveAttendanceChoice>

export function createLocalPresence(config:Config,name?:string,policyDb?:Database): {read:LocalPresenceReader;attendance:LocalAttendanceReader;save:LocalAttendanceWriter;subscribe:PresenceSubscription;close:()=>Promise<void>} | undefined {
 const databaseUrl=localAttendanceUrl(config,name)
 if(!databaseUrl)return undefined
 const db=createDatabase({databaseUrl})
 const events=localPresenceEvents(databaseUrl)
 const policies=policyDb??createDatabase(config)
 const policyEvents=name==='shared'?undefined:localPresenceEvents(config.databaseUrl)
 // This source consumes only the collector's ledger and heartbeat. Even a
 // forced Home refresh must never open a scanner, VPN, SSH or TCG connection.
 const workforce={...config.workforce,enabled:false,
  readScanner:async()=>{throw new Error('Home Local presence reads stored scans only.')},
  connectionReady:async()=>{throw new Error('Home Local presence does not open office connections.')}
 }
 return {read:()=>storedPresence(db,workforce,policies),attendance:(context,input)=>attendanceRecords(context,workforce,input,db),save:(context,kind,input)=>saveAttendanceChoice(context,workforce,kind,input,db),
  subscribe:listener=>{const scan=events.subscribe(listener),policy=policyEvents?.subscribe(listener);return ()=>{scan();policy?.()}},
  async close(){await events.close();await policyEvents?.close();await db.close();if(!policyDb)await policies.close()}}
}
