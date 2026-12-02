import test from 'node:test'
import assert from 'node:assert/strict'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {credentialBridge,localAccountStatus,inspectWeb,webDiagnostics,dsmRedirectPorts} from '../src/lan-management.mjs'
import {readServer} from '../src/server-collection.mjs'

test('native credential reader compiles and missing fixture credentials fail without network access',{skip:process.platform!=='win32'},async()=>{
  const script=`$ErrorActionPreference='Stop';$ProgressPreference='SilentlyContinue';Add-Type -TypeDefinition '${credentialBridge.replaceAll("'","''")}';[TcfLanCredential]::Has(@('TCF-UNIT-TEST-NO-CREDENTIAL'),'administrator');try{[TcfLanCredential]::Capacity('C:\\',@('TCF-UNIT-TEST-NO-CREDENTIAL'),'administrator');exit 2}catch{if($_.Exception.GetBaseException().Message -notmatch 'not saved'){exit 3}};exit 0`
  const {stdout}=await promisify(execFile)('powershell.exe',['-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(script,'utf16le').toString('base64')],{windowsHide:true,timeout:15000})
  assert.equal(stdout.trim(),'False')
})
test('only the approved local accounts are queried and no credential value is returned',async()=>{
  const value=await localAccountStatus(async(binary,args)=>{
    assert.equal(binary,'powershell.exe');const script=Buffer.from(args.at(-1),'base64').toString('utf16le')
    assert(script.includes("'administrator'"));assert(script.includes("'tcfadmin'"));assert(!script.includes("'md-10'"))
    return {stdout:'{"nas":false,"vpn":true}'}
  })
  assert.deepEqual(value,{nas:false,vpn:true})
})
test('NAS reads both registered IPs under saved administrator and never embeds a password',async()=>{
  await readServer({id:'tcf-nas',ip:'192.168.1.128'},{addresses:['192.168.1.128','192.168.1.129'],password:'DO-NOT-USE'},'192.168.1.40',async(_binary,args)=>{
    const script=Buffer.from(args.at(-1),'base64').toString('utf16le')
    assert(script.includes('192.168.1.128/IT'));assert(script.includes('192.168.1.129/IT'))
    assert(!script.includes('DO-NOT-USE'));assert(script.includes('ImpersonateLoggedOnUser'));assert(script.includes('RevertToSelf'))
    return {stdout:'{}'}
  })
})
test('web checks retain physical source, follow same-device redirects only, and exclude page bodies/cookies',async()=>{
  const calls=[]
  const value=await inspectWeb('192.168.1.40',async(url,source)=>{
    calls.push({url,source});return calls.length===1?{status:302,location:'https://192.168.1.253:5001/'}:{status:200,body:'<title>DSM Login</title><body>private content</body>'}
  })
  assert.equal(value.title,'DSM Login');assert.equal(value.status,200)
  assert(!JSON.stringify(value).includes('private content'));assert(calls.every(c=>c.source==='192.168.1.40'))
  for(const location of ['http://192.168.1.10/','http://example.com/','http://192.168.1.253:22/','http://user:password@192.168.1.253/']){
    let count=0;await assert.rejects(inspectWeb('192.168.1.40',async()=>{count++;return {status:302,location}}),/outside/);assert.equal(count,1)
  }
})
test('literal browser redirects follow observed private ports and retain certificate trust separately from HTTP success',async()=>{
  let calls=0
  const page=await inspectWeb('192.168.1.40',async url=>{
    calls++
    if(calls===1)return {status:200,body:'<script>window.location="https://192.168.1.128:5001/";</script>'}
    assert.equal(url,'https://192.168.1.128:5001/')
    return {status:200,body:'<title>DiskStation</title>',tls:{trusted:false,fingerprint:'fixture'}}
  },'https://192.168.1.128/')
  assert.equal(calls,2);assert.equal(page.tls.trusted,false);assert.equal(page.status,200)
  let count=0;await assert.rejects(inspectWeb('192.168.1.40',async()=>{count++;return {status:200,body:'<script>location="http://evil.example/"</script>'}}),/outside/);assert.equal(count,1)
})
test('Synology dynamic redirects discover advertised custom ports without evaluating scripts',()=>{
  assert.deepEqual(dsmRedirectPorts('var port=location.protocol==="https:"?8443:8080;location.replace(location.hostname+":"+port);'),{http:8080,https:8443})
  assert.deepEqual(dsmRedirectPorts('var port="8080";if(location.protocol==="https:"){port="8443";}location.hostname+":"+port;'),{http:8080,https:8443})
  assert.deepEqual(dsmRedirectPorts('var httpPort=8080;var httpsPort=8443;var port=choice;location.hostname+":"+port'),{http:8080,https:8443})
  assert.deepEqual(dsmRedirectPorts('var protocol="https:";var port=15001;location.hostname+":"+port;'),{http:null,https:15001})
  assert.deepEqual(dsmRedirectPorts('var port=15001;location.hostname+":"+port;'),{http:15001,https:null})
  assert.equal(dsmRedirectPorts('location.hostname;port="22";'),null)
})
test('web errors and local missing credentials are independent; no reads outside physical LAN',async()=>{
  const interfaces=()=>({Ethernet:[{family:'IPv4',address:'192.168.1.40',netmask:'255.255.255.0',internal:false}]})
  const table=[{DestinationPrefix:'192.168.1.0/24',InterfaceAlias:'Ethernet',InterfaceIndex:1,NextHop:'0.0.0.0',RouteMetric:1,PhysicalAdapter:true}]
  let reads=0
  const inspect=webDiagnostics({routeOptions:()=>({mode:'direct'}),interfaces,readRoutes:async()=>table,accounts:async()=>({nas:false,vpn:false}),read:async()=>{reads++;throw Object.assign(Error('secret text'),{code:'DEPTH_ZERO_SELF_SIGNED_CERT'})}})
  const first=await inspect();assert.equal(first.length,3);assert.equal(reads,3);assert.equal(first[0].accounts.nas,false);assert.equal(first[0].error,'DEPTH_ZERO_SELF_SIGNED_CERT');assert(!JSON.stringify(first).includes('secret text'))
  await inspect();assert.equal(reads,3)
  const blocked=webDiagnostics({routeOptions:()=>({mode:'direct'}),interfaces:()=>({}),readRoutes:async()=>[],accounts:async()=>({nas:false,vpn:false}),read:async()=>{throw Error('Should never read')}})
  assert((await blocked()).every(r=>r.status===null))
})
