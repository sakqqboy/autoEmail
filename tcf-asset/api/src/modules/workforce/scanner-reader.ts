import { ZKTecoClient } from '@graphland/zkteco'
import type { WorkforceScannerConfig } from '../../config.ts'
import { readHipScanner } from './hip-reader.ts'

export interface ScanRecord { deviceUserId: string | number; recordTime: string; status?: number; punch?: number }
export type ScannerTransport=(ip:string,port:number,read:(ip:string,port:number)=>Promise<ScanRecord[]>)=>Promise<ScanRecord[]>
const reads = new Map<string, { at: number; records?: ScanRecord[]; pending?: Promise<ScanRecord[]>; failure?: { at: number; error: unknown } }>()

/** ZK encodes clock fields, which the SDK turns into a host-local Date. */
export function scannerTime(value: Date | string): string {
  if (typeof value === 'string') {
    if (!Number.isFinite(new Date(value).getTime())) throw new Error('Invalid scanner time')
    return /(?:Z|[+-]\d{2}:?\d{2})$/.test(value) ? value : value + '+07:00'
  }
  if (!Number.isFinite(value.getTime())) throw new Error('Invalid scanner time')
  const n = (v: number): string => String(v).padStart(2, '0')
  return `${value.getFullYear()}-${n(value.getMonth() + 1)}-${n(value.getDate())}T${n(value.getHours())}:${n(value.getMinutes())}:${n(value.getSeconds())}+07:00`
}

/** One read per endpoint per minute, shared by Home, profiles and reports.
 * The installed SDK patch enforces socket timeouts and complete large transfers. */
export async function readScanner(scanner: WorkforceScannerConfig, force = false,transport?:ScannerTransport): Promise<ScanRecord[]> {
  const key = JSON.stringify(scanner)
  const cached = reads.get(key)
  if (cached?.pending) return cached.pending
  if (!force && cached?.records && Date.now() - cached.at < 60_000) return cached.records
  if (!force && cached?.failure && Date.now() - cached.failure.at < 60_000) throw cached.failure.error
  const entry: NonNullable<ReturnType<typeof reads.get>> = { at: 0 }
  reads.set(key, entry)
  entry.pending = (async () => {
    if(scanner.id==='iapf'){
      const read=(ip:string,port:number)=>readHipScanner(scanner,ip,port)
      return transport?transport(scanner.privateIp,scanner.port,read):read(scanner.privateIp,scanner.port)
    }
    let last: unknown = new Error('Scanner endpoint is unavailable.')
    for (const ip of [...new Set([scanner.privateIp, scanner.publicIp])].filter(Boolean)) {
     const attempt=async(targetIp:string,targetPort:number)=>{
      const device = new ZKTecoClient({ ip:targetIp, port:targetPort, timeout: 5000, udpPort: 0, commKey: scanner.commKey })
      try {
        await device.connect()
        const rows = await device.getAttendances()
        return rows.map(row => ({ deviceUserId: row.deviceUserId, recordTime: scannerTime(row.recordTime), status: row.status, punch: row.punch }))
      }finally { await device.disconnect().catch(() => undefined) }
     }
     try{return await(transport?transport(ip,scanner.port,attempt):attempt(ip,scanner.port))}catch(error){
        last = error
        if (/comm.?key|unauth|password/i.test(error instanceof Error ? error.message : '')) break
     }
    }
    throw last
  })()
  try {
    entry.records = await entry.pending
    entry.at = Date.now()
    return entry.records
  } catch (error) {
    entry.failure = { at: Date.now(), error }
    throw error
  } finally { delete entry.pending }
}
