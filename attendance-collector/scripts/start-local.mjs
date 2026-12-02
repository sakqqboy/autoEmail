await import('./build-network.mjs');
import {fork,spawn} from 'node:child_process';import {fileURLToPath} from 'node:url';import {resolve,join} from 'node:path';import {mkdirSync,openSync} from 'node:fs';
const root=fileURLToPath(new URL('../',import.meta.url)),api=resolve(root,'../tcf-asset/api');
const simulation=process.argv.includes('--simulate');
if(!simulation){
 const env={...process.env};delete env.ELECTRON_RUN_AS_NODE;
 const child=spawn(resolve(root,'../app/node_modules/electron/dist/electron.exe'),[root,'--live'],{cwd:root,env,stdio:'inherit',windowsHide:true});
 child.once('error',()=>{console.error('Collector could not start.');process.exitCode=1;});
 await new Promise(done=>child.once('exit',done));
}else{
const logRoot=join(root,'.local');mkdirSync(logRoot,{recursive:true});
const log=openSync(join(logRoot,'api.log'),'a');
const server=fork(join(api,'scripts/attendance-local.ts'),simulation?['--simulate']:[],{cwd:api,execArgv:['--env-file=.env.local'],stdio:['ignore',log,log,'ipc'],windowsHide:true});
let gui;
const deadline=setTimeout(()=>{console.error('Local API did not start. See attendance-collector/.local/api.log');server.kill();process.exitCode=1;},60000);
server.once('error',error=>{clearTimeout(deadline);console.error(error.message);process.exitCode=1;});
server.on('message',message=>{
 if(!message?.ready)return;clearTimeout(deadline);
 const env={...process.env,TCF_COLLECTOR_LOCAL_API:message.base,TCF_COLLECTOR_LOCAL_TOKEN:message.token};delete env.ELECTRON_RUN_AS_NODE;
 gui=spawn(resolve(root,'../app/node_modules/electron/dist/electron.exe'),[root,'--local',...(simulation?[]:['--scanner-real'])],{cwd:root,env,stdio:'ignore',windowsHide:false});
 gui.once('exit',()=>server.disconnect());gui.once('error',error=>{console.error(error.message);server.disconnect();});
 console.log('TCF Attendance Collector Local is ready. Database: '+message.database);
});
server.once('exit',code=>{clearTimeout(deadline);if(!gui&&code)console.error('Local API failed. See attendance-collector/.local/api.log');if(gui)gui.kill();process.exitCode=code??0;});
}
