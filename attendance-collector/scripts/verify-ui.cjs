// Offline renderer verification. This process never imports the live collector.
const {app,BrowserWindow}=require('electron');
const fs=require('node:fs');const path=require('node:path');const assert=require('node:assert/strict');
const root=path.resolve(__dirname,'..'),version=JSON.parse(fs.readFileSync(path.join(root,'package.json'),'utf8')).version,out=path.resolve(root,'../output/office-collector-'+version);
app.setPath('userData',path.join(app.getPath('temp'),'tcf-collector-layout-verification'));
const installed=process.argv.includes('--installed');const uiRoot=installed?path.join(process.env.LOCALAPPDATA,'Programs','TCF Connect Data Service','resources','app.asar'):root;const label=installed?'installed':'source';
const at=new Date().toISOString();
const devices=[['ROUTER','Office gateway','192.168.1.1'],['SWITCH','Office switch','192.168.1.2'],['ACCESS_POINT','Office Wi-Fi','192.168.1.4'],['SERVER','NAS primary','192.168.1.128'],['SERVER','NAS secondary','192.168.1.129'],['FINGER_SCANNER','TCF scanner','192.168.1.163'],['FINGER_SCANNER','IAPF scanner','192.168.10.10'],['PRINTER','Office printer','192.168.1.50'],['OTHER','Specific registered device','192.168.1.60']].map(([kind,name,ip],i)=>({id:i+1,rowVersion:1,kind,name,ip,method:'PING',enabled:true}));
const status={running:true,reader:'Listening',upload:'Connected',pending:0,total:12,lastScan:at,lastSentAt:at,caughtUpAt:at,readiness:{ready:true,refreshing:false,detail:'Scanner listening. Attendance and Network Monitor uploads confirmed.'},network:{running:true,total:3,pending:0,lastReadAt:at,lastSentAt:at,coverage:{registered:9,measured:8,hpeDevices:0,skipped:1},config:{devices},snapshot:{devices:devices.filter(d=>!d.ip.startsWith('192.168.10.')).map(d=>({...d,state:d.kind==='PRINTER'?'DOWN':'UP',checkedAt:at}))},error:'No permitted route for 192.168.10.10. Previous readings retained.'}};
status.officeConnection={source:'192.168.1.20',transport:'direct',interfaceAlias:'Wi-Fi'};
status.devDelivery={mode:'lan',url:'https://192.168.1.17:9443/api/v1'};
const config={version,smoke:false,local:false,remoteDev:true,devVpnGateway:true,liveLocal:false,apiUrl:'https://192.168.1.17:9443/api/v1',transportMode:'auto',officeNetworks:['192.168.1.0/24'],fromDate:'2026-11-17',startup:false,signedIn:true,hpeEmail:'',hpeRemembered:true,updatesAvailable:true};
fs.mkdirSync(out,{recursive:true});
const preload=path.join(out,'offline-preload.cjs');
fs.writeFileSync(preload,`const {contextBridge}=require('electron');let callback;const status=${JSON.stringify(status)},config=${JSON.stringify(config)};contextBridge.exposeInMainWorld('collector',{call:async action=>{if(action==='fixture-delivery-vpn')callback({...status,devDelivery:{mode:'vpn',url:'https://192.168.2.1:9443/api/v1'}});if(action==='fixture-vpn')callback({...status,officeConnection:{transport:'connected-vpn',source:'192.168.2.2'}});if(action==='fixture-waiting')callback({...status,officeConnection:null,reader:'Waiting for office LAN',readiness:{ready:false,detail:'No remembered office route.'}});if(action==='fixture-consent-existing'||action==='fixture-consent-install'){const installed=action==='fixture-consent-existing';callback({...status,readiness:{ready:false,refreshing:true,detail:'รอการยินยอมเปิด TCF VPN จากผู้ใช้'},vpnRequest:{id:action,needsUsername:!installed,title:installed?'จำเป็นต้องเชื่อมต่อ TCF VPN':'จำเป็นต้องติดตั้ง TCF VPN',message:installed?'ขณะนี้เครื่องไม่ได้เชื่อมต่อเครือข่ายออฟฟิศ หน้านี้จำเป็นต้องใช้ TCF VPN คุณยินยอมให้เชื่อมต่อหรือไม่':'หน้านี้จำเป็นต้องใช้งาน TCF VPN แต่เครื่องนี้ยังไม่ได้ติดตั้ง กดยอมรับเพื่อติดตั้งและเชื่อมต่อ TCF VPN',accept:installed?'ยินยอมให้เชื่อมต่อ':'ยอมรับ ติดตั้งและเชื่อมต่อ'}});}if(action==='vpn-consent')callback(status);if(action==='refresh'){callback({...status,readiness:{...status.readiness,ready:false,refreshing:true}});await new Promise(r=>setTimeout(r,500));}return {ok:true,status,config};},onStatus:fn=>{callback=fn;}});`);
app.whenReady().then(async()=>{
 const win=new BrowserWindow({width:1160,height:860,show:false,webPreferences:{preload,contextIsolation:true,nodeIntegration:false,sandbox:true}});
 const errors=[];win.webContents.on('console-message',(_e,level,message)=>{if(level>=3)errors.push(message);});
 await win.loadFile(path.join(uiRoot,'src/index.html'));await new Promise(r=>setTimeout(r,150));
 const evaluate=code=>win.webContents.executeJavaScript(code);
 assert.equal(await evaluate(`document.getElementById('serverAddress').textContent`),config.apiUrl);
 assert.equal(await evaluate(`document.getElementById('serverLabel').textContent`),'DEV API · OFFICE LAN');
 await evaluate(`window.collector.call('fixture-delivery-vpn')`);
 assert.equal(await evaluate(`document.getElementById('serverLabel').textContent`),'DEV API · TCF VPN');
 assert.equal(await evaluate(`document.getElementById('serverAddress').textContent`),'https://192.168.2.1:9443/api/v1');
 assert.equal(await evaluate(`document.querySelector('h1').textContent`),'TCF Connect Data Service');
 assert.equal(await evaluate(`document.getElementById('deviceCount').textContent`),'8');
 assert.equal(await evaluate(`document.getElementById('mode').textContent`),'LOCAL · CONNECTED');
 assert.match(await evaluate(`document.getElementById('scannerTransport').textContent`),/Automatic · Office LAN · 192\.168\.1\.20/);
 await evaluate(`window.collector.call('fixture-vpn')`);
 assert.match(await evaluate(`document.getElementById('scannerTransport').textContent`),/Automatic · TCF VPN · 192\.168\.2\.2/);
 await evaluate(`window.collector.call('fixture-waiting')`);
 assert.match(await evaluate(`document.getElementById('scannerTransport').textContent`),/Automatic · Waiting for office network/);
 await evaluate(`document.getElementById('refresh').click()`);await new Promise(r=>setTimeout(r,80));
 assert.equal(await evaluate(`document.getElementById('refresh').disabled`),true);
 assert.match(await evaluate(`document.getElementById('readyTitle').textContent`),/Refreshing/);
 await new Promise(r=>setTimeout(r,550));assert.equal(await evaluate(`document.getElementById('refresh').disabled`),false);
 for(const [page,name] of [['overview','overview'],['devices','devices'],['settingsPage','settings']]){
  await evaluate(`document.querySelector('[data-page="${page}"]').click();window.scrollTo(0,0)`);await new Promise(r=>setTimeout(r,100));
  assert.equal(await evaluate(`document.getElementById('${page}').hidden`),false);
  assert.equal(await evaluate(`document.documentElement.scrollWidth<=window.innerWidth`),true);
  if(page==='devices'){
   assert.equal(await evaluate(`document.querySelectorAll('#deviceGroups tbody tr').length`),8);
   assert.equal(await evaluate(`document.querySelectorAll('#deviceGroups .device-section').length`),5);
   const scanner=await evaluate(`[...document.querySelectorAll('#deviceGroups tbody tr')].find(row=>row.textContent.includes('192.168.10.10')).textContent`);
   assert.match(scanner,/TCP 5005 · Connectivity only/);
  }
  if(page==='settingsPage'){
   assert.equal(await evaluate(`document.getElementById('officeUpdates').hidden`),false);
   assert.match(await evaluate(`document.getElementById('patch').textContent`),/Check and install patch/);
   assert.match(await evaluate(`document.getElementById('patchResult').textContent`),/retain its settings and queue/);
   assert(await evaluate(`document.getElementById('transportMode').getBoundingClientRect().width>200`));
   assert.equal(await evaluate(`document.getElementById('transportMode').value`),'Automatic');
   assert.equal(await evaluate(`document.getElementById('transportMode').readOnly`),true);
   assert.equal(await evaluate(`document.getElementById('rememberOffice').disabled`),true);
   assert.match(await evaluate(`document.getElementById('officeNetworkSaved').textContent`),/192\.168\.1\.0\/24/);
  }
  fs.writeFileSync(path.join(out,label+'-'+name+'.png'),(await win.webContents.capturePage()).toPNG());
 }
 win.setSize(900,760);await new Promise(r=>setTimeout(r,100));assert.equal(await evaluate(`document.documentElement.scrollWidth<=window.innerWidth`),true);
 fs.writeFileSync(path.join(out,label+'-settings-900.png'),(await win.webContents.capturePage()).toPNG());
 await evaluate(`document.getElementById('settings').scrollIntoView()`);await new Promise(r=>setTimeout(r,80));
 fs.writeFileSync(path.join(out,label+'-automatic-settings-900.png'),(await win.webContents.capturePage()).toPNG());
 await evaluate(`document.getElementById('tab-overview').click();window.scrollTo(0,0)`);
 for(const variant of ['existing','install']){
  await evaluate(`window.collector.call('fixture-consent-${variant}')`);await new Promise(r=>setTimeout(r,80));
  assert.equal(await evaluate(`document.getElementById('vpnConsent').open`),true);
  assert.equal(await evaluate(`document.getElementById('vpnUsername').required`),variant==='install');
  assert.equal(await evaluate(`document.activeElement.id`),'vpnCancel');
  assert.equal(await evaluate(`document.getElementById('vpnConsent').scrollWidth<=document.getElementById('vpnConsent').clientWidth`),true);
  fs.writeFileSync(path.join(out,label+'-vpn-'+variant+'.png'),(await win.webContents.capturePage()).toPNG());
  await evaluate(`document.getElementById('vpnCancel').click()`);assert.equal(await evaluate(`document.getElementById('vpnConsent').open`),false);
 }
 assert.deepEqual(errors,[]);fs.writeFileSync(path.join(out,label+'-ui-verification.json'),JSON.stringify({passed:true,source:uiRoot,offlineFixture:true,checks:['automatic LAN / VPN / waiting status','remembered network and guarded enrollment','existing VPN approval modal','missing VPN install-and-connect modal','decline focus and cancellation','refresh busy state and completion','three sections','registered rows and NAS grouping','five device groups','no horizontal overflow at 1160 and 900','no renderer errors']},null,2));app.exit(0);
}).catch(e=>{console.error(e);app.exit(1);});
