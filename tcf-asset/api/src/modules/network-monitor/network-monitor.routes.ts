import { programAllowed, requireProgram } from '../app-control/program-access.ts'
import { isIP } from 'node:net'
import { Router } from 'express'
import { z } from 'zod'
import { callerOf } from '../../auth/middleware.ts'
import { requestContext } from '../../common/context.ts'
import { ApiError } from '../../common/errors.ts'
import { sendData } from '../../common/http.ts'
import { parse } from '../../common/validate.ts'
import type { Database } from '../../db/pool.ts'
import type { NetworkMonitorService } from './network-monitor.service.ts'
import { officeCollectorRoutes } from './office-collector.routes.ts'
import { networkMonitorReadRoutes } from './network-monitor.read-routes.ts'
import { type ManagementTransport } from './network-management-proxy.ts'

// Literal RFC1918 IPv4 only: no DNS, shell fragments, URL or public targets.
const privateIp = z.string().trim().refine(value => isIP(value) === 4 && (
  value.startsWith('10.') || value.startsWith('192.168.') ||
  (value.startsWith('172.') && Number(value.split('.')[1]) >= 16 && Number(value.split('.')[1]) <= 31)
), 'Enter a private IPv4 address (10.x, 172.16-31.x or 192.168.x).')
const deviceInput = z.object({
  name: z.string().trim().min(1).max(120),
  kind: z.enum(['PRINTER','FINGER_SCANNER','ROUTER','ACCESS_POINT','SWITCH','SERVER','OTHER']),
  ip: privateIp, method: z.enum(['PING','TCP']), port: z.number().int().min(1).max(65535).nullable(),
  location: z.string().trim().max(200), configuration: z.string().trim().max(6000),
  enabled: z.boolean(), intervalSeconds: z.number().int().min(30).max(3600),
  rowVersion: z.number().int().positive().optional()
}).strict().refine(v => v.method === 'TCP' ? v.port !== null : v.port === null, 'TCP requires a port; Ping has no port.')
const idInput = z.coerce.number().int().positive().max(2147483647)
export function networkMonitorRoutes(db: Database,service:NetworkMonitorService,_managementTransport?:ManagementTransport): Router {
  const routes = Router()
  routes.use('/network-monitor', async (request, response, next) => {
    response.setHeader('Cache-Control', 'no-store')
    // No SYS_ADMIN, temporary employee or organization-profile bypass.
    if (callerOf(request).programAccess) requireProgram(callerOf(request), 'network-monitor')
    else if (callerOf(request).department?.portalDepartment !== 'it') throw ApiError.forbidden('Only IT can access Network Monitor.')
    const control = await db.one<{ enabled: boolean }>(`SELECT enabled FROM app_controls WHERE module_id='network-monitor'`)
    if (control?.enabled === false) throw ApiError.forbidden('Network Monitor is disabled by IT.')
    next()
  })
  routes.use(officeCollectorRoutes(db,service.connections.development))
  routes.post('/network-monitor/devices/:id/proxy',()=>{throw ApiError.forbidden('Open device management on the office computer. Viewers receive stored telemetry only.')})
  const connectionGuard=(request:import('express').Request)=>{
   const peer=request.socket.remoteAddress?.replace(/^::ffff:/,'')
   if(!service.connections.development||!['127.0.0.1','::1'].includes(peer??''))throw ApiError.forbidden('Development connection modes are available only on the local Development API.')
  }
  routes.get('/network-monitor/connection',async(request,response)=>{connectionGuard(request);sendData(response,await service.connection())})
  routes.put('/network-monitor/connection',async(request,response)=>{
   connectionGuard(request);const {mode}=parse(z.object({mode:z.enum(['dev-office','dev-remote'])}).strict(),request.body)
   const {caller,audit}=requestContext(db,request);sendData(response,await service.changeConnection(mode,{...audit,userId:caller.user.id}))
  })
  routes.use(networkMonitorReadRoutes(db,service))
  routes.post('/network-monitor/discovery',async(request,response)=>{
    parse(z.object({}).strict(),request.body)
    requireProgram(callerOf(request),'network-monitor',true)
    const {caller,audit}=requestContext(db,request)
    sendData(response,await service.requestDiscovery({...audit,userId:caller.user.id}))
  })
  routes.post('/network-monitor/collectors/enrollment',async(request,response)=>{
    parse(z.object({}).strict(),request.body)
    const {caller,audit}=requestContext(db,request)
    sendData(response,await service.collectors.issue({...audit,userId:caller.user.id}))
  })
  for(const path of ['/network-monitor/hpe/connect','/network-monitor/hpe/sync','/network-monitor/hpe/disconnect','/network-monitor/devices/:id/restart','/network-monitor/hpe-import','/network-monitor/devices/:id/restart-request','/network-monitor/devices/:id/restart-result'])
    routes.post(path,()=>{throw ApiError.forbidden('HPE acquisition runs in the office collector. Central viewers cannot contact devices.')})
  for (const method of ['post','put'] as const) {
    routes[method](method === 'post' ? '/network-monitor/devices' : '/network-monitor/devices/:id', async (request, response) => {
      const input = parse(deviceInput, request.body)
      const id = method === 'put' ? parse(idInput, 'id' in request.params ? request.params.id : undefined, 'path') : null
      if (id !== null && input.rowVersion === undefined) throw ApiError.validation('Reload the device before editing.')
      const { caller, audit } = requestContext(db, request)
      const result = await db.transaction({ ...audit, userId: caller.user.id }, async client => {
        const values = [input.name,input.kind,input.ip,input.method,input.port,input.location,input.configuration,input.enabled,input.intervalSeconds,caller.user.id]
        if (id === null) return (await client.query(`INSERT INTO network_devices(name,kind,ip,method,port,location,configuration,enabled,interval_seconds,created_by,updated_by)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$10) RETURNING id::int AS id`, values)).rows[0]
        const updated = await client.query(`UPDATE network_devices SET name=$1,kind=$2,ip=$3,method=$4,port=$5,location=$6,
          configuration=$7,enabled=$8,interval_seconds=$9,updated_by=$10,updated_at=now(),row_version=row_version+1,
          state=CASE WHEN (ip,method,port,enabled) IS DISTINCT FROM ($3::inet,$4::text,$5::int,$8::boolean) THEN 'UNKNOWN' ELSE state END,
          last_checked_at=CASE WHEN (ip,method,port,enabled) IS DISTINCT FROM ($3::inet,$4::text,$5::int,$8::boolean) THEN NULL ELSE last_checked_at END,
          failures=0,next_check_at=now(),lease_token=NULL,lease_until=NULL
          WHERE id=$11 AND row_version=$12 RETURNING id::int AS id`, [...values,id,input.rowVersion])
        if (!updated.rows[0]) throw new ApiError('CONFLICT', 'This device changed. Reload it before saving.')
        await client.query(`UPDATE network_incidents SET closed_at=now(),close_reason='Configuration changed'
          WHERE device_id=$1 AND closed_at IS NULL AND EXISTS(SELECT 1 FROM network_devices WHERE id=$1 AND (NOT enabled OR last_checked_at IS NULL))`, [id])
        return updated.rows[0]
      })
      sendData(response, result)
    })
  }
  routes.post('/network-monitor/devices/:id/check', async (request, response) => {
    const id = parse(idInput, request.params.id, 'path')
    parse(z.object({}).strict(),request.body)
    const { caller, audit } = requestContext(db, request)
    sendData(response,await service.checkDevice(id,{...audit,userId:caller.user.id}))
  })
  routes.post('/network-monitor/incidents/:id/acknowledge', async (request,response) => {
    const id=parse(idInput,request.params.id,'path')
    const { note }=parse(z.object({ note:z.string().trim().min(1).max(2000) }).strict(),request.body)
    const { caller,audit }=requestContext(db,request)
    const updated=await db.transaction({ ...audit,userId:caller.user.id },client=>client.query(
      `UPDATE network_incidents SET acknowledged_at=now(),acknowledged_by=$2,note=$3 WHERE id=$1 AND closed_at IS NULL RETURNING id`,[id,caller.user.id,note]))
    if (!updated.rows.length) throw new ApiError('CONFLICT','This incident has already closed. Refresh the list.')
    sendData(response,{ acknowledged:true })
  })
  // Older desktops may still poll. Never issue them an office lease, even if IT.
  routes.post('/network-monitor/agent/claim',async(_request,response)=>{sendData(response,[])})
  routes.post('/network-monitor/devices/:id/result',()=>{
    throw ApiError.forbidden('Office device results are accepted only from the central VPN monitoring worker.')
  })
  return routes
}
