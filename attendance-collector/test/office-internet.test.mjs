import test from 'node:test';
import assert from 'node:assert/strict';
import {internetSampler} from '../src/office-internet.mjs';
const links={'Wi-Fi':[{family:'IPv4',address:'192.168.1.17',netmask:'255.255.255.0'}]};
const gateway={ip:'192.168.1.1',mac:'02-00-00-00-00-10'};
const office={DestinationPrefix:'192.168.1.0/24',NextHop:'0.0.0.0',InterfaceAlias:'Wi-Fi',InterfaceIndex:1,PhysicalAdapter:true,RouteMetric:20,Gateways:[gateway]};
const wan={...office,DestinationPrefix:'0.0.0.0/0',NextHop:gateway.ip};
const home=[wan,{...office,Gateways:[{...gateway,mac:'02-01-01-01-01-01'}]}];
function fixture(tables,request) {
 let count=0;
 return internetSampler({trustedNetworks:()=>[{subnet:'192.168.1.0/24',gatewayIp:gateway.ip,gatewayMac:gateway.mac}],
  links:()=>links,table:async()=>tables[Math.min(count++,tables.length-1)],hostname:()=>'Office PC',
  resolve:async()=>'203.0.113.1',request,now:()=>1700000000000});
}
test('binds measurements to the office address and limits download frequency',async()=>{
 let downloads=0;
 const sample=fixture([[office,wan]],async(_host,_path,_ip,source,bytes)=>{
  assert.equal(source,'192.168.1.17');if(bytes>4096)downloads++;
  return {bytes,elapsed:100};
 });
 const first=await sample();assert.equal(first.ip,'192.168.1.17');
 assert.deepEqual(first.samples[0],{at:'2023-11-14T22:13:20.000Z',reachable:true,latencyMs:100,downloadMbps:80});
 assert.equal((await sample()).samples[0].downloadMbps,null);assert.equal(downloads,1);
});
test('hotspot, VPN and a provider routed over another interface yield gaps without probes',async()=>{
 let requests=0;
 for(const routes of [home,[{...office,InterfaceAlias:'TCF VPN'},wan],[office,{...wan,InterfaceAlias:'Other LAN'}],
  [office,wan,{...wan,DestinationPrefix:'203.0.113.1/32',InterfaceAlias:'Tunnel'}]]){
  assert.equal(await fixture([routes],async()=>{requests++;})(),null);
 }
 assert.equal(requests,0);
});
test('records a verified office outage and discards results when the network changes during a probe',async()=>{
 const fail=async()=>{throw Error('offline');};
 assert.equal((await fixture([[office,wan]],fail)()).samples[0].reachable,false);
 assert.equal(await fixture([[office,wan],home],fail)(),null);
});
