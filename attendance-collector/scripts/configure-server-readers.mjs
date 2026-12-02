// Local provisioning only, under the existing Data Service Windows account.
// The file contains key paths, never passwords/private key contents. No device I/O.
import { readFileSync, existsSync } from 'node:fs'
import { join, isAbsolute } from 'node:path'
import { ConsoleSecrets } from '../src/console-secrets.mjs'
const input=process.argv[2]
if(!input||!isAbsolute(input))throw Error('Provide the absolute path of the approved server reader configuration.')
const settings=JSON.parse(readFileSync(input,'utf8').replace(/^\uFEFF/,''))
if(!settings||typeof settings!=='object'||Array.isArray(settings)||Object.keys(settings).some(id=>!['tcf-server','tcf-nas','vpn'].includes(id)))throw Error('Only the registered internal servers are permitted.')
for(const [id,value] of Object.entries(settings)){
  if(id==='tcf-server'&&value?.transport==='cim'&&Object.keys(value).length===1)continue
  if(!value||value.transport!=='smb'||!['tcf-server','tcf-nas'].includes(id)||Object.keys(value).length!==1)throw Error('Only built-in SMB readers or the internal Windows CIM reader are supported. SSH is prohibited.')
}
const root=join(process.env.APPDATA,'TCF Attendance Collector')
if(!existsSync(join(root,'secrets.console.json')))throw Error('The existing Data Service profile was not found.')
if(existsSync(join(root,'console-worker.lock')))throw Error('Drain the Data Service before changing its protected reader configuration.')
const secrets=new ConsoleSecrets(root)
try{secrets.set('serverReaders',settings)}finally{secrets.close()}
process.stdout.write('Protected server reader configuration saved.\n')
