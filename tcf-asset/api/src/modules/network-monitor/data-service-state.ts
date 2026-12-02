import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { createHash } from 'node:crypto'
import { z } from 'zod'
import { createSecretVault } from '../../common/secret-vault.ts'

export const lanProvision=z.object({readers:z.array(z.object({id:z.enum(['tcf-nas','vpn']),username:z.enum(['administrator','tcfadmin']),password:z.string().min(1).max(1024).refine(v=>!v.includes('\0'))}).strict()).length(2)}).strict().refine(v=>new Set(v.readers.map(r=>r.id)).size===2&&v.readers.every(r=>r.username===(r.id==='tcf-nas'?'administrator':'tcfadmin')))
export async function loadLanProvision(keyFile:string,collectorId:string){
  const sealed=await readFile(join(dirname(keyFile),'data-service-lan.sealed'),'utf8')
  const template=lanProvision.parse(JSON.parse(await createSecretVault(keyFile).open(sealed)))
  const config={...template,collectorId}
  return {...config,revision:createHash('sha256').update(JSON.stringify(config)).digest('hex')}
}

export const readerProvision = z.object({collectorId:z.uuid(),readers:z.array(z.object({
  id:z.enum(['tcf-server','tcf-nas','vpn']),ip:z.enum(['192.168.1.10','192.168.1.128','192.168.1.253']),
  username:z.string().regex(/^[a-zA-Z0-9_.\\@-]{1,100}$/),port:z.number().int().min(1).max(65535),
  privateKey:z.string().min(100).max(16000),knownHosts:z.string().min(20).max(16000)
}).strict()).length(3)}).strict().refine(v=>new Set(v.readers.map(r=>r.id)).size===3 && v.readers.every(r=>
  r.ip===({'tcf-server':'192.168.1.10','tcf-nas':'192.168.1.128',vpn:'192.168.1.253'}[r.id])))
export async function loadReaderProvision(keyFile:string,collectorId:string) {
  const sealed=await readFile(join(dirname(keyFile),'data-service-readers.sealed'),'utf8')
  const template=readerProvision.parse(JSON.parse(await createSecretVault(keyFile).open(sealed)))
  // Rebind the approved service configuration to the authenticated installation,
  // including a replacement installation. No host/IP or deploy pin is needed.
  const config={...template,collectorId}
  return {...config,revision:createHash('sha256').update(JSON.stringify(config)).digest('hex')}
}
const count=z.number().int().nonnegative().safe(), time=z.iso.datetime({offset:true}).nullable(), error=z.string().max(300).nullable()
export const machineState=z.object({version:z.string().regex(/^\d+\.\d+\.\d+$/),hostname:z.string().trim().min(1).max(120),
  addresses:z.array(z.ipv4()).max(20),observedAt:z.iso.datetime({offset:true}),
  employees:z.object({total:count.nullable(),receivedAt:time,error}).strict(),
  history:z.object({cursor:z.string().regex(/^\d{1,18}$/),error}).strict(),
  archive:z.object({tcf:count,iapf:count}).strict(),
  scanner:z.object({lastReadAt:time,latestScanAt:time,error}).strict(),
  attendance:z.object({pending:count,lastSentAt:time,error}).strict(),
  network:z.object({pending:count,lastReadAt:time,lastSentAt:time,error}).strict(),
  configuration:z.object({revision:z.string().regex(/^[a-f0-9]{64}$/).nullable(),error}).strict()
}).strict()
