import test from 'node:test';
import assert from 'node:assert/strict';
import {officeRoute,officeSource,currentOfficeNetworks,createRouteReader} from '../src/office-lan.mjs';
import {networkCollection} from '../src/network-native.mjs';
import {Runner} from '../src/runner.mjs';
import {Queue} from '../src/queue.mjs';

const links={'Wi-Fi':[{family:'IPv4',internal:false,address:'192.168.1.20',netmask:'255.255.255.0'}],'TCF VPN':[{family:'IPv4',internal:false,address:'192.168.2.2',netmask:'255.255.255.255'}]};
const wifi={DestinationPrefix:'192.168.1.0/24',NextHop:'0.0.0.0',InterfaceAlias:'Wi-Fi',InterfaceIndex:7,PhysicalAdapter:true,RouteMetric:256,InterfaceMetric:10,Gateways:[{ip:'192.168.1.1',mac:'02-11-22-33-44-55'}]};
const vpn={...wifi,InterfaceAlias:'TCF VPN',InterfaceIndex:40,PhysicalAdapter:false,RouteMetric:1,Gateways:[]};
const trustedNetworks=[{subnet:'192.168.1.0/24',gatewayIp:'192.168.1.1',gatewayMac:'021122334455'}];
const auto={mode:'auto',trustedNetworks};

test('concurrent Windows reads share one pending operation, never cache old routes, and sanitize failures',async()=>{
 let calls=0,resolve,reject;
 const read=createRouteReader(()=>{calls++;return new Promise((yes,no)=>{resolve=yes;reject=no;});});
 const first=read(),second=read();assert.equal(first,second);await Promise.resolve();assert.equal(calls,1);
 resolve([wifi]);assert.deepEqual(await first,[wifi]);
 const failed=read();await Promise.resolve();assert.equal(calls,2);
 reject(new Error('Command failed: powershell.exe sensitive implementation detail'));
 await assert.rejects(failed,e=>e.networkRead===true&&!e.route&&!e.message.includes('powershell'));
 const fresh=read();await Promise.resolve();assert.equal(calls,3);resolve([vpn]);assert.deepEqual(await fresh,[vpn]);
});

test('automatic route switches office LAN to connected VPN and back without changing the preference',()=>{
 assert.deepEqual(officeRoute('192.168.1.163',links,[wifi],auto),{source:'192.168.1.20',transport:'direct',interfaceAlias:'Wi-Fi'});
 assert.equal(officeRoute('192.168.1.163',links,[wifi,vpn],auto).transport,'connected-vpn');
 assert.equal(officeRoute('192.168.1.163',links,[wifi],auto).transport,'direct');
 const ethernet={...wifi,InterfaceAlias:'Ethernet',InterfaceIndex:9};
 assert.equal(officeSource('192.168.1.50',{Ethernet:links['Wi-Fi']},[ethernet],auto),'192.168.1.20');
});

test('VPN loss on a home subnet with the same addresses never falls back to unremembered Wi-Fi',()=>{
 const home={...wifi,Gateways:[{ip:'192.168.1.1',mac:'02-AA-BB-CC-DD-EE'}]};
 assert.equal(officeSource('192.168.1.163',links,[home,vpn],auto),'192.168.2.2');
 assert.equal(officeSource('192.168.1.163',links,[home],auto),null);
 assert.equal(officeSource('192.168.1.163',links,[wifi],{mode:'auto'}),null);
 for(const Gateways of [[],[{ip:'192.168.1.1',mac:'00-00-00-00-00-00'}],[{ip:'192.168.1.1',mac:'FF-FF-FF-FF-FF-FF'}],[{ip:'192.168.1.2',mac:'02-11-22-33-44-55'}]])assert.equal(officeSource('192.168.1.163',links,[{...wifi,Gateways}],auto),null);
});

test('automatic selection follows the effective Windows route and refuses missing, ambiguous or foreign VPN interfaces',()=>{
 assert.equal(officeSource('192.168.1.50',{'Wi-Fi':links['Wi-Fi']},[wifi,vpn],auto),null);
 assert.equal(officeSource('192.168.1.50',links,[wifi,{...vpn,InterfaceAlias:'Other VPN'}],auto),null);
 assert.equal(officeSource('192.168.1.50',links,[wifi,{...vpn,RouteMetric:256}],auto),null);
 assert.equal(officeSource('192.168.1.50',links,[wifi,{...vpn,DestinationPrefix:'192.168.1.50/32',NextHop:'192.168.2.1'}],auto),null);
 assert.equal(officeSource('192.168.1.50',links,[{...wifi,InterfaceMetric:900},{...vpn,RouteMetric:300}],auto),'192.168.2.2');
 assert.equal(officeSource('8.8.8.8',links,[wifi,vpn],auto),null);
});

test('IAPF requires its own remembered physical LAN and never goes through TCF VPN',()=>{
 assert.equal(officeSource('192.168.10.10',links,[{...vpn,DestinationPrefix:'192.168.10.0/24'}],auto),null);
 const iapf={...wifi,DestinationPrefix:'192.168.10.0/24',Gateways:[{ip:'192.168.10.1',mac:'02-11-22-33-44-66'}]};
 const iapfLinks={'Wi-Fi':[{...links['Wi-Fi'][0],address:'192.168.10.20'}]};
 assert.equal(officeSource('192.168.10.10',iapfLinks,[iapf],auto),null);
 const identities=currentOfficeNetworks(iapfLinks,[iapf]);
 assert.equal(identities.length,1);
 assert.equal(officeSource('192.168.10.10',iapfLinks,[iapf],{mode:'auto',trustedNetworks:identities}),'192.168.10.20');
});

test('only the exact IAPF TCP check may use the remembered headquarters gateway in remote DEV',async()=>{
 const defaultRoute={...wifi,DestinationPrefix:'0.0.0.0/0',NextHop:'192.168.1.1'};
 const scanner={id:1,rowVersion:1,enabled:true,kind:'FINGER_SCANNER',ip:'192.168.10.10',method:'TCP',port:5005};
 const contacted=[];
 let table=[wifi,defaultRoute],options=auto;
 const collect=networkCollection({
  hpe:{snapshot:async()=>({devices:[],error:null})},readRoutes:async()=>table,interfaces:()=>links,
  routeOptions:()=>options,allowHeadquartersIapf:true,
  readProbe:async(device,source)=>{contacted.push([device.ip,device.port,source]);return {state:'UP'};}
 });
 const result=await collect({devices:[scanner,
  {...scanner,id:2,port:5006},{...scanner,id:3,method:'PING'},{...scanner,id:4,ip:'192.168.10.11'}]});
 assert.deepEqual(contacted,[['192.168.10.10',5005,'192.168.1.20']]);
 assert.equal(result.snapshot.devices.length,1);
 assert.equal(result.error,null);
 await collect({devices:[{...scanner,ip:'83.118.61.200'}]});
 options={mode:'auto',trustedNetworks:[]};
 await collect({devices:[scanner]});
 options=auto;
 for(const override of [
  {...defaultRoute,DestinationPrefix:'192.168.10.10/32',NextHop:'192.168.1.9'},
  {...vpn,DestinationPrefix:'192.168.10.10/32',NextHop:'192.168.1.1'}
 ]){
  table=[wifi,defaultRoute,override];
  assert.match((await collect({devices:[scanner]})).error,/No permitted route/);
 }
 assert.equal(contacted.length,1);
});

test('remembering an office uses only the direct physical gateway and cannot learn from a tunnel',()=>{
 assert.deepEqual(currentOfficeNetworks(links,[wifi]),trustedNetworks);
 assert.deepEqual(currentOfficeNetworks(links,[{...wifi,Gateways:wifi.Gateways[0]}]),trustedNetworks);
 assert.deepEqual(currentOfficeNetworks(links,[wifi,vpn]),[]);
 assert.deepEqual(currentOfficeNetworks(links,[{...wifi,Gateways:[]}]),[]);
 assert.equal(officeSource('192.168.1.50',links,[wifi],{mode:'connected-vpn'}),null);
 assert.equal(officeSource('192.168.1.50',links,[wifi,vpn],{mode:'direct'}),null);
});

test('network collection never probes same-subnet home devices when Automatic loses the VPN',async()=>{
 let table=[wifi,vpn];const contacted=[];
 const collect=networkCollection({hpe:{snapshot:async()=>({devices:[],error:null})},readRoutes:async()=>table,interfaces:()=>links,routeOptions:()=>auto,readProbe:async(d,source)=>{contacted.push(source);return {state:'UP'};}});
 const config={devices:[{id:1,rowVersion:1,enabled:true,kind:'SERVER',ip:'192.168.1.10',method:'PING'}]};
 await collect(config);assert.deepEqual(contacted,['192.168.2.2']);
 table=[{...wifi,Gateways:[]}];const skipped=await collect(config);
 assert.equal(contacted.length,1);assert.equal(skipped.coverage.skipped,1);assert.deepEqual(skipped.snapshot.devices,[]);
 table=[wifi];await collect(config);assert.deepEqual(contacted,['192.168.2.2','192.168.1.20']);
});

test('scanner drops the old connection when the route vanishes and uses the new source after it returns',async()=>{
 const queue=new Queue(':memory:');queue.set('provisioned',true);queue.set('fromDate','2026-01-01');
 let source='192.168.2.2',closed=0;const sources=[];
 const runner=new Runner({queue,central:{},secret:()=>0,address:async()=>{if(!source)throw Object.assign(new Error('No office route'),{route:true});return source;},reader:async o=>{sources.push(o.localAddress);return [];},live:()=>({open:async()=>{},close:()=>{closed++;},lastProbe:Date.now()})});
 await runner.start({immediate:false});await runner.read();assert.equal(runner.status().reader,'Listening');
 source=null;runner.readDelay=300000;await runner.read();assert.equal(runner.connection,null);assert(closed>0);assert(runner.nextRead-Date.now()<=15000);
 source='192.168.1.20';await runner.read();assert.equal(runner.status().reader,'Listening');assert.deepEqual(sources,['192.168.2.2','192.168.1.20']);
 await runner.stop();queue.close();
});
