import {createHash, verify} from 'node:crypto';

const versionPattern=/^(0|[1-9]\d{0,4})\.(0|[1-9]\d{0,4})\.(0|[1-9]\d{0,4})$/;
const digestPattern=/^[a-f0-9]{64}$/;
export const patchMaxBytes=8*1024*1024;
export const patchRoot='/api/v1/data-service-updates/';
export const patchName=version=>`tcf-data-service-dev-${version}.asar`;
export const sha256=bytes=>createHash('sha256').update(bytes).digest('hex');
export const patchIdPattern=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
export function compareVersions(a,b){
 if(!versionPattern.test(a)||!versionPattern.test(b))throw Error('Invalid update version.');
 const left=a.split('.').map(Number),right=b.split('.').map(Number);
 return left[0]-right[0]||left[1]-right[1]||left[2]-right[2];
}
export function verifyPatch(envelope,key){
 const {payload,signature}=envelope??{};
 if(typeof payload!=='string'||payload.length>4000||typeof signature!=='string'||signature.length>100)
  throw Error('Invalid patch manifest.');
 const bytes=Buffer.from(payload,'base64');
 if(!verify(null,bytes,key,Buffer.from(signature,'base64')))throw Error('Patch signature could not be verified.');
 const patch=JSON.parse(bytes.toString('utf8'));
 if(patch?.format!==1||patch.product!=='tcf-connect-data-service'||patch.channel!=='dev-office'||
    typeof patch.version!=='string'||typeof patch.fromVersion!=='string'||compareVersions(patch.version,patch.fromVersion)<=0||
    typeof patch.runtime!=='string'||!versionPattern.test(patch.runtime)||patch.archive!==patchName(patch.version)||
    ![patch.sha256,patch.baseSha256].every(value=>typeof value==='string'&&digestPattern.test(value))||
    !Number.isSafeInteger(patch.bytes)||patch.bytes<1||patch.bytes>patchMaxBytes)throw Error('Unsupported Data Service patch.');
 return patch;
}
export function verifyPatchBytes(bytes,patch){
 if(bytes.length!==patch.bytes||sha256(bytes)!==patch.sha256)throw Error('The patch file failed its integrity check.');
}
