import {sign} from 'node:crypto';
import {mkdir,readFile,rename,writeFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {compareVersions,patchMaxBytes,patchName,sha256,verifyPatch} from '../src/patch-format.mjs';
import {devGatewayDir,devPatchKey,devPatchPublicKey} from './dev-patch-key.mjs';

const [fromVersion,version,option]=process.argv.slice(2);
if(!fromVersion||!version||compareVersions(version,fromVersion)<=0||option&&option!=='--publish')
 throw Error('Usage: npm run package:patch -- BASE_VERSION NEW_VERSION [--publish]');
const workspace=fileURLToPath(new URL('../../',import.meta.url));
const asar=createRequire(join(workspace,'app/package.json'))('@electron/asar');
const readJson=async path=>JSON.parse(await readFile(path,'utf8'));
const release=version=>readJson(join(workspace,'output','attendance-collector-'+version,'latest.json'));
const [base,next]=await Promise.all([release(fromVersion),release(version)]);
if(!base.setup||!next.setup||!base.runtimeHash||base.runtime!==next.runtime||base.runtimeHash!==next.runtimeHash)
 throw Error('This version requires the full Data Service installer.');
const fileMap=async build=>Object.fromEntries((await readJson(join(build.out,'SHA256.json')))
 .filter(file=>!['TCF Connect Data Service.exe','resources/app.asar','README.html','Install.ps1','Install.cmd'].includes(file.file.replace(/\\/g,'/')))
 .map(file=>[file.file,file.sha256]).sort(([a],[b])=>a.localeCompare(b)));
if(JSON.stringify(await fileMap(base))!==JSON.stringify(await fileMap(next)))
 throw Error('The runtime or update helper changed. Use the full Data Service installer.');
const path=build=>join(build.app,'resources','app.asar');
const archiveVersion=build=>JSON.parse(asar.extractFile(path(build),'package.json').toString('utf8')).version;
if(archiveVersion(base)!==fromVersion||archiveVersion(next)!==version)throw Error('The collected builds do not match the requested versions.');
if(!asar.extractFile(path(base),'target.json').equals(asar.extractFile(path(next),'target.json')))
 throw Error('The DEV target changed. Use the full installer.');
const archive=await readFile(path(next));
if(!archive.length||archive.length>patchMaxBytes)throw Error('The patch is too large. Use the full installer.');
const key=await devPatchKey(),publicKey=devPatchPublicKey(key);
if(await readFile(join(base.app,'resources','office-patch-public.pem'),'utf8')!==publicKey)
 throw Error('The base installer does not trust this DEV signing key.');
const filename=patchName(version);
const payload=Buffer.from(JSON.stringify({format:1,product:'tcf-connect-data-service',channel:'dev-office',
 fromVersion,version,runtime:next.runtime,archive:filename,sha256:sha256(archive),bytes:archive.length,
 baseSha256:sha256(await readFile(path(base)))}));
const manifest={payload:payload.toString('base64'),signature:sign(null,payload,key).toString('base64')};
verifyPatch(manifest,publicKey);
const out=join(next.out,'patch-from-'+fromVersion);
for(const directory of [out,...(option? [join(devGatewayDir(),'data-service-updates')]:[])]){
 await mkdir(directory,{recursive:true});
 // Publish the manifest last, while keeping the archive available for readers of either manifest.
 const asset=join(directory,filename);
 await writeFile(asset,archive,{flag:'wx'}).catch(async error=>{
  if(error.code!=='EEXIST'||!(await readFile(asset)).equals(archive))throw error;
 });
 const temporary=join(directory,`latest-${process.pid}.tmp`);
 await writeFile(temporary,JSON.stringify(manifest),{flag:'wx'});
 await rename(temporary,join(directory,'latest.json'));
}
console.log(out);
