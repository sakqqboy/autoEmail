const {app,BrowserWindow,ipcMain,safeStorage,Tray,Menu,nativeImage,net:electronNet}=require('electron');
const fs=require('node:fs');const path=require('node:path');
// ZK encodes wall-clock fields; avoid host DST changing those fields during decoding.
process.env.TZ='Asia/Bangkok';
const smoke=process.argv.includes('--smoke-test');
const local=process.argv.includes('--local')&&!app.isPackaged;
const realScanner=local&&process.argv.includes('--scanner-real');
const live=process.argv.includes('--live')||app.isPackaged;
const buildTarget=JSON.parse(fs.readFileSync(path.join(__dirname,'../target.json'),'utf8'));
const productionOffice=buildTarget.environment==='production';
// The Local desktop explicitly requests the loopback pipeline and its existing queue.
const localDesktop=process.argv.some(arg=>/^--connect-request=[0-9a-f-]{36}$/i.test(arg));
const machine=localDesktop&&buildTarget.gateway?buildTarget.gateway.machine:require('node:os').hostname();
const remoteDev=!local&&!smoke&&buildTarget.environment==='local'&&buildTarget.gateway&&machine.toLowerCase()!==buildTarget.gateway.machine.toLowerCase();
const liveLocal=!local&&!smoke&&!remoteDev&&buildTarget.environment==='local';
if(!live&&!local&&!smoke){require('electron').dialog.showErrorBox('Local launcher required','Use Launch Local.cmd to collect real devices into the Network Monitor database.');app.exit(1);}
app.setName('TCF Connect Data Service');
app.setPath('userData',local?path.join(app.getPath('appData'),realScanner?'TCF Attendance Collector Local Scanner':'TCF Attendance Collector Local'):smoke?path.join(app.getPath('temp'),'tcf-attendance-collector-smoke'):path.join(app.getPath('appData'),remoteDev?'TCF Connect Data Service DEV':liveLocal?'TCF Attendance Collector Live Local':'TCF Attendance Collector'));
if(!app.requestSingleInstanceLock()){app.quit();}else{
 let win,runner,queue,network,networkQueue,quitting=false,tray,refresh,connectRequest,approval,accessWork=null;
 const startupRequests=[];
 app.on('second-instance',(_event,args)=>{win?.show();win?.focus();if(connectRequest)void connectRequest(args);else startupRequests.push(args);});
 app.whenReady().then(async()=>{
  const updates=remoteDev&&app.isPackaged?await import('./office-patch.mjs'):null;
  const acknowledgePatch=await updates?.officePatchStartup(process.resourcesPath,process.argv);
  if(acknowledgePatch===false){app.exit(0);return;}
  let updateBusy=false, updateResult=await updates?.lastOfficePatchResult(process.resourcesPath)??'';
  const root=app.getPath('userData');fs.mkdirSync(root,{recursive:true});
  const secretPath=path.join(root,'secrets.bin');let secrets={};
  if(fs.existsSync(secretPath)){try{secrets=JSON.parse(safeStorage.decryptString(fs.readFileSync(secretPath)));}catch{ /* user must sign in again; do not overwrite unreadable file */ }}
  const hpeProvision=path.join(root,'hpe.provisioned.bin');
  if(!secrets.hpe&&fs.existsSync(hpeProvision)){try{secrets.hpe=JSON.parse(safeStorage.decryptString(fs.readFileSync(hpeProvision)));}catch{throw new Error('The encrypted HPE setup could not be opened on this Windows account.');}}
  const saveSecret=(key,value)=>{
   if(!safeStorage.isEncryptionAvailable())throw new Error('Windows secret storage is unavailable.');
   secrets={...secrets,[key]:value};const temporary=secretPath+'.tmp';fs.writeFileSync(temporary,safeStorage.encryptString(JSON.stringify(secrets)));fs.renameSync(temporary,secretPath);
  };
  const {Queue}=await import('./queue.mjs');const {Runner,bangkokToday}=await import('./runner.mjs');const {Central}=await import('./central.mjs');
  const {collectorTarget,bindQueue}=await import('./target.mjs');
  let shared;
  try{if(!buildTarget.gateway)shared=JSON.parse(fs.readFileSync(path.join(process.env.PROGRAMDATA,'TCF Connect','server.json'),'utf8').replace(/^\uFEFF/,''));}catch(e){if(e.code!=='ENOENT')throw e;}
  const target=collectorTarget({build:buildTarget,shared,machine,configured:process.env.TCF_CONNECT_API_URL||process.env.TCF_ASSET_API_URL});
  queue=new Queue(path.join(root,'attendance.sqlite'));if(!queue.get('fromDate'))queue.set('fromDate',bangkokToday());
  const simulation=local?(await import('./local.mjs')).localMode(process.env.TCF_COLLECTOR_LOCAL_API,process.env.TCF_COLLECTOR_LOCAL_TOKEN,{realScanner}):null;
  const central=new Central({loadSecret:k=>secrets[k],saveSecret,version:app.getVersion(),...(local?{test:true,base:simulation.base,loginUrl:simulation.base+'/local-login'}:{base:target.base}),
   ...(remoteDev?{request:(await import('./dev-gateway-client.mjs')).gatewayFetch(buildTarget.gateway)}:{})});
  if(app.isPackaged&&!smoke&&queue.get('startup')===null&&path.basename(path.dirname(process.execPath))==='TCF Connect Data Service'){
   app.setLoginItemSettings({openAtLogin:true,path:process.execPath,args:['--run-in-tray']});queue.set('startup',true);
  }
  if(!local&&!smoke)bindQueue(queue,target.base);
  if(local){central.token=simulation.token;await central.capabilities();queue.set('provisioned',true);}
  const {officeAddress,currentOfficeNetworks,routes}=await import('./office-lan.mjs');
  let officeConnection=null;
  const routeOptions=()=>({mode:'auto',officeLanOnly:!!remoteDev||productionOffice,trustedNetworks:queue.get('officeNetworks')??[],onSelected:route=>{officeConnection=route;}});
  runner=new Runner({queue,central,secret:k=>secrets[k],address:()=>officeAddress(routeOptions()),...(simulation?.dependencies??{}),changed:s=>win&&!win.isDestroyed()&&win.webContents.send('status',s)});
  const {NetworkQueue}=await import('./network-queue.mjs');const {NetworkRunner}=await import('./network-runner.mjs');
  const {LocalHpe}=await import('./network-hpe.mjs');const {networkCollection}=await import('./network-native.mjs');
  const {providerFetch}=await import('./provider-fetch.mjs');
  const hpe=new LocalHpe({load:()=>secrets.hpe,save:value=>saveSecret('hpe',value),request:providerFetch((url,init)=>electronNet.fetch(url,init))});
  networkQueue=new NetworkQueue(path.join(root,'network.sqlite'));
  if(!local&&!smoke)bindQueue(networkQueue,target.base);
  const {internetSampler}=await import('./office-internet.mjs');
  network=new NetworkRunner({queue:networkQueue,central,
   measureInternet:local||smoke?null:internetSampler({trustedNetworks:()=>queue.get('officeNetworks')??[]}),
   collect:local||smoke?async config=>({snapshot:{devices:config.devices.filter(d=>d.enabled&&!['SWITCH','ROUTER','ACCESS_POINT'].includes(d.kind)).map(d=>({id:d.id,rowVersion:d.rowVersion,ip:d.ip,checkedAt:new Date().toISOString(),state:'UP',latencyMs:1,error:null}))},error:'Local simulation: no devices contacted.'}):networkCollection({hpe,routeOptions,allowHeadquartersIapf:!!remoteDev}),
   changed:()=>win&&!win.isDestroyed()&&win.webContents.send('status',{...runner.status(),network:network.status()})});
  const {readiness,createRefresh}=await import('./readiness.mjs');
  let vpnRequest=null,accessError=null,routePrompted=false;
  const state=()=>{const s=runner.status(),n=network.status(),ready=readiness(s,n,{since:refresh?.since??0,refreshing:!!accessWork||refresh?.busy===true});return {...s,officeConnection:s.running?officeConnection:null,devDelivery:central.request.gatewayRoute?.(),network:n,vpnRequest,readiness:{...ready,...(accessError?{ready:false,detail:accessError}:{}),...(vpnRequest?{detail:'รอการยินยอมเปิด TCF VPN จากผู้ใช้'}:{})}};};
  const emit=()=>{
   if(win&&!win.isDestroyed())win.webContents.send('status',state());
   if(runner.readerState==='Listening')routePrompted=false;
   // A visible collection page may ask once after losing its office route.
   // The request still requires a fresh click; refusal stops both jobs.
   if(!local&&!smoke&&!remoteDev&&!productionOffice&&!quitting&&!accessWork&&!routePrompted&&runner.running&&runner.readerState==='Waiting for office LAN'&&win?.isVisible()){
    routePrompted=true;queueMicrotask(()=>{if(!accessWork&&!quitting)void refreshAll().catch(()=>{});});
   }
  };
  runner.changed=emit;network.changed=emit;
  refresh=createRefresh({runner,network,central,changed:emit});
  const {createVpnConsent,createConsentPrompt}=await import('./vpn-consent.mjs');
  const {windowsVpn}=await import('./vpn-windows.mjs');
  const vpnFolder=app.isPackaged?path.join(process.resourcesPath,'collector-vpn'):path.join(__dirname,'../scripts');
  const windows=windowsVpn({helper:path.join(vpnFolder,'collector-vpn.ps1'),supportRoot:app.isPackaged?vpnFolder:path.resolve(__dirname,'../../app/scripts'),trustedNetworks:()=>queue.get('officeNetworks')??[],ownerWindow:()=>{if(!win||win.isDestroyed())throw new Error('Open Office Collector first.');const h=win.getNativeWindowHandle();return h.length===8?h.readBigUInt64LE().toString():h.readUInt32LE().toString();}});
  approval=createConsentPrompt({show:request=>{vpnRequest={...request,username:secrets.vpnUsername??''};win.show();win.focus();emit();},hide:()=>{vpnRequest=null;emit();}});
  const vpnAccess=createVpnConsent({readRoute:async()=>{try{return !!await officeAddress(routeOptions());}catch(e){if(e.route)return false;throw e;}},inspect:windows.inspect,prompt:request=>approval.ask(request),provision:()=>central.vpnProvisioning(),connect:async input=>{const result=await windows.connect(input);if(result.ok&&input.username)saveSecret('vpnUsername',input.username);return result;}});
  const refreshAll=()=>{
   if(accessWork)return accessWork;
   accessError=null;
   accessWork=(async()=>{
    await Promise.all([runner.stop(),network.stop()]);
    if(!local&&!smoke){
     await central.authenticated();
     await central.refreshAccess();
     if(remoteDev && !(queue.get('officeNetworks')??[]).length)throw new Error('In Connections & settings, remember the office LAN before starting.');
     if(productionOffice)await officeAddress(routeOptions());
     else if(!remoteDev)await vpnAccess.ensure();
    }
    await refresh.run();queue.set('resume',true);
   })().catch(e=>{accessError=e.message;throw e;}).finally(()=>{accessWork=null;emit();});
   emit();return accessWork;
  };
  const {requestId,writeResult}=await import('./startup-request.mjs');
  connectRequest=async args=>{
   const id=requestId(args);if(!id||!liveLocal)return;
   writeResult(root,id,{apiUrl:central.base,pending:true,ready:false,detail:'Connecting Office Collector…'});
   try{await refreshAll();writeResult(root,id,{apiUrl:central.base,pending:false,...state().readiness});}
   catch(e){writeResult(root,id,{apiUrl:central.base,pending:false,ready:false,detail:e.message});}
  };
  const startAll=async()=>{try{await refreshAll();}catch(e){accessError=e.message;emit();}};
  const icon=nativeImage.createFromDataURL('data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAAIElEQVR42mNkYPj/n4ECwESJ5lEDRg0YNWDUgFEDBgYAAK9BAh9LB1wbAAAAAElFTkSuQmCC');
  win=new BrowserWindow({width:1160,height:860,show:false,minWidth:900,minHeight:680,title:'TCF Connect Data Service',backgroundColor:'#0b1423',autoHideMenuBar:true,webPreferences:{preload:path.join(__dirname,'preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:true}});
  win.webContents.setWindowOpenHandler(()=>({action:'deny'}));win.webContents.on('will-navigate',e=>e.preventDefault());
  win.on('show',()=>emit());
  const trusted=event=>{if(event.sender!==win.webContents||event.senderFrame!==win.webContents.mainFrame)throw new Error('Invalid caller.');};
  ipcMain.handle('collector',async(event,action,input={})=>{
   trusted(event);
   try{
    if(smoke&&action!=='status')throw new Error('Offline demonstration: controls are disabled.');
    if(action==='vpn-consent'){approval.answer(input);return {ok:true};}
    if(updateBusy&&action!=='status')throw new Error('An update is in progress.');
    if((accessWork||refresh.busy)&&!['status','refresh'].includes(action))throw new Error('Refresh is in progress. Wait for the connection result.');
    if(local&&action==='local-scan'){simulation.scan(input.deviceUserId);runner.nextUpload=0;runner.tick();}
    else if(local&&action==='local-records'){
     let tcgStatus=null;
     if(realScanner){try{tcgStatus=JSON.parse(fs.readFileSync(path.join(__dirname,'../.local/tcg-status.json'),'utf8'));}catch{}}
     return {ok:true,records:await simulation.records(),tcgStatus};
    }
    else if(action==='login'){
     if(local)throw new Error('Local uses a synthetic IT identity; no real sign-in is needed.');
     if(runner.running||network.running)throw new Error('Stop collection before changing sign-in.');
     if(typeof input.username!=='string'||input.username.length>256||typeof input.password!=='string'||input.password.length>2048)throw new Error('Invalid sign-in.');
     await central.login(input.username,input.password,input.remember===true);
     queue.set('provisioned',true);
    }else if(action==='remember-office'){
     if(local||runner.running||network.running)throw new Error('Stop collection before remembering the current office LAN.');
     const identities=currentOfficeNetworks(require('node:os').networkInterfaces(),await routes());
     if(!identities.length)throw new Error('No direct office LAN with a known gateway is available. Connect the office LAN and try again.');
     const prior=queue.get('officeNetworks')??[];
     queue.set('officeNetworks',[...prior.filter(n=>!identities.some(i=>i.subnet===n.subnet)),...identities]);
     queue.set('transportMode','auto');officeConnection=null;
    }else if(action==='save'){
     if(runner.running||network.running)throw new Error('Stop collection before changing settings.');
     if(!/^\d{4}-\d{2}-\d{2}$/.test(input.fromDate)||!Number.isFinite(Date.parse(input.fromDate))||new Date(input.fromDate).toISOString().slice(0,10)!==input.fromDate||input.fromDate>bangkokToday()||input.fromDate<'2000-01-01')throw new Error('Choose a valid catch-up start date.');
     if((!local||realScanner)&&input.commKey!==''){const key=Number(input.commKey);if(!/^\d{1,10}$/.test(input.commKey)||!Number.isSafeInteger(key)||key<0||key>4294967295)throw new Error('Invalid communication key.');saveSecret('commKey',key);}
     queue.set('fromDate',input.fromDate);queue.set('caughtUpAt',null);
     if(!local){queue.set('transportMode','auto');officeConnection=null;}
     if(!local){app.setLoginItemSettings({openAtLogin:input.startup===true,path:process.execPath,args:['--run-in-tray']});queue.set('startup',input.startup===true);}
    }else if(action==='hpe-save'){
     if(local)throw new Error('HPE is simulated in Local mode.');
     if(network.running)throw new Error('Stop collection before changing the HPE account.');
     if(typeof input.email!=='string'||typeof input.password!=='string'||typeof input.otp!=='string')throw new Error('Invalid HPE account.');
     await hpe.connect(input.email,input.password,input.otp);
    }else if(action==='start'||action==='refresh'){await refreshAll();}
    else if(action==='stop'){queue.set('resume',false);await Promise.all([runner.stop(),network.stop()]);}
    else if(action==='patch'){
     if(!updates)throw Error('Patches are available on the installed office Data Service.');
     if(queue.get('resume')&&!secrets.login)throw Error('Remember your sign-in before updating so collection can resume.');
     updateBusy=true;
     let handedOff=false;
     try{
      const patch=await updates.checkOfficePatch({gateway:buildTarget.gateway,request:central.request,version:app.getVersion(),
       runtime:process.versions.electron,exe:process.execPath,resources:process.resourcesPath});
      if(typeof patch==='string')updateResult=patch;
      else{
       await updates.startOfficePatch({exe:process.execPath,resources:process.resourcesPath,patch});
       updateResult='Installing the verified patch. Data Service will reopen automatically.';
       handedOff=true;
       setTimeout(()=>app.quit(),200);
      }
     }catch(error){updateResult=error.message;}finally{if(!handedOff)updateBusy=false;}
    }
    else if(action!=='status'&&action!=='login')throw new Error('Unknown action.');
    return {ok:true,status:state(),config:{version:app.getVersion(),fromDate:queue.get('fromDate'),startup:queue.get('startup')===true,signedIn:!!central.token,remembered:!!secrets.login,smoke,local,realScanner,liveLocal,remoteDev:!!remoteDev,devVpnGateway:!!remoteDev&&!!buildTarget.gateway.vpn,apiUrl:central.base,transportMode:'auto',officeNetworks:(queue.get('officeNetworks')??[]).map(n=>n.subnet),hpeEmail:secrets.hpe?.email??'',hpeRemembered:!!secrets.hpe?.password,localApi:simulation?.base,updatesAvailable:!!updates,updateResult}};
   }catch(e){return {ok:false,error:e.message};}
  });
  tray=new Tray(icon);tray.setToolTip('TCF Connect Data Service');tray.setContextMenu(Menu.buildFromTemplate([{label:'Show status',click:()=>win.show()},{label:'Quit data service',click:()=>app.quit()}]));tray.on('double-click',()=>win.show());
  win.on('close',e=>{approval.cancel();if(!quitting){e.preventDefault();win.hide();}});
  await win.loadFile(path.join(__dirname,'index.html'));
  if(!process.argv.includes('--run-in-tray')||!queue.get('resume')||!secrets.login)win.show();
  if(requestId(process.argv)&&liveLocal){await connectRequest(process.argv);}
  else if(local){await runner.start();await network.start();runner.emit();}
  else if(smoke){
   queue.enqueue([{deviceUserId:'DEMO-001',recordTime:bangkokToday()+'T08:15:00+07:00',status:1,punch:0}]);runner.readerState='Offline demo';runner.uploadState='Offline demo';runner.emit();
  }else if(queue.get('resume')&&(secrets.login||central.token)){
   if(remoteDev){await Promise.all([runner.start(),network.start()]);}
   else await startAll();
  }
  for(const args of startupRequests)await connectRequest(args);
  await acknowledgePatch?.();
 }).catch(e=>{console.error('Collector startup:',e.message);require('electron').dialog.showErrorBox('Collector could not start',e.message);app.exit(1);});
 app.on('before-quit',e=>{if(!quitting){e.preventDefault();quitting=true;approval?.cancel();(async()=>{if(accessWork)await accessWork.catch(()=>{});if(refresh?.busy)await refresh.run().catch(()=>{});await Promise.allSettled([runner?.stop(),network?.stop()]);queue?.close();networkQueue?.close();tray?.destroy();app.exit(0);})();}});
}
