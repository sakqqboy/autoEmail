import {createPrivateKey,createPublicKey,generateKeyPairSync} from 'node:crypto';
import {readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';

export const devGatewayDir=()=>join(process.env.LOCALAPPDATA,'TCF Connect DEV Gateway');
export async function devPatchKey({create=false}={}){
 const file=join(devGatewayDir(),'data-service-update-private.pem');
 try{return createPrivateKey(await readFile(file));}
 catch(error){if(error.code!=='ENOENT'||!create)throw error;}
 const {privateKey}=generateKeyPairSync('ed25519');
 try{await writeFile(file,privateKey.export({type:'pkcs8',format:'pem'}),{mode:0o600,flag:'wx'});}
 catch(error){if(error.code!=='EEXIST')throw error;return createPrivateKey(await readFile(file));}
 return privateKey;
}
export const devPatchPublicKey=key=>createPublicKey(key).export({type:'spki',format:'pem'});
