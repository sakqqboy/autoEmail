import {deviceRows} from './inventory.mjs';
const $=id=>document.getElementById(id);
let running=false,busy=false,refreshing=false,demo=false,local=false,realScanner=false,lastStatus,transportMode='auto',vpnRequestId=null,devVpnGateway=false,production=false;
const time=v=>v?new Date(v).toLocaleString('en-GB',{timeZone:'Asia/Bangkok',hour12:false}):'—';
function buttons(){
 for(const id of ['start','stop','signIn','save','hpeSave','rememberOffice'])$(id).disabled=busy||refreshing||demo||(id==='stop'?!running:running);
 $('refresh').disabled=busy||refreshing||demo;$('refresh').textContent=refreshing?'↻ Refreshing…':'↻ Refresh now';
 $('patch').disabled=busy||refreshing||demo;
 for(const id of ['scanKnown','scanNew'])$(id).disabled=busy||!local||!running;
}
function inventory(n){
 const rows=deviceRows(n.config,n.snapshot);$('deviceCount').textContent=rows.length;
 const groups=new Map();for(const row of rows){if(!groups.has(row.group))groups.set(row.group,[]);groups.get(row.group).push(row);}
 const sections=[];
 for(const [name,devices] of groups){
  const section=document.createElement('section');section.className='device-section';
  const title=document.createElement('h3');title.textContent=name+' · '+devices.length;section.append(title);
  const frame=document.createElement('div');frame.className='device-table';const table=document.createElement('table');
  const head=document.createElement('thead'),hr=document.createElement('tr');for(const label of ['DEVICE','ADDRESS','RELATED WORK / COLLECTION','STATUS']){const th=document.createElement('th');th.textContent=label;th.scope='col';hr.append(th);}head.append(hr);table.append(head);
  const body=document.createElement('tbody');
  for(const d of devices){const tr=document.createElement('tr');const cells=Array.from({length:4},()=>document.createElement('td'));const add=(parent,tag,value,cls)=>{const el=document.createElement(tag);el.textContent=value;if(cls)el.className=cls;parent.append(el);};
   add(cells[0],'strong',d.name);add(cells[0],'small',d.type);for(const ip of d.ips)add(cells[1],'span',ip,'ip');add(cells[2],'strong',d.task);add(cells[2],'small',d.detail);add(cells[3],'span',({UP:'Online',DOWN:'Offline',WAITING:'Waiting',UNKNOWN:'Unknown',WARNING:'Warning'})[d.state]??d.state,'state '+d.state);if(d.at)add(cells[3],'small',time(d.at));if(d.error)add(cells[2],'small',d.error);tr.append(...cells);body.append(tr);
  }table.append(body);frame.append(table);section.append(frame);sections.push(section);
 }
 if(!sections.length){const p=document.createElement('p');p.className='empty';p.textContent='No enabled devices loaded. Refresh to load the registered devices from the API.';sections.push(p);}
 $('deviceGroups').replaceChildren(...sections);
}
function status(s){
 lastStatus=s;const n=s.network??{};running=s.running||n.running;refreshing=s.readiness?.refreshing??false;
 if(s.vpnRequest&&vpnRequestId!==s.vpnRequest.id){
  vpnRequestId=s.vpnRequest.id;$('vpnTitle').textContent=s.vpnRequest.title;$('vpnMessage').textContent=s.vpnRequest.message;$('vpnAccept').textContent=s.vpnRequest.accept;
  $('vpnUsername').value=s.vpnRequest.username??'';$('vpnUsername').required=s.vpnRequest.needsUsername;$('vpnUsernameHint').textContent=s.vpnRequest.needsUsername?'กรอกชื่อผู้ใช้ TCF VPN สำหรับตั้งค่าเครื่องนี้':'เว้นว่างเพื่อใช้บัญชี VPN ที่บันทึกไว้ใน Windows';
  $('vpnConsentError').textContent='';$('vpnConsent').showModal();$('vpnCancel').focus();
 }else if(!s.vpnRequest&&vpnRequestId){vpnRequestId=null;$('vpnConsent').close();}
 const route=s.officeConnection;
 const actual=route?(route.transport==='connected-vpn'?'TCF VPN':'Office LAN')+' · '+route.source:'Waiting for office network';
 $('scannerTransport').textContent=(transportMode==='auto'?'Automatic · '+actual:transportMode==='connected-vpn'?'Existing TCF VPN':'Direct office LAN')+' · TCP 4370';
 for(const id of ['reader','upload','pending'])$(id).textContent=s[id]??'—';
 if(s.permissionDenied){$('scannerTransport').textContent='Attendance paused · permission required';$('upload').textContent=n.uploadError?'Network upload unavailable':n.uploadVerifiedAt?'Network connected':'Waiting for network upload';}
 if(devVpnGateway){
  $('serverLabel').textContent=s.devDelivery?'DEV API · '+(s.devDelivery.mode==='vpn'?'TCF VPN':'OFFICE LAN'):'DEV API · AUTOMATIC';
  $('serverAddress').textContent=s.devDelivery?.url??'Waiting for a DEV gateway';
 }
 for(const id of ['lastScan','lastSentAt','caughtUpAt'])$(id).textContent=time(s[id]);
 for(const id of ['readerError','uploadError'])$(id).textContent=s[id]??'';
 $('networkPending').textContent=n.pending??0;$('total').textContent=(s.total??0)+' scans stored locally · '+(n.total??0)+' snapshots';
 $('networkState').textContent=n.running?(local?'Simulation only':'Collecting registered device readings'):'Stopped';
 $('networkQueue').textContent=(n.pending??0)+' snapshots waiting · new readings upload immediately';
 const internet=n.running && n.internet;
 $('internetMeasurement').textContent=!internet?'':internet.waiting?'Office Internet · waiting for a verified office LAN':('Office Internet · '+internet.ip+' · '+(internet.reachable?internet.latencyMs+' ms':'HTTPS probes failed')+' · '+time(internet.at));
 $('networkTime').textContent='Measured '+time(n.lastReadAt)+' · Uploaded '+time(n.lastSentAt);
 $('networkError').textContent=[n.error,n.uploadError].filter(Boolean).join(' ');
 const c=n.coverage;$('networkCoverage').textContent=c?c.registered+' registered · '+c.measured+' network readings · '+c.hpeDevices+' HPE devices · '+c.skipped+' waiting for a route':'Waiting for the device register.';
 const ready=s.readiness?.ready??false;$('mode').textContent=demo?'OFFLINE DEMO':local?'SIMULATION':ready?(production?'PRODUCTION · CONNECTED':'LOCAL · CONNECTED'):refreshing?(production?'PRODUCTION · CONNECTING':'LOCAL · CONNECTING'):(production?'PRODUCTION · NEEDS ATTENTION':'LOCAL · NEEDS ATTENTION');$('mode').dataset.ready=String(ready);
 $('readyTitle').textContent=ready?'Ready for TCF Connect':refreshing?'Refreshing collector connections…':running?'Connection needs attention':'Collector is stopped';
 $('readyDetail').textContent=s.readiness?.detail??'Refresh to verify the scanner and both upload services.';
 inventory(n);buttons();
}
function config(c){
 demo=c.smoke;local=c.local;realScanner=c.realScanner;devVpnGateway=c.devVpnGateway===true;production=!local&&!demo&&!c.liveLocal&&!c.remoteDev&&c.apiUrl==='https://kpconnext.com/api/v1';
 $('hpeEmail').value=c.hpeEmail??'';$('hpeSaved').textContent=c.hpeRemembered?'Saved account · automatic renewal enabled':'No saved account. Enter the HPE sign-in below.';
 $('hpeSettings').hidden=local||demo;$('fromDate').value=c.fromDate;$('startup').checked=c.startup;transportMode=c.transportMode??'auto';$('transportMode').value='Automatic';
 $('officeNetworkSaved').textContent=c.officeNetworks?.length?'Remembered office LAN: '+c.officeNetworks.join(', '):'On your first visit to an office, stop collection and remember its network once.';
 $('serverAddress').textContent=c.apiUrl;$('serverLabel').textContent=production?'PRODUCTION API':c.liveLocal?'NETWORK MONITOR · LOCAL API':'CENTRAL API CONNECTION';
 $('auth').textContent=c.signedIn?'Signed in · API access verified':c.remembered?'Saved sign-in · renews when collection starts':'Sign-in required';
 if(c.remoteDev||production){$('routingNote').textContent='Collection uses the remembered office LAN. In Connections & settings, remember this office network before starting.';$('startupNote').textContent='Keep this Windows user signed in. Closing the window keeps collection running in the tray.';if(c.remoteDev)$('serverLabel').textContent='DEV API · OFFICE LAN';}
 $('footer').textContent='TCF Connect Data Service '+c.version+(c.liveLocal?' · Real device readings · Local':'');
 $('officeUpdates').hidden=!c.updatesAvailable;
 $('patchResult').textContent=c.updateResult||'A verified patch will restart Data Service and retain its settings and queue.';
 if(local){$('localPanel').hidden=false;$('login').hidden=true;$('settings').hidden=!realScanner;$('startup').closest('label').hidden=true;$('simulationButtons').hidden=realScanner;$('scannerLabel').textContent=realScanner?'TCF SCANNER · 192.168.1.163':'SIMULATED SCANNER';$('serverAddress').textContent=c.localApi;}
}
async function call(action,input){
 busy=true;buttons();$('message').textContent=action==='refresh'||action==='start'?'Checking the scanner, device register and uploads…':action==='status'?'':'Working…';
 try{const r=await window.collector.call(action,input);if(!r.ok)throw new Error(r.error);config(r.config);status(r.status);
 $('message').textContent=demo?'Offline demonstration · no device connections':action==='refresh'||action==='start'?(r.status.readiness.ready?'Refresh complete. Connections and uploads verified.':'Refresh complete. Review the connection details above.'):action==='remember-office'?'Office LAN remembered. Automatic selection enabled. Click Refresh now.':action==='save'?'Settings saved. Click Start collection or Refresh now.':action==='login'?'Sign-in verified. Click Refresh now to connect.':action==='hpe-save'?'HPE sign-in saved. Click Refresh now to collect.':action==='stop'?'Collection stopped. Pending data is retained.':'';
 }catch(e){$('message').textContent=e.message;}finally{busy=false;buttons();}
}
for(const button of document.querySelectorAll('[data-page]'))button.onclick=()=>{for(const tab of document.querySelectorAll('[data-page]')){const selected=tab===button;tab.classList.toggle('active',selected);if(selected)tab.setAttribute('aria-current','page');else tab.removeAttribute('aria-current');$(tab.dataset.page).hidden=!selected;}if(button.dataset.page==='devices'&&lastStatus)inventory(lastStatus.network??{});};
$('login').addEventListener('submit',async e=>{e.preventDefault();const password=$('password').value;$('password').value='';await call('login',{username:$('username').value,password,remember:$('remember').checked});});
$('settings').addEventListener('submit',async e=>{e.preventDefault();const commKey=$('commKey').value;$('commKey').value='';await call('save',{fromDate:$('fromDate').value,commKey,startup:$('startup').checked,transportMode:'auto'});});
$('hpeSettings').addEventListener('submit',async e=>{e.preventDefault();const password=$('hpePassword').value,otp=$('hpeOtp').value;$('hpePassword').value='';$('hpeOtp').value='';await call('hpe-save',{email:$('hpeEmail').value,password,otp});});
for(const id of ['start','stop','refresh','patch'])$(id).onclick=()=>call(id);
$('rememberOffice').onclick=()=>call('remember-office');
async function answerVpn(accepted){
 if(!vpnRequestId)return;
 try{const r=await window.collector.call('vpn-consent',{id:vpnRequestId,accepted,username:accepted?$('vpnUsername').value:''});if(!r.ok)throw new Error(r.error);}
 catch(e){$('vpnConsentError').textContent=e.message;}
}
$('vpnConsentForm').addEventListener('submit',e=>{e.preventDefault();answerVpn(true);});
$('vpnCancel').onclick=()=>answerVpn(false);
$('vpnConsent').addEventListener('cancel',e=>{e.preventDefault();answerVpn(false);});
$('scanKnown').onclick=()=>call('local-scan',{deviceUserId:'DEV00017'});$('scanNew').onclick=()=>call('local-scan',{deviceUserId:'DEV00999'});
window.collector.onStatus(status);call('status');
let reading=false;
setInterval(async()=>{if(!local||reading||document.hidden)return;reading=true;try{const r=await window.collector.call('local-records');if(!r.ok)throw new Error(r.error);$('localRows').replaceChildren(...r.records.map(row=>{const tr=document.createElement('tr');for(const value of [time(row.scannedAt),row.userId,row.employeeName??'Waiting for directory lookup']){const td=document.createElement('td');td.textContent=value;tr.append(td);}return tr;}));$('localResult').textContent=r.records.length+' records confirmed by the Local API.';}catch(e){$('localResult').textContent=e.message;}finally{reading=false;}},1500);
