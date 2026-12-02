import {cp,mkdir,readFile,writeFile,readdir} from 'node:fs/promises';
import {createHash,X509Certificate} from 'node:crypto';import {fileURLToPath} from 'node:url';import {join,resolve} from 'node:path';import {execFileSync} from 'node:child_process';
import {devGatewayDir} from './dev-patch-key.mjs';
import {gatewayUrl} from '../src/dev-gateway-client.mjs';
const root=fileURLToPath(new URL('../',import.meta.url)),workspace=resolve(root,'..');
const version=JSON.parse(await readFile(join(root,'package.json'),'utf8')).version;
const runtime=JSON.parse(await readFile(join(root,'runtime.lock.json'),'utf8'));
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
if(process.platform!=='win32'||process.version!=='v'+runtime.version||hash(await readFile(process.execPath))!==runtime.sha256)throw Error('Use the pinned, publisher-verified Windows Node runtime to build this release.');
const edition=process.argv.includes('--dev')?'dev':'production';
let target={environment:'production',apiUrl:'https://kpconnext.com/api/v1'};
if(edition==='dev'){
 const {host,machine,certificate}=JSON.parse(await readFile(join(devGatewayDir(),'client.json'),'utf8'));
 gatewayUrl(host);
 const cert=new X509Certificate(certificate);
 if(!machine||!cert.checkIP(host)||Date.parse(cert.validTo)<=Date.now()||
    Date.parse(cert.validFrom)>Date.now()||certificate.includes('PRIVATE KEY'))throw Error('Invalid DEV LAN gateway certificate.');
 target={environment:'local',gateway:{host,machine,certificate}};
}
const stamp=new Date().toISOString().replace(/[:.]/g,'-');
const release=join(workspace,'output','data-service-console-'+version);
const out=join(release,edition,stamp),bundle=join(out,'TCF Connect Data Service Console '+version);
await mkdir(join(bundle,'runtime'),{recursive:true});await mkdir(join(bundle,'scripts'),{recursive:true});await mkdir(join(bundle,'src'),{recursive:true});
const modules=['console-worker.mjs','attendance-archive.mjs','iapf-archive-reader.mjs','console-drain.mjs','console-secrets.mjs','console-control.mjs','console-events.mjs','console-monitors.mjs','restart-password.mjs','queue.mjs','network-queue.mjs','runner.mjs','network-runner.mjs','central.mjs','machine-central.mjs','machine-provision.mjs','receiver-refresh.mjs','server-collection.mjs','lan-management.mjs','synology-reader.mjs','target.mjs','dev-gateway-client.mjs','office-lan.mjs','office-internet.mjs','internet-route-table.py','network-hpe.mjs','network-native.mjs','network-vendor.mjs','scanner.mjs'];
for(const name of [...modules,'employee-store.mjs','office-store.mjs','console-update-host.mjs','console-patch.mjs','patch-format.mjs'])await cp(join(root,'src',name),join(bundle,'src',name));
await cp(join(root,'vendor'),join(bundle,'vendor'),{recursive:true});
if(edition==='production'){
 const source=join(workspace,'tcf-asset/api/src/native/hip'),dest=join(bundle,'vendor/hip');
 const inputs=JSON.parse(await readFile(join(source,'sdk-sha256.json'),'utf8'));
 await mkdir(join(dest,'sdk'),{recursive:true});
 for(const {Name,Hash} of inputs){
  if(!/^[-.\w]+\.(dll|ini)$/i.test(Name)||hash(await readFile(join(source,'sdk',Name)))!==Hash.toLowerCase()){
   throw Error('IAPF SDK verification failed: '+Name);
  }
  await cp(join(source,'sdk',Name),join(dest,'sdk',Name));
 }
 for(const name of ['read-attendance.ps1','README.md','sdk-sha256.json'])await cp(join(source,name),join(dest,name));
}
for(const name of ['Start Data Service.ps1','Start Data Service.cmd','Install Console.ps1','Install Console.cmd','runtime.lock.json','README-console.txt','package.json'])await cp(join(root,name),join(bundle,name));
for(const name of ['configure-server-readers.mjs','protect-secret.ps1','validate-console-profile.mjs','console-startup.ps1','console-view.ps1','console-monitor-view.ps1','console-patch-windows.ps1','console-install-handoff.ps1'])await cp(join(root,'scripts',name),join(bundle,'scripts',name));
await cp(join(root,'scripts/read-console-envelope.ps1'),join(bundle,'scripts/read-console-envelope.ps1'));
await cp(join(root,'scripts/console-limited-receiver.ps1'),join(bundle,'scripts/console-limited-receiver.ps1'));
if(edition==='production')await cp(join(root,'console-production-public.pem'),join(bundle,'console-patch-public.pem'));
await cp(process.execPath,join(bundle,'runtime/node.exe'));
const license=join(root,'licenses/node-LICENSE');
await cp(license,join(bundle,'runtime/LICENSE'));
await writeFile(join(bundle,'target.json'),JSON.stringify(target));
const manifest=[];
async function walk(folder,relative=''){for(const entry of await readdir(folder,{withFileTypes:true})){const name=join(relative,entry.name);if(entry.isDirectory())await walk(join(folder,entry.name),name);else manifest.push({file:name,sha256:hash(await readFile(join(folder,entry.name)))});}}
await walk(bundle);await writeFile(join(bundle,'SHA256.json'),JSON.stringify(manifest,null,2));
if(manifest.some(e=>/electron|chromium|secrets|\.sqlite|\.env|\.local|private.*pem/i.test(e.file)&&!['src\\console-secrets.mjs'].includes(e.file)))throw Error('Unexpected runtime or profile material in the console package.');
const archive=join(out,'tcf-data-service-'+version+'-'+edition+'-console.zip');
const seven=join(workspace,'app/node_modules/7zip-bin/win/x64/7za.exe');
execFileSync(seven,['a','-tzip','-mx=5',archive,'.'],{cwd:bundle,stdio:'inherit',windowsHide:true});
execFileSync(seven,['t',archive],{stdio:'inherit',windowsHide:true});
const bytes=await readFile(archive);const result={version,edition,apiRequired:'0.2.43',schemaRequired:59,
 credentialChangeRequires:{api:'0.2.44',schema:60,desktop:'0.6.82'},bundle,archive,bytes:bytes.length,
 sha256:hash(bytes),files:manifest.length,runtime,createdAt:new Date().toISOString()};
await writeFile(join(out,'package.json'),JSON.stringify(result,null,2));
await writeFile(join(release,'latest-'+edition+'.json'),JSON.stringify(result,null,2));
console.log(JSON.stringify(result));
