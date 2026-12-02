import { createHash, timingSafeEqual } from 'node:crypto'
import { Router, json, type Request } from 'express'
import { ApiError } from '../../common/errors.ts'
import { sendData } from '../../common/http.ts'
import type { Database } from '../../db/pool.ts'
import type { WorkforceConfig } from '../../config.ts'
import { employees } from '../workspace/workspace.repository.ts'
import { collectorRoutes } from '../workforce/collector.routes.ts'
import { officeCollectorRoutes } from './office-collector.routes.ts'
import { loadReaderProvision, loadLanProvision, machineState } from './data-service-state.ts'
import { parse } from '../../common/validate.ts'

// Every installation enrolled through the existing authorized setup proves
// possession of its own protected key. Hostnames, IPs and deployment settings
// do not select the installation. Human grants do not gate ongoing collection.
export type MachineContext = (req: Request) => { audit: { traceId?: string; ip?: string }; caller: { user: { id: number } } }
export function dataServiceRoutes(db: Database, workforce: WorkforceConfig, production: boolean, keyFile?: string): Router {
  const routes = Router(), identities = new WeakMap<Request, {actorId:number;collectorId:string}>()
  routes.use(async (req, res, next) => {
    res.setHeader('Cache-Control', 'no-store')
    const peer = req.socket.remoteAddress?.replace(/^::ffff:/, '')
    if (production && !req.secure && !((peer === '127.0.0.1' || peer === '::1') && req.get('X-Forwarded-Proto') === 'https')) throw ApiError.forbidden('Data Service requires HTTPS.')
    const id = req.get('X-Data-Service-Id'), key = req.get('X-Data-Service-Key') ?? ''
    if (!id || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id) || !/^[A-Za-z0-9_-]{43}$/.test(key)) throw ApiError.unauthorized('Unrecognized Data Service identity.')
    const agent = await db.one<{ actor_id: number; credential_hash: string }>('SELECT actor_id,credential_hash FROM network_collector_control WHERE id=$1', [id])
    if (!agent || !/^[a-f0-9]{64}$/.test(agent.credential_hash) ||
      !timingSafeEqual(Buffer.from(agent.credential_hash, 'hex'), createHash('sha256').update(key).digest())) throw ApiError.unauthorized('Data Service key is not accepted.')
    identities.set(req, {actorId:Number(agent.actor_id),collectorId:id})
    next()
  })
  routes.use(json({ limit: '16mb' }))
  const context: MachineContext = req => {
    const identity = identities.get(req)
    if (!identity) throw ApiError.unauthorized('Data Service authentication is required.')
    return { audit: { traceId: req.traceId, ip: req.ip }, caller: { user: { id:identity.actorId } } }
  }
  routes.get('/configuration', async (req,res) => {
    if(!keyFile)throw ApiError.notFound('Machine configuration is not provisioned.')
    try { sendData(res,await loadReaderProvision(keyFile,identities.get(req)!.collectorId)) }
    catch { throw ApiError.notFound('Machine configuration is not provisioned.') }
  })
  routes.get('/lan-configuration',async(req,res)=>{
    if(!keyFile)throw ApiError.notFound('LAN configuration is not provisioned.')
    try{sendData(res,await loadLanProvision(keyFile,identities.get(req)!.collectorId))}
    catch{throw ApiError.notFound('LAN configuration is not provisioned.')}
  })
  routes.post('/state',async(req,res)=>{
    const state=parse(machineState,req.body), {caller,audit}=context(req)
    if(Math.abs(Date.now()-Date.parse(state.observedAt))>120000)throw ApiError.validation('Machine clock differs from the server.')
    await db.transaction({...audit,userId:caller.user.id},c=>c.query(`INSERT INTO network_office_collectors(id,actor_id,observed_at,pending,error,local_state,local_state_at)
      VALUES($1,$2,$3,$4,NULL,$5,now()) ON CONFLICT(id) DO UPDATE SET local_state=excluded.local_state,local_state_at=now()`,
      [identities.get(req)!.collectorId,caller.user.id,state.observedAt,state.network.pending,JSON.stringify(state)]))
    sendData(res,{accepted:true})
  })
  routes.get('/employees', async (_req, res) => {
    const rows = await employees(db)
    sendData(res, { rows, total: rows.length, receivedAt: new Date().toISOString() })
  })
  routes.get('/history', async (req, res) => {
    const cursor = String(req.query.cursor ?? '0')
    if (!/^\d{1,18}$/.test(cursor)) throw ApiError.validation('Invalid attendance cursor.')
    // The ingestion advisory lock makes the high-water mark safe against an
    // earlier sequence ID committing after a later one. All reads are bounded.
    const result = await db.transaction({ userId: null, traceId: req.traceId }, async c => {
      await c.query('SELECT pg_advisory_xact_lock(9060042)')
      const rows = (await c.query(`SELECT id::text AS id,terminal_id AS terminal,device_user_id AS "deviceUserId",
        to_char(scanned_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "recordTime",verification AS status,punch
        FROM terminal_scans WHERE id>$1::bigint AND terminal_id IN ('tcf','iapf') ORDER BY terminal_scans.id LIMIT 1000`, [cursor])).rows
      return { rows, cursor: rows.at(-1)?.id ?? cursor, complete: rows.length < 1000 }
    })
    sendData(res, result)
  })
  routes.get('/scanner-attendance/settings', (_req, res) => sendData(res, { terminals: [{ id: 'tcf', ip: '192.168.1.163', port: 4370 }] }))
  routes.use(collectorRoutes(db, workforce, async () => ({ matched: [], queued: false }), context))
  routes.use(officeCollectorRoutes(db, false, context))
  routes.use((_req, _res) => { throw ApiError.notFound('Unsupported Data Service operation.') })
  return routes
}
