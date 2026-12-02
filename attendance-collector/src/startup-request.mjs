import {join} from 'node:path';
import {mkdirSync,writeFileSync,renameSync} from 'node:fs';
export function requestId(args){const value=args.find(a=>a.startsWith('--connect-request='))?.slice('--connect-request='.length);return /^[a-f0-9-]{36}$/.test(value??'')?value:null;}
export function writeResult(root,id,value){
 if(requestId(['--connect-request='+id])!==id)throw new Error('Invalid startup request.');
 const folder=join(root,'startup');mkdirSync(folder,{recursive:true});
 const file=join(folder,id+'.json'),temp=file+'.tmp';
 writeFileSync(temp,JSON.stringify({protocol:1,requestId:id,checkedAt:new Date().toISOString(),...value}));renameSync(temp,file);
}
