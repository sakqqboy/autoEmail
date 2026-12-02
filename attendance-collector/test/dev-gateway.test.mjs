import assert from 'node:assert/strict';
import test from 'node:test';
import http from 'node:http';
import {once} from 'node:events';
import {bindQueue, collectorTarget, LOCAL_API} from '../src/target.mjs';
import {gatewayFetch, gatewayUrl} from '../src/dev-gateway-client.mjs';
import {gatewayAllowsPeer, gatewayHandler} from '../scripts/dev-gateway.mjs';

test('the DEV computer uses loopback and an office computer uses only the packaged gateway', () => {
  const build={environment:'local',gateway:{machine:'Dev-Host',host:'192.168.1.17'}};
  const other={configured:'https://kpconnext.com/api/v1',shared:{apiUrl:LOCAL_API}};
  assert.equal(collectorTarget({build,machine:'DEV-HOST',...other}).base,LOCAL_API);
  const office=collectorTarget({build,machine:'OFFICE-PC',...other});
  assert.equal(office.remoteDev,true);
  assert.equal(office.base,'https://192.168.1.17:9443/api/v1');
  for(const bad of ['0.0.0.0','192.168.1.255','192.168.10.10','example.org'])assert.throws(()=>gatewayUrl(bad));
  const send=gatewayFetch(build.gateway,async ()=>'normal trust');
  assert.throws(()=>send('https://kpconnext.com/api/v1/health'));
  return send('https://tcgworkspace.com/api/auth/login').then(value=>assert.equal(value,'normal trust'));
});

test('DEV transport switches between pinned routes with the same queue identity and never replays an in-flight POST', async () => {
  const gateway={machine:'DEV',host:'192.168.1.17',certificate:'lan-cert',vpn:{host:'192.168.2.1',certificate:'vpn-cert'}};
  const base=gatewayUrl(gateway.host), vpnBase=gatewayUrl(gateway.vpn.host,'vpn');
  const queue=new Map([['apiUrl',base]]);
  const target=collectorTarget({build:{environment:'local',gateway},machine:'Office'});
  assert.doesNotThrow(()=>bindQueue(queue,target.base));
  let lanUp=false, dropNextUpload=false;
  const seen=[];
  const send=gatewayFetch(gateway,fetch,async (url, certificate, init)=>{
    seen.push({url,certificate,authorization:init.headers?.Authorization});
    if (url===base+'/health'&&!lanUp) throw Error('LAN unavailable');
    if (url.endsWith('/health')) return Response.json({data:{status:'ok',database:'up'}});
    if (dropNextUpload) { dropNextUpload=false; throw Error('Connection lost after POST'); }
    return Response.json({success:true,data:{received:1}});
  });
  const path='/scanner-attendance/collector/batches';
  const post={method:'POST',headers:{Authorization:'Bearer fixture'},body:'{}'};
  assert.equal((await send(base+path,post)).status,200);
  assert.deepEqual(seen,[
    {url:base+'/health',certificate:'lan-cert',authorization:undefined},
    {url:vpnBase+'/health',certificate:'vpn-cert',authorization:undefined},
    {url:vpnBase+path,certificate:'vpn-cert',authorization:'Bearer fixture'}
  ]);
  assert.deepEqual(send.gatewayRoute(),{mode:'vpn',url:vpnBase});
  lanUp=true;
  dropNextUpload=true;
  await assert.rejects(send(base+path,post),/after POST/);
  assert.equal(seen.length,4);
  assert.equal(send.gatewayRoute(),null);
  assert.equal((await send(base+path,post)).status,200);
  assert.deepEqual(send.gatewayRoute(),{mode:'lan',url:base});
  assert.deepEqual(seen.slice(-2).map(({url,certificate})=>[url,certificate]),
    [[base+'/health','lan-cert'],[base+path,'lan-cert']]);
  assert.throws(()=>send(vpnBase+'/health'),/Unexpected DEV API destination/);
  assert.equal(queue.get('apiUrl'),base);
});

test('VPN Gateway only permits office Data Service and a local health check', () => {
  const own='192.168.2.1';
  assert.equal(gatewayAllowsPeer('vpn','192.168.1.20','/api/v1/scanner-attendance/collector/batches',own),true);
  assert.equal(gatewayAllowsPeer('vpn','192.168.1.21','/api/v1/health',own),false);
  assert.equal(gatewayAllowsPeer('vpn',own,'/api/v1/health',own),true);
  assert.equal(gatewayAllowsPeer('vpn',own,'/api/v1/network-monitor/office-collector',own),false);
});

test('DEV relay forwards collector uploads and receipts with API authentication, rejects unrelated requests', async t => {
  async function serve(handler) {
    const server=http.createServer(handler);
    server.listen(0,'127.0.0.1');await once(server,'listening');
    t.after(()=>new Promise(done=>{server.close(done);server.closeAllConnections();}));
    return server.address().port;
  }
  const seen=[];
  const port=await serve(async(req,res)=>{
    const chunks=[];for await(const chunk of req)chunks.push(chunk);
    seen.push({path:req.url,headers:req.headers,body:Buffer.concat(chunks).toString()});
    res.writeHead(req.headers.authorization==='Bearer test-token'?200:401,{'Content-Type':'application/json'});
    res.end(JSON.stringify({success:true,data:{received:1}}));
  });
  const relay='http://127.0.0.1:'+await serve(gatewayHandler(port))+'/api/v1';
  const payload=JSON.stringify({protocol:1,snapshots:[{devices:[]}]});
  for(const prefix of ['/network-monitor/office-collector','/scanner-attendance/collector']){
    assert.equal((await fetch(relay+prefix)).status,401);
    for(const path of ['/batches','/heartbeat']){
      const r=await fetch(relay+prefix+path,{method:'POST',headers:{Authorization:'Bearer test-token',
        'Content-Type':'application/json','X-Collector-Version':'1.5.0','X-TCF-Office-Route':'untrusted'},body:payload});
      assert.equal(r.status,200);assert.equal((await r.json()).data.received,1);
      assert.equal(seen.at(-1).body,payload);assert.equal(seen.at(-1).headers['x-tcf-office-route'],undefined);
    }
  }
  for(const path of ['/network-monitor/live','/profile-vpn/provisioning','/network-monitor/office-collector?other','/unrelated']){
    assert.equal((await fetch(relay+path)).status,404);
  }
  const spoofed = await fetch(relay+'/network-monitor/server-telemetry/tcf-server', {
    method:'POST', headers:{'Content-Type':'application/json','X-TCF-Exporter-Peer':'192.168.1.10'}, body:payload
  });
  assert.equal(spoofed.status,404);
  assert.equal(seen.length,6);
});
