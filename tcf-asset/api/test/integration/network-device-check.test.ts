// Collection moved from the central worker to the durable office collector.
import {beforeAll,afterAll,it,expect,vi} from 'vitest'
import {freshDatabase} from '../support/db.ts'
import {person,startServer,type TestServer} from '../support/server.ts'
let server:TestServer;const token='t-passive-it',io=vi.fn(async()=>{throw Error('Unexpected central device I/O')})
beforeAll(async()=>{await freshDatabase();server=await startServer({NETWORK_MONITOR_ENABLED:'true',NETWORK_MONITOR_ENVIRONMENT:'development'},{networkMonitorDependencies:{probe:io,routeReady:io,printer:io,discover:io,hpeFetch:io,connectionResolver:io,serverReaderTransport:io,officeTelemetryFetch:io}});server.directory.set([person({tcgUserId:'u-passive-it',department:'IT Department'})])})
afterAll(async()=>{await server?.close()})
it('never probes any registered device type from an old Check now request',async()=>{
 for(const [i,kind]of ['PRINTER','FINGER_SCANNER','ROUTER','ACCESS_POINT','SWITCH','SERVER','OTHER'].entries()){
 const added=await server.call('/network-monitor/devices',{token,method:'POST',body:{name:kind,kind,ip:'192.168.1.'+(220+i),method:'PING',port:null,enabled:true,location:'',configuration:'',intervalSeconds:60}})
 const id=(added.body.data as {id:number}).id
 expect((await server.call('/network-monitor/devices/'+id+'/check',{token,method:'POST',body:{}})).status).toBe(403)
 }expect(io).not.toHaveBeenCalled()
})
