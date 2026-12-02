import test from 'node:test'
import assert from 'node:assert/strict'
import {synologyReader,volumesFromShares,dsmRequest} from '../src/synology-reader.mjs'
import {provisionLan} from '../src/lan-management.mjs'
const share={additional:{real_path:'/volume1/IT',volume_status:{totalspace:100,freespace:30}}}
const metadata={'SYNO.API.Auth':{path:'auth.cgi',maxVersion:6},'SYNO.FileStation.List':{path:'entry.cgi',maxVersion:2}}
test('.253 uses its advertised management port and tcfadmin without asserting VPN status',async()=>{
  let pins={};const calls=[]
  const read=synologyReader({loadPins:()=>pins,savePins:p=>{pins=p},portFor:async(ip,source)=>{assert.equal(ip,'192.168.1.253');assert.equal(source,'192.168.1.40');return 8443},request:async req=>{
    calls.push(req);assert.equal(req.port,8443)
    if(req.fields.method==='query')return {json:{success:true,data:metadata},fingerprint:'custom-pin'}
    assert.equal(req.pin,'custom-pin')
    if(req.fields.method==='login'){assert.equal(req.fields.account,'tcfadmin');return {json:{success:true,data:{sid:'session'}}}}
    return {json:{success:true,data:{shares:[share],total:1}}}
  }})
  const reading=await read({id:'vpn',ip:'192.168.1.253'},{username:'tcfadmin',password:'fixture'},'192.168.1.40')
  assert.equal(reading.volumes.length,1);assert.equal(reading.vpn,null);assert.equal(calls.length,3)
})
test('NAS uses both specified IPs over pinned HTTPS with approved account and deduplicated volume data',async()=>{
  const calls=[];let pins={}
  const read=synologyReader({loadPins:()=>pins,savePins:p=>{pins=p},request:async req=>{
    calls.push(req);assert.equal(req.source,'192.168.1.40')
    if(req.fields.api==='SYNO.API.Info')return {json:{success:true,data:metadata},fingerprint:'pin-'+req.ip}
    assert.equal(req.pin,'pin-'+req.ip)
    if(req.fields.method==='login'){assert.equal(req.fields.account,'administrator');assert.equal(req.fields.passwd,'fixture');return {json:{success:true,data:{sid:'test-session'}}}}
    assert.equal(req.fields.method,'list_share');assert.equal(req.fields._sid,'test-session');return {json:{success:true,data:{shares:[share,{...share}],total:2}}}
  }})
  const settings={username:'administrator',password:'fixture',addresses:['192.168.1.128','192.168.1.129']}
  const value=await read({id:'tcf-nas',ip:'192.168.1.128'},settings,'192.168.1.40')
  assert.equal(value.volumes.length,1);assert.equal(value.volumes[0].usedBytes,70);assert(value.hostname.includes('192.168.1.129'))
  assert.equal(calls.length,6);await read({id:'tcf-nas',ip:'192.168.1.128'},settings,'192.168.1.40');assert.equal(calls.length,8)
  assert(!JSON.stringify(value).includes('fixture'));assert(!JSON.stringify(value).includes('test-session'))
})
test('authentication failure stops without trying the other NAS IP',async()=>{
  let calls=0
  const read=synologyReader({loadPins:()=>({}),savePins(){},request:async req=>{calls++;return req.fields.method==='query'?{json:{success:true,data:metadata},fingerprint:'pin'}:{json:{success:false,error:{code:400}}}}})
  await assert.rejects(read({id:'tcf-nas',ip:'192.168.1.128'},{username:'administrator',password:'fixture',addresses:['192.168.1.128','192.168.1.129']},'192.168.1.40'),e=>e.auth&&!e.message.includes('fixture'))
  assert.equal(calls,2)
})
test('rejected account is not retried after worker restart until credentials change',async()=>{
  let rejected={},calls=0
  const deps={loadPins:()=>({}),savePins(){},loadRejected:()=>rejected,saveRejected:v=>{rejected=v},request:async req=>{calls++;return req.fields.method==='query'?{json:{success:true,data:metadata},fingerprint:'pin'}:{json:{success:false,error:{code:403}}}}}
  const server={id:'tcf-nas',ip:'192.168.1.128'},settings={username:'administrator',password:'fixture'}
  await assert.rejects(synologyReader(deps)(server,settings,'192.168.1.40'),/code 403/);assert.equal(calls,2)
  await assert.rejects(synologyReader(deps)(server,settings,'192.168.1.40'),/code 403/);assert.equal(calls,2)
})
test('malformed metadata, foreign paths and missing TLS pin cannot transmit credentials',()=>{
  assert.throws(()=>dsmRequest({ip:'8.8.8.8',source:'192.168.1.40',path:'/webapi/auth.cgi',fields:{passwd:'fixture'},pin:'x'}),/Unregistered/)
  assert.throws(()=>dsmRequest({ip:'192.168.1.128',source:'192.168.1.40',path:'/webapi/auth.cgi',fields:{passwd:'fixture'}}),/pinned/)
  assert.throws(()=>volumesFromShares({shares:[share],total:2}),/Incomplete/)
  assert.throws(()=>volumesFromShares({shares:[{additional:{real_path:'/volume1/IT',volume_status:{totalspace:100,freespace:101}}}],total:1}),/Invalid/)
})
test('central credentials bind to this enrollment and are persisted only in the protected store',async()=>{
  let persisted,revision
  const value={collectorId:'installation',revision:'a'.repeat(64),readers:[{id:'tcf-nas',username:'administrator',password:'fixture1'},{id:'vpn',username:'tcfadmin',password:'fixture2'}]}
  const central={identity:()=> 'installation',stored:async path=>{assert.equal(path,'/lan-configuration');return value}},secrets={get:()=>revision,setMany:v=>{persisted=v;revision=v.lanRevision}}
  assert.equal(await provisionLan({central,secrets}),'a'.repeat(64));assert.equal(persisted.lanReaders.vpn.username,'tcfadmin')
  value.collectorId='another';await assert.rejects(provisionLan({central,secrets}),/Invalid/)
})


test('approved NAS HTTP endpoints are independent, persistent, and preserve prior HTTPS rejection',async()=>{
 let rejected={'192.168.1.128':{identity:'old-rejection',message:'DSM authentication rejected (code 400).'}},calls=[]
 const deps={loadPins:()=>({}),savePins(){throw Error('HTTP cannot change TLS pins')},loadRejected:()=>rejected,saveRejected:v=>{rejected=v},request:async req=>{
  calls.push(req);assert(['192.168.1.128','192.168.1.129'].includes(req.ip));assert.equal(req.port,5000);assert.equal(req.protocol,'http:');assert.equal(req.source,'192.168.1.40')
  if(req.fields.method==='query')return {json:{success:true,data:metadata}}
  return {json:{success:false,error:{code:400}}}
 }}
 const settings={username:'administrator',password:'fixture',addresses:['192.168.1.128','192.168.1.129'],webUrl:'http://192.168.1.128:5000/'},server={id:'tcf-nas',ip:'192.168.1.128'}
 await assert.rejects(synologyReader(deps)(server,settings,'192.168.1.40'),/\.128=auth400; \.129=auth400/);assert.equal(calls.length,4)
 assert(rejected['192.168.1.128']);assert(rejected[settings.webUrl])
 await assert.rejects(synologyReader(deps)(server,settings,'192.168.1.40'),/\.128=auth400; \.129=auth400/);assert.equal(calls.length,4)
 await assert.rejects(synologyReader(deps)(server,{...settings,webUrl:'http://192.168.1.129:5000/'},'192.168.1.40'),/Unregistered/)
 for(const [ip,port] of [['192.168.1.253',5000],['192.168.1.128',80],['192.168.1.129',80]])assert.throws(()=>dsmRequest({ip,port,protocol:'http:',source:'192.168.1.40',path:'/webapi/auth.cgi',fields:{passwd:'fixture'}}),/Unregistered/)
})
test('HTTP .128 successful read reports exact endpoint and measured capacity only',async()=>{
 const read=synologyReader({loadPins:()=>({}),savePins(){},request:async req=>({json:{success:true,data:req.fields.method==='query'?metadata:req.fields.method==='login'?{sid:'fixture-session'}:{shares:[share],total:1}}})})
 const value=await read({id:'tcf-nas',ip:'192.168.1.128'},{username:'administrator',password:'fixture',webUrl:'http://192.168.1.128:5000/'},'192.168.1.40')
 assert.equal(value.hostname,'http://192.168.1.128:5000/');assert.equal(value.volumes[0].totalBytes,100);assert.equal(value.vpn,null)
 assert(!JSON.stringify(value).includes('fixture'))
})

for(const lastOctet of [128,129]){
  test('healthy NAS interface keeps reporting when .'+lastOctet+' has a stored auth498',async()=>{
    const addresses=['192.168.1.128','192.168.1.129']
    const failed='192.168.1.'+lastOctet
    const healthy=addresses.find(ip=>ip!==failed)
    const settings={username:'administrator',password:'fixture',addresses,webUrl:'http://192.168.1.128:5000/'}
    let rejected={},failedLogins=0,successfulReads=0
    const read=synologyReader({loadPins:()=>({}),loadRejected:()=>rejected,saveRejected:value=>{rejected=value},request:async({ip,fields})=>{
      if(fields.method==='query')return {json:{success:true,data:metadata}}
      if(fields.method==='login'){
        if(ip===failed){failedLogins++;return {json:{success:false,error:{code:498}}}}
        return {json:{success:true,data:{sid:'session'}}}
      }
      successfulReads++
      return {json:{success:true,data:{shares:[share],total:1}}}
    }})
    for(let i=0;i<2;i++){
      const result=await read({id:'tcf-nas',ip:addresses[0]},settings,'192.168.1.40')
      assert.equal(result.hostname,'http://'+healthy+':5000/')
      assert.deepEqual(result.volumes,[{name:'/volume1',totalBytes:100,freeBytes:30,usedBytes:70}])
      assert.ok(result.warning.includes('.'+lastOctet+'=auth498'))
    }
    assert.equal(failedLogins,1)
    assert.equal(successfulReads,2)
  })
}

test('conflicting volume identities still prevent a combined NAS reading',async()=>{
  const addresses=['192.168.1.128','192.168.1.129']
  const read=synologyReader({loadPins:()=>({}),request:async({ip,fields})=>{
    const volume={additional:{...share.additional,real_path:ip===addresses[0]?'/volume1/IT':'/volume2/IT'}}
    const data=fields.method==='query'?metadata:fields.method==='login'?{sid:'session'}:{shares:[volume],total:1}
    return {json:{success:true,data}}
  }})
  await assert.rejects(read({id:'tcf-nas',ip:addresses[0]},
    {addresses,username:'administrator',password:'fixture',webUrl:'http://192.168.1.128:5000/'},'192.168.1.40'),/different volume identities/)
})


test('both NAS addresses authenticate with the replacement and storage is not double counted',async()=>{
 const logins=[]
 const read=synologyReader({loadPins:()=>({}),savePins(){},request:async req=>{
  if(req.fields.method==='login'){logins.push(req.ip);assert.equal(req.fields.passwd,'replacement-fixture')}
  return {json:{success:true,data:req.fields.method==='query'?metadata:req.fields.method==='login'?{sid:'fixture'}:{shares:[share],total:1}}}
 }})
 const value=await read({id:'tcf-nas',ip:'192.168.1.128'},{username:'administrator',password:'replacement-fixture',addresses:['192.168.1.128','192.168.1.129'],webUrl:'http://192.168.1.128:5000/'},'192.168.1.40')
 assert.deepEqual(logins,['192.168.1.128','192.168.1.129']);assert.equal(value.volumes.length,1);assert.equal(value.volumes[0].totalBytes,100)
 assert.equal(value.hostname,'http://192.168.1.128:5000/ / http://192.168.1.129:5000/')
})
