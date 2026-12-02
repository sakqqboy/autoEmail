import {cp,mkdir,readFile,rename,writeFile,readdir} from 'node:fs/promises';
import {createRequire} from 'node:module';import {createHash} from 'node:crypto';import {fileURLToPath} from 'node:url';import {resolve,join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {glob} from 'node:fs/promises';
import {X509Certificate} from 'node:crypto';
import {gatewayUrl} from '../src/dev-gateway-client.mjs';
import {devGatewayDir,devPatchKey,devPatchPublicKey} from './dev-patch-key.mjs';
const root=fileURLToPath(new URL('../',import.meta.url)),workspace=resolve(root,'..');
const require=createRequire(join(workspace,'app/package.json'));const asar=require('@electron/asar');
const officeBuild=process.argv.includes('--dev-office');
const productionBuild=process.argv.includes('--production-office');
if(productionBuild&&(officeBuild||process.argv.includes('--dev-vpn')))throw new Error('Choose one Data Service destination: Production or DEV.');
const vpnGateway=process.argv.includes('--dev-vpn');
if(vpnGateway&&!officeBuild)throw new Error('--dev-vpn requires --dev-office.');
await import('./build-network.mjs');
const version=JSON.parse(await readFile(join(root,'package.json'),'utf8')).version;
const electronRoot=join(workspace,'app','node_modules','electron');
const runtime=JSON.parse(await readFile(join(electronRoot,'package.json'),'utf8')).version;
const runtimeHash=createHash('sha256').update(await readFile(join(electronRoot,'dist','electron.exe'))).digest('hex');
const stamp=new Date().toISOString().replace(/[:.]/g,'-');
const product='TCF Connect Data Service';
const out=join(workspace,'output','attendance-collector-'+version,stamp),stage=join(out,'stage'),app=join(out,product);
const cache=join(process.env.LOCALAPPDATA,'electron-builder','Cache');
async function tool(env,pattern) {
 if(process.env[env])return process.env[env];
 for await(const file of glob(pattern,{cwd:cache}))return join(cache,file);
 throw new Error('Install the Windows build tools or set '+env+' to the executable.');
}
const rcedit=await tool('TCF_RCEDIT','winCodeSign/*/rcedit-x64.exe');
const makensis=officeBuild||productionBuild?await tool('TCF_MAKENSIS','nsis/*/makensis.exe'):null;
await mkdir(stage,{recursive:true});await mkdir(app,{recursive:true});
for(const entry of ['src','vendor','package.json','target.json'])await cp(join(root,entry),join(stage,entry),{recursive:true});
if(productionBuild)await writeFile(join(stage,'target.json'),JSON.stringify({environment:'production',apiUrl:'https://kpconnext.com/api/v1'}));
if(officeBuild){
 const lan=await readGateway('lan');
 const vpn=vpnGateway?await readGateway('vpn'):null;
 if(vpn&&vpn.machine.toLowerCase()!==lan.machine.toLowerCase())throw new Error('Both gateways must identify the same DEV host.');
 const gateway=vpn?{...lan,vpn:{host:vpn.host,certificate:vpn.certificate}}:lan;
 await writeFile(join(stage,'target.json'),JSON.stringify({environment:'local',apiUrl:'http://127.0.0.1:9060/api/v1',gateway}));
}
async function readGateway(mode) {
 const directory=mode==='vpn'?join(devGatewayDir(),'vpn'):devGatewayDir();
 const {host,machine,certificate}=JSON.parse(await readFile(join(directory,'client.json'),'utf8'));
 gatewayUrl(host,mode);
 const cert=new X509Certificate(certificate);
 if(!machine||!cert.checkIP(host)||Date.parse(cert.validTo)<=Date.now()||certificate.includes('PRIVATE KEY'))throw new Error('Invalid DEV gateway certificate.');
 return {host,machine,certificate};
}
await cp(join(workspace,'app/node_modules/electron/dist'),app,{recursive:true});
const exe=join(app,product+'.exe');
await rename(join(app,'electron.exe'),exe);
// Production retains Electron's signature, as the deployed viewer already does.
if(!productionBuild)execFileSync(rcedit,[exe,'--set-version-string','ProductName',product,'--set-version-string','FileDescription',product,'--set-file-version',version+'.0','--set-product-version',version+'.0','--set-icon',join(workspace,'app/build/icon.ico')]);
await mkdir(join(app,'resources'),{recursive:true});await asar.createPackage(stage,join(app,'resources/app.asar'));
if(officeBuild){
 await cp(join(root,'src','patch-format.mjs'),join(app,'resources','patch-format.mjs'));
 await cp(join(root,'scripts','apply-office-patch.mjs'),join(app,'resources','apply-office-patch.mjs'));
 await writeFile(join(app,'resources','office-patch-public.pem'),devPatchPublicKey(await devPatchKey({create:true})));
}
const vpnSupport=join(app,'resources','collector-vpn');await mkdir(vpnSupport,{recursive:true});
for(const entry of ['collector-vpn.ps1','collector-vpn-machine.ps1'])await cp(join(root,'scripts',entry),join(vpnSupport,entry));
for(const entry of ['office-vpn-native.cs','office-vpn-auth.cs'])await cp(join(workspace,'app','scripts',entry),join(vpnSupport,entry));
for(const entry of ['README.html','Install.cmd','Install.ps1'])await cp(join(root,entry),join(app,entry));
if(productionBuild)await cp(join(root,'README-production.html'),join(app,'README.html'));
const hashes=[];
async function walk(dir,relative=''){for(const e of await readdir(dir,{withFileTypes:true})){const name=join(relative,e.name);if(e.isDirectory())await walk(join(dir,e.name),name);else hashes.push({file:name,sha256:createHash('sha256').update(await readFile(join(dir,e.name))).digest('hex')});}}
await walk(app);await writeFile(join(out,'SHA256.json'),JSON.stringify(hashes,null,2));
const setup=officeBuild||productionBuild?join(out,product+(productionBuild?' Production ':' DEV ')+version+' Setup.exe'):undefined;
if(setup)execFileSync(makensis,['/V2','/DEDITION='+(productionBuild?'Production':'DEV'),'/DSETUP='+setup,'/DBUNDLE='+app,'/DVERSION='+version,join(root,'scripts/data-service-installer.nsi')],{stdio:'inherit'});
await writeFile(join(workspace,'output/attendance-collector-'+version+'/latest.json'),JSON.stringify({out,app,setup,runtime,runtimeHash,createdAt:new Date().toISOString()},null,2));console.log(JSON.stringify({out,app,setup,files:hashes.length}));
