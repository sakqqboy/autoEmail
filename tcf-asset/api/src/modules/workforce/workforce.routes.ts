import { Router } from 'express'
import {z} from 'zod'
import {parse} from '../../common/validate.ts'
import type { WorkforceConfig } from '../../config.ts'
import { requestContext } from '../../common/context.ts'
import { sendData } from '../../common/http.ts'
import type { Database } from '../../db/pool.ts'
import * as service from './workforce.service.ts'
import { memberStatuses } from './member-status.service.ts'
import { readTcgDailyLeaves } from './daily-leaves.ts'
import { ApiError } from '../../common/errors.ts'
import { attendanceRecords } from './attendance-records.ts'
import type { ScannerIdentityResolver } from '../workspace/scanner-identities.ts'
import { inboundCollectors } from './collector-store.ts'
import type { LocalPresenceReader,LocalAttendanceReader,LocalAttendanceWriter } from './local-presence.ts'
import type { PresenceSubscription } from './local-presence-events.ts'

export function workforceRoutes(db: Database, config: WorkforceConfig, resolveIdentities?: ScannerIdentityResolver, localPresence?: LocalPresenceReader, subscribe?:PresenceSubscription,localAttendance?:LocalAttendanceReader,localWriter?:LocalAttendanceWriter): Router {
  const routes = Router()
  routes.use((request, _response, next) => {
    if(request.method==='GET'&&((localPresence&&['/workforce/presence','/workforce/member-status'].includes(request.path))||(localAttendance&&request.path==='/workforce/attendance')))return next()
    if (resolveIdentities && request.method === 'GET' && /^\/workforce\/(attendance|presence|member-status)$/.test(request.path)) {
      const context = requestContext(db, request)
      const token = request.bearerToken!
      // Share the native read already needed by the response. Enrichment runs
      // independently; TCG availability never gates scanner attendance.
      void service.scannerGroups(db, config, false, true).then(async ({ groups }) => {
        for (const group of groups) await resolveIdentities(context, token, {
          terminalId: group.scanner.id,
          deviceUserIds: [...new Set(group.records.map(row => String(row.deviceUserId).trim()))].slice(0, 500)
        })
      }).catch(() => undefined)
    }
    next()
  })
  routes.get('/workforce/attendance', async (request, response) => {
    const context=requestContext(db,request)
    sendData(response,localAttendance?await localAttendance(context,request.query):await attendanceRecords(context, config, request.query))
  })
  const target={employeeId:z.string().min(1).max(200),revision:z.number().int().min(0)}
  for(const kind of ['overnight','review'] as const)routes.put('/workforce/attendance/'+kind,async(request,response)=>{
    if(!localWriter)throw ApiError.forbidden('Attendance choices are enabled only in Local development.')
    const input=kind==='overnight'?parse(z.object({...target,workDate:z.string(),enabled:z.boolean()}).strict(),request.body)
      :parse(z.object({...target,scannedAt:z.string().datetime({offset:true}),decision:z.enum(['clock_in','previous_day_out','auto'])}).strict(),request.body)
    sendData(response,await localWriter(requestContext(db,request),kind,input))
  })
  routes.get('/workforce/settings', async (_request, response) => {
    sendData(response, { enabled: config.enabled||(await inboundCollectors(db)).length>0, sources: service.sourceNames(config) })
  })
  routes.get('/workforce/presence', async (request, response) => {
    requestContext(db, request)
    const result = localPresence
      ? await localPresence(request.query.force === 'true')
      : await service.presence(db, config, request.query.force === 'true', true)
    sendData(response,request.query.summary==='true'?{status:result.status}:result)
  })
  routes.get('/workforce/presence/events',(request,response)=>{
    requestContext(db,request)
    if(!localPresence||!subscribe)throw ApiError.validation('Local attendance events are not enabled.')
    response.set({'Content-Type':'text/event-stream','Cache-Control':'no-cache, no-store','Connection':'keep-alive','X-Accel-Buffering':'no'})
    response.flushHeaders()
    const changed=()=>{if(!response.destroyed&&!response.writableEnded&&!response.write('event: changed\ndata: {}\n\n'))response.end()}
    const unsubscribe=subscribe(changed)
    changed()
    const heartbeat=setInterval(()=>{if(!response.destroyed)response.write(': heartbeat\n\n')},15000)
    // Reconnect with current authentication and recover missed updates.
    const expiry=setTimeout(()=>response.end(),60000)
    response.once('close',()=>{clearInterval(heartbeat);clearTimeout(expiry);unsubscribe()})
  })
  routes.get('/workforce/member-status', async (request, response) => {
    requestContext(db, request)
    sendData(response, await memberStatuses(db, config,localPresence))
  })
  routes.get('/workforce/leaves', async (request, response) => {
    requestContext(db, request)
    if (!config.enabled) throw new ApiError('DIRECTORY_UNAVAILABLE', 'Workforce attendance is not enabled.')
    const date = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Bangkok', year: 'numeric', month: '2-digit', day: '2-digit'
    }).format(new Date())
    try {
      sendData(response, await readTcgDailyLeaves(config.tcgBaseUrl, date))
    } catch (cause) {
      throw new ApiError('DIRECTORY_UNAVAILABLE', "Today's leave details could not be loaded from TCG Workspace.", { cause })
    }
  })
  return routes
}

