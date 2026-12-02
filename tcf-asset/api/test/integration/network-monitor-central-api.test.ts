// Collection moved from the central worker to the durable office collector.
import {beforeAll,afterAll,it,expect,vi} from 'vitest'
import {freshDatabase} from '../support/db.ts'
import {person,startServer,type TestServer} from '../support/server.ts'
let server:TestServer;const token='t-passive-it',io=vi.fn(async()=>{throw Error('Unexpected central device I/O')})
beforeAll(async()=>{await freshDatabase();server=await startServer({NETWORK_MONITOR_ENABLED:'true',NETWORK_MONITOR_ENVIRONMENT:'development'},{networkMonitorDependencies:{probe:io,routeReady:io,printer:io,discover:io,hpeFetch:io,connectionResolver:io,serverReaderTransport:io,officeTelemetryFetch:io}});server.directory.set([person({tcgUserId:'u-passive-it',department:'IT Department'})])})
afterAll(async()=>{await server?.close()})
it('remains passive even with legacy monitoring flags enabled and waits for the first office LAN measurement',async()=>{
 server.networkMonitor.start();await server.networkMonitor.runCycle();server.networkMonitor.stop()
 const r=await server.call('/network-monitor/live',{token});expect(r.status).toBe(200)
 expect(r.body.data).toMatchObject({monitor:{source:'office-collector',status:'unavailable'},internetSource:{expectedIp:null,status:'waiting'}})
 expect((await server.call('/network-monitor',{token})).status).toBe(200);expect(io).not.toHaveBeenCalled()
})
