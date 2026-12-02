// Collection moved from the central worker to the durable office collector.
import {beforeAll,afterAll,it,expect,vi} from 'vitest'
import {freshDatabase} from '../support/db.ts'
import {person,startServer,type TestServer} from '../support/server.ts'
let server:TestServer;const token='t-passive-it',io=vi.fn(async()=>{throw Error('Unexpected central device I/O')})
beforeAll(async()=>{await freshDatabase();server=await startServer({NETWORK_MONITOR_ENABLED:'true',NODE_ENV:'development'},{networkMonitorDependencies:{probe:io,routeReady:io,printer:io,discover:io,hpeFetch:io,connectionResolver:io,serverReaderTransport:io,officeTelemetryFetch:io}});server.directory.set([person({tcgUserId:'u-passive-it',department:'IT Department'})])})
afterAll(async()=>{await server?.close()})
it('returns database viewing mode and rejects obsolete VPN mode changes',async()=>{
 expect((await server.call('/network-monitor/connection',{token})).body.data).toMatchObject({environment:'production',mode:'production',status:'ready'})
 for(const mode of ['dev-office','dev-remote'])expect((await server.call('/network-monitor/connection',{token,method:'PUT',body:{mode}})).status).toBe(403)
 expect(io).not.toHaveBeenCalled()
})
