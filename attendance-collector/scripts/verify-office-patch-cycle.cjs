// Run both real Windows process lifecycles against isolated, offline packages.
const {cp,mkdir,mkdtemp,readFile,writeFile,copyFile}=require('node:fs/promises');
const {generateKeyPairSync,sign}=require('node:crypto');
const {spawn}=require('node:child_process');
const {join,resolve}=require('node:path');
const {tmpdir}=require('node:os');
const {setTimeout:pause}=require('node:timers/promises');
const {createRequire}=require('node:module');
const assert=require('node:assert/strict');

const root=resolve(__dirname,'..'), clientRequire=createRequire(join(root,'../app/package.json'));
const asar=clientRequire('@electron/asar');
const runtime=clientRequire('electron/package.json').version;
const fixtureMain=`
const {app}=require('electron');
const fs=require('node:fs');
const raw=require('original-fs');
const {join}=require('node:path');
const fixture=process.env.TCF_PATCH_FIXTURE;
app.setPath('userData',join(fixture,'user-data'));
app.whenReady().then(async()=>{
 const updater=await import('./office-patch.mjs');
 const settings=JSON.parse(fs.readFileSync(join(fixture,'fixture.json'),'utf8'));
 if(app.getVersion()==='1.5.3'&&settings.failStartup) return app.exit(1);
 const ready=await updater.officePatchStartup(process.resourcesPath,process.argv);
 if(ready===false) return app.exit(2);
 if(ready) await ready();
 const attempt=join(fixture,'attempted');
 if(!fs.existsSync(attempt)){
  fs.writeFileSync(attempt,'started',{flag:'wx'});
  const patch=await updater.checkOfficePatch({gateway:{host:'192.168.1.17'},version:app.getVersion(),
   runtime:process.versions.electron,exe:process.execPath,resources:process.resourcesPath,
   request:async url=>new Response(url.endsWith('latest.json')?JSON.stringify(settings.manifest):raw.readFileSync(join(fixture,'next.asar')))});
  if(typeof patch==='string')throw Error(patch);
  await updater.startOfficePatch({exe:process.execPath,resources:process.resourcesPath,patch});
 }else fs.writeFileSync(join(fixture,'reopened.txt'),app.getVersion());
 app.exit(0);
}).catch(error=>{fs.writeFileSync(join(fixture,'fixture-error.txt'),error.message);app.exit(1);});
`;

async function runCase(failStartup,format){
 const dir=await mkdtemp(join(tmpdir(),'tcf-office-patch-'));
 const app=join(dir,'Programs','TCF Connect Data Service'),resources=join(app,'resources');
 await mkdir(resources,{recursive:true});
 await cp(join(root,'../app/node_modules/electron/dist'),app,{recursive:true});
 const exe=join(app,'TCF Connect Data Service.exe');
 await copyFile(join(app,'electron.exe'),exe);
 const path=join(resources,'app.asar');
 const next=join(dir,'next.asar');
 for(const [version,dest] of [['1.5.2',path],['1.5.3',next]]){
  const code=join(dir,'fixture-'+version);
  await mkdir(code);
  await writeFile(join(code,'package.json'),JSON.stringify({name:'patch-fixture',version,main:'main.cjs'}));
  await writeFile(join(code,'main.cjs'),fixtureMain);
  for(const name of ['office-patch.mjs','patch-format.mjs','dev-gateway-client.mjs'])
   await copyFile(join(root,'src',name),join(code,name));
  await asar.createPackage(code,dest);
 }
 const old=await readFile(path),updated=await readFile(next);
 const {privateKey,publicKey}=generateKeyPairSync('ed25519');
 await writeFile(join(resources,'office-patch-public.pem'),publicKey.export({type:'spki',format:'pem'}));
 await copyFile(join(root,'src','patch-format.mjs'),join(resources,'patch-format.mjs'));
 await copyFile(join(root,'scripts','apply-office-patch.mjs'),join(resources,'apply-office-patch.mjs'));
 const payload=Buffer.from(JSON.stringify({format:1,product:'tcf-connect-data-service',channel:'dev-office',
  fromVersion:'1.5.2',version:'1.5.3',runtime,archive:format.patchName('1.5.3'),
  baseSha256:format.sha256(old),sha256:format.sha256(updated),bytes:updated.length}));
 const manifest={payload:payload.toString('base64'),signature:sign(null,payload,privateKey).toString('base64')};
 await writeFile(join(dir,'fixture.json'),JSON.stringify({manifest,failStartup}));
 const queue=join(dir,'existing-queue.dat');
 await writeFile(queue,'preserved data');
 const env={...process.env,LOCALAPPDATA:dir,TCF_PATCH_FIXTURE:dir};
 delete env.ELECTRON_RUN_AS_NODE;
 const first=spawn(exe,[],{windowsHide:true,stdio:'ignore',env});
 first.on('error',error=>console.error(error.message));
 const resultFile=join(resources,'office-patch-result.txt');
 for(let i=0;i<160;i++){
  const error=await readFile(join(dir,'fixture-error.txt'),'utf8').catch(()=>null);
  if(error)throw Error(error);
  const result=await readFile(resultFile,'utf8').catch(()=>null);
  const reopened=await readFile(join(dir,'reopened.txt'),'utf8').catch(()=>null);
  if(result&&reopened){
   assert.equal(reopened,failStartup?'1.5.2':'1.5.3');
   assert.deepEqual(await readFile(path),failStartup?old:updated);
   assert.equal(await readFile(queue,'utf8'),'preserved data');
   return result;
  }
  await pause(500);
 }
 throw Error('Patch lifecycle timed out. Fixture: '+dir);
}

(async()=>{
 const format=await import('../src/patch-format.mjs');
 console.log(await runCase(false,format));
 console.log(await runCase(true,format));
})().catch(error=>{console.error(error.message);process.exitCode=1;});
