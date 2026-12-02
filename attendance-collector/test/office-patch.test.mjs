import {generateKeyPairSync,sign} from 'node:crypto';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createServer} from 'node:http';
import {gatewayHandler} from '../scripts/dev-gateway.mjs';
import {patchName,patchRoot,sha256,verifyPatch,verifyPatchBytes} from '../src/patch-format.mjs';

const {publicKey,privateKey}=generateKeyPairSync('ed25519');
const archive=Buffer.from('test asar bytes');
function signed(overrides={}){
 const release={format:1,product:'tcf-connect-data-service',channel:'dev-office',fromVersion:'1.5.2',version:'1.5.3',
  runtime:'35.7.5',archive:patchName('1.5.3'),baseSha256:sha256('previous'),sha256:sha256(archive),bytes:archive.length,...overrides};
 const payload=Buffer.from(JSON.stringify(release));
 return {payload:payload.toString('base64'),signature:sign(null,payload,privateKey).toString('base64')};
}

test('accepts only a signed forward patch for the Data Service DEV product and exact archive',()=>{
 const patch=verifyPatch(signed(),publicKey);
 verifyPatchBytes(archive,patch);
 assert.throws(()=>verifyPatchBytes(Buffer.from('changed'),patch),/integrity/);
 assert.throws(()=>verifyPatch({...signed(),payload:'aW52YWxpZA=='},publicKey),/signature/);
 assert.throws(()=>verifyPatch(signed({product:'tcf-connect'}),publicKey),/Unsupported/);
 assert.throws(()=>verifyPatch(signed({archive:'../app.asar'}),publicKey),/Unsupported/);
 assert.throws(()=>verifyPatch(signed({version:'1.5.0',archive:patchName('1.5.0')}),publicKey),/Unsupported/);
});

test('the DEV gateway serves only the manifest and versioned patch archive on the dedicated route',async()=>{
 const folder=await mkdtemp(join(tmpdir(),'tcf-patch-gateway-'));
 const gateway=createServer(gatewayHandler(0,folder));
 await new Promise(done=>gateway.listen(0,'127.0.0.1',done));
 const url='http://127.0.0.1:'+gateway.address().port+patchRoot;
 try{
  assert.equal((await fetch(url+'latest.json')).status,404);
  await writeFile(join(folder,'latest.json'),JSON.stringify(signed()));
  await writeFile(join(folder,patchName('1.5.3')),archive);
  const patch=verifyPatch(await (await fetch(url+'latest.json')).json(),publicKey);
  verifyPatchBytes(Buffer.from(await (await fetch(url+patch.archive)).arrayBuffer()),patch);
  assert.equal((await fetch(url+'latest.json',{method:'POST'})).status,404);
  assert.equal((await fetch(url+'%2e%2e%2fclient.json')).status,404);
 }finally{gateway.closeAllConnections();await new Promise(done=>gateway.close(done));}
});
