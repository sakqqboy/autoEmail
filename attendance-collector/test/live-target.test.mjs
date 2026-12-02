import test from 'node:test';import assert from 'node:assert/strict';
import {collectorTarget,bindQueue,LOCAL_API} from '../src/target.mjs';
import {officeSource,directSource} from '../src/office-lan.mjs';
import {networkCollection,probe} from '../src/network-native.mjs';
import {Central} from '../src/central.mjs';
import {providerFetch} from '../src/provider-fetch.mjs';
const links={'Wi-Fi':[{family:'IPv4',internal:false,address:'192.168.1.213',netmask:'255.255.255.0'}],'TCF VPN':[{family:'IPv4',internal:false,address:'192.168.2.2',netmask:'255.255.255.255'}]};
const wifi={DestinationPrefix:'192.168.1.0/24',InterfaceAlias:'Wi-Fi',InterfaceIndex:7,NextHop:'0.0.0.0',RouteMetric:256,InterfaceMetric:45,PhysicalAdapter:true};
const vpn={...wifi,InterfaceAlias:'TCF VPN',InterfaceIndex:40,RouteMetric:1,InterfaceMetric:35,PhysicalAdapter:false};
test('live Local uses the same configured API and refuses Production or credential URLs',()=>{
 assert.equal(collectorTarget({shared:{apiUrl:LOCAL_API}}).base,LOCAL_API);
 assert.equal(collectorTarget().profile,'TCF Attendance Collector Live Local');
 for(const apiUrl of ['https://kpconnext.com/api/v1','http://192.168.1.10/api/v1','http://user:pass@127.0.0.1:9060/api/v1',LOCAL_API+'?token=secret'])assert.throws(()=>collectorTarget({shared:{apiUrl}}));
});
test('queue cannot be silently repointed to another API',()=>{
 const values=new Map(),q={get:k=>values.get(k),set:(k,v)=>values.set(k,v)};
 bindQueue(q,LOCAL_API);bindQueue(q,LOCAL_API);assert.throws(()=>bindQueue(q,'http://127.0.0.1:1234/api/v1'),/different API/);
});
test('legacy SSH service checks stop before opening any socket',async()=>{
 for(const port of [22,2200])assert.deepEqual(await probe({method:'TCP',port,ip:'192.168.1.10'},'invalid-source'),{state:'UNKNOWN',latencyMs:null,error:'SSH_PORT_DISABLED'});
});
test('only explicitly permitted already-connected TCF VPN may carry office traffic',()=>{
 assert.equal(directSource('192.168.1.50',links,[wifi,vpn]),null);
 assert.equal(officeSource('192.168.1.50',links,[wifi,vpn],{allowConnectedVpn:true}),'192.168.2.2');
 assert.equal(officeSource('192.168.1.50',{'Wi-Fi':links['Wi-Fi']},[wifi,vpn],{allowConnectedVpn:true}),null);
 assert.equal(officeSource('192.168.1.50',links,[wifi],{allowConnectedVpn:true}),null);
 assert.equal(officeSource('192.168.10.10',links,[{...vpn,DestinationPrefix:'192.168.10.0/24'}],{allowConnectedVpn:true}),null);
 assert.equal(officeSource('192.168.1.50',links,[{...vpn,InterfaceAlias:'Other VPN'}],{allowConnectedVpn:true}),null);
});
test('effective interface metric, longer routes and ambiguous paths fail safely',()=>{
 assert.equal(directSource('192.168.1.50',links,[{...wifi,RouteMetric:1,InterfaceMetric:900},{...vpn,RouteMetric:10}]),null);
 assert.equal(directSource('192.168.1.50',links,[wifi,{...vpn,DestinationPrefix:'192.168.1.50/32',RouteMetric:999}]),null);
 assert.equal(directSource('192.168.1.50',links,[wifi,{...vpn,RouteMetric:256,InterfaceMetric:45}]),null);
});
test('existing VPN readings use its source, persist real observations, and never invent missing IAPF readings',async()=>{
 const contacted=[];const collect=networkCollection({hpe:{snapshot:async()=>({devices:[],error:null,lastSyncAt:null})},readRoutes:async()=>[wifi,vpn],interfaces:()=>links,routeOptions:()=>({allowConnectedVpn:true}),readProbe:async(d,source)=>{contacted.push([d.ip,source]);return {state:'UP',latencyMs:8,error:null};}});
 const result=await collect({devices:[{id:1,rowVersion:1,enabled:true,kind:'SERVER',ip:'192.168.1.10',method:'PING'},{id:2,rowVersion:1,enabled:true,kind:'FINGER_SCANNER',ip:'192.168.10.10',method:'TCP',port:5005}]});
 assert.deepEqual(contacted,[['192.168.1.10','192.168.2.2']]);assert.equal(result.snapshot.devices[0].latencyMs,8);assert.equal(result.coverage.skipped,1);
});
test('shared authentication renews once for simultaneous scanner and network jobs',async()=>{
 let logins=0;const c=new Central({base:LOCAL_API,loadSecret:k=>k==='login'?{username:'fixture',password:'fixture'}:null,saveSecret:()=>{}});
 c.login=async()=>{logins++;await new Promise(r=>setTimeout(r,10));c.token='fixture';};
 await Promise.all([c.authenticated(),c.authenticated()]);assert.equal(logins,1);
});
test('OAuth manual redirects stay unfollowed while ordinary HTTPS uses the Windows network stack',async()=>{
 const calls=[];const request=providerFetch(async(url,init)=>{calls.push(['chromium',init.redirect]);return 'read';},async(url,init)=>{calls.push(['node',init.redirect]);return 'redirect';});
 assert.equal(await request('https://example.invalid',{redirect:'error'}),'read');
 assert.equal(await request('https://example.invalid',{redirect:'manual'}),'redirect');
 assert.deepEqual(calls,[['chromium','error'],['node','manual']]);
});

test('Production office producer has one fixed HTTPS destination, independent of viewer DEV settings',()=>{
 const build={environment:'production',apiUrl:'https://kpconnext.com/api/v1'};
 const target=collectorTarget({build,shared:{apiUrl:LOCAL_API}});
 assert.equal(target.base,'https://kpconnext.com/api/v1');assert.equal(target.profile,'TCF Attendance Collector');
 for(const configured of [LOCAL_API,'https://other.example/api/v1'])assert.throws(()=>collectorTarget({build,configured}));
 assert.throws(()=>collectorTarget({build:{...build,gateway:{host:'192.168.1.1'}}}));
 const values=new Map([['apiUrl',LOCAL_API],['pending',3]]),q={get:k=>values.get(k),set:(k,v)=>values.set(k,v)};
 assert.throws(()=>bindQueue(q,target.base));assert.equal(values.get('pending'),3);assert.equal(values.get('apiUrl'),LOCAL_API);
});
