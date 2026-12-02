import { Router } from 'express'
import { z } from 'zod'
import { sendData } from '../../common/http.ts'
import { parse } from '../../common/validate.ts'
import type { Database } from '../../db/pool.ts'
import type { NetworkMonitorService } from './network-monitor.service.ts'
import { withHpeStatus } from './hpe-status.ts'

const columns = `d.id::int AS id, d.name, d.kind, host(d.ip) AS ip, d.method, d.port,
 (SELECT site_id::text FROM network_hpe_bindings WHERE device_id=d.id) AS "hpeSiteId",
 (SELECT remote_id FROM network_hpe_bindings WHERE device_id=d.id) AS "hpeRemoteId",
 d.location, d.configuration, d.enabled, d.interval_seconds AS "intervalSeconds", d.row_version AS "rowVersion",
 CASE WHEN NOT d.enabled THEN 'PAUSED'
      WHEN d.last_agent IS DISTINCT FROM 'Office collector' OR d.state='UNKNOWN' THEN 'STALE'
      WHEN d.last_checked_at IS NULL OR d.last_checked_at < now() - make_interval(secs=>d.interval_seconds*3+30) THEN 'STALE'
      ELSE d.state END AS status,
 d.last_checked_at AS "lastCheckedAt", d.latency_ms AS "latencyMs", d.last_error AS "lastError", d.last_agent AS "lastAgent",
 i.id::int AS "incidentId", i.opened_at AS "incidentOpenedAt", i.acknowledged_at AS "acknowledgedAt", i.note AS "incidentNote"`

/** Saved database readings only. Never enqueue work, acquire credentials or contact devices. */
export function networkMonitorReadRoutes(db: Database, service: NetworkMonitorService, base='/network-monitor'): Router {
  const routes=Router()
  routes.get(base, async (request, response) => {
    const section=parse(z.enum(['devices','office','servers','summary']).optional(),request.query.section)
    const group = "CASE WHEN d.kind='SERVER' OR host(d.ip) IN ('192.168.1.10','192.168.1.128','192.168.1.129','192.168.1.253') THEN 'servers' WHEN d.kind IN ('ROUTER','SWITCH','ACCESS_POINT') THEN 'devices' ELSE 'office' END" 
    const rows=await db.query<{id:number;name:string;status:string;incidentId:number|null;kind:string;enabled:boolean;ip:string;hpeSiteId:string|null;hpeRemoteId:string|null}>(`SELECT ${columns} FROM network_devices d
      LEFT JOIN network_incidents i ON i.device_id=d.id AND i.closed_at IS NULL WHERE ($1::text IS NULL OR ${group}=$1) ORDER BY lower(d.name),d.id`,[section==='summary'?null:section??null])
    const hpe=rows.some(row=>['ROUTER','SWITCH','ACCESS_POINT'].includes(row.kind))?await service.hpeSnapshot():null
    const measured=hpe?rows.map(row=>withHpeStatus(row,hpe)):rows
    sendData(response,section==='summary'?measured.map(({id,kind,ip,enabled,status,incidentId,name})=>({id,kind,ip,enabled,status,incidentId,name:status==='DOWN'?name:''})):measured)
  })
  routes.get(base+'/live',async(request,response)=>{
    const section=parse(z.enum(['internet','devices','office','servers','monitor','hpe-status']).optional(),request.query.section)
    if(section==='hpe-status'){
      const info=await db.one(`SELECT (payload->>'connected')::boolean AS connected,payload->>'email' AS email,payload->>'error' AS error FROM network_office_sources WHERE source='hpe'`)
      return sendData(response,{hpe:info??{connected:false,email:null,error:null}})
    }
    sendData(response,await service.live(undefined,undefined,undefined,section,request.query.discovery==='true'))
  })
  routes.get(base+'/incidents', async (_request, response) => {
    sendData(response, await db.query(`SELECT i.id::int AS id, i.device_id::int AS "deviceId", d.name AS "deviceName",
      i.opened_at AS "openedAt", i.closed_at AS "closedAt", i.close_reason AS "closeReason",
      i.acknowledged_at AS "acknowledgedAt", u.display_name AS "acknowledgedBy", i.note
      FROM network_incidents i JOIN network_devices d ON d.id=i.device_id
      LEFT JOIN users u ON u.id=i.acknowledged_by ORDER BY i.opened_at DESC,i.id DESC LIMIT 100`))
  })
  return routes
}
