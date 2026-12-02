import test from 'node:test'
import assert from 'node:assert/strict'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {tmpdir} from 'node:os'
import {readServer,validateReading} from '../src/server-collection.mjs'
const exec=promisify(execFile)
test('Windows capacity bridge compiles and reads a local fixture without office network access',{skip:process.platform!=='win32'},async()=>{
 let generated
 await readServer({id:'tcf-server',ip:'192.168.1.10'},{},'192.168.1.40',async(_binary,args)=>{generated=Buffer.from(args.at(-1),'base64').toString('utf16le');return {stdout:'{}'}})
 // Keep the native bridge intact; replace only network resolution and path.
 const bridge=generated
 const script=bridge.replaceAll('\\\\192.168.1.10\\EasyPayroll\\',tmpdir().replaceAll("'","''"))
 assert(!script.includes('GetHostAddresses'));assert(!script.includes('\\\\192.168.1.10'))
 const {stdout}=await exec('powershell.exe',['-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(script,'utf16le').toString('base64')],{windowsHide:true,timeout:15000})
 const result=validateReading(JSON.parse(stdout.replace(/^\uFEFF/,'')),'tcf-server')
 assert(result.volumes[0].totalBytes>0);assert(result.volumes[0].freeBytes>=0)
 assert.equal(result.volumes[0].usedBytes+result.volumes[0].freeBytes,result.volumes[0].totalBytes)
})
