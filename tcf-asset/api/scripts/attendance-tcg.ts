import { fork, type ChildProcess } from 'node:child_process'
import { resolve } from 'node:path'
import { writeFileSync } from 'node:fs'
import { parseEmployees, type TcgSyncReader } from '../src/modules/workspace/tcg-sync.ts'

/** This adapter is used only by the isolated Local bootstrap, never Production. */
export function localTcgReader(): TcgSyncReader {
 let worker: ChildProcess | undefined
 let sequence=0
 const root=resolve('../../attendance-collector')
 const status=(value:object)=>writeFileSync(resolve(root,'.local/tcg-status.json'),JSON.stringify({at:new Date().toISOString(),...value}))
 return async (_localToken,options)=>{
  const ids=options?.deviceUserIds??[]
  if(!ids.length)return {roster:[],details:[],detailsUnavailable:false}
  if(!worker||!worker.connected){
   const env={...process.env};delete env.ELECTRON_RUN_AS_NODE
   worker=fork(resolve(root,'scripts/tcg-local-worker.cjs'),[],{execPath:resolve('../../app/node_modules/electron/dist/electron.exe'),execArgv:[],env,stdio:['ignore','ignore','ignore','ipc'],windowsHide:true})
  }
  const child=worker,id=++sequence
  status({state:'Reading missing TCG employees',requested:ids.length})
  try{
   const result=await new Promise<{rows:unknown;read:number;missingIndex:number;denied:number}>((accept,reject)=>{
    const finish=(error?:Error,value?:any)=>{clearTimeout(timer);child.off('message',message);child.off('exit',exit);child.off('error',exit);error?reject(error):accept(value)}
    const message=(value:any)=>{if(value?.id===id)finish(value.ok?undefined:new Error(value.error),value)}
    const exit=()=>finish(new Error('TCG Local reader stopped.'))
    const timer=setTimeout(()=>{child.kill();finish(new Error('TCG Local employee read timed out.'))},60000)
    child.on('message',message);child.once('exit',exit);child.once('error',exit)
    child.send({id,action:'read',ids},error=>{if(error)finish(new Error('TCG Local reader is unavailable.'))})
   })
   const details=parseEmployees(result.rows)
   status({state:result.denied?'Some TCG profiles are not permitted':result.missingIndex?'Some scanner IDs need a TCG identity mapping':'TCG metadata read complete',requested:ids.length,received:details.length,read:result.read,missingIndex:result.missingIndex,denied:result.denied})
   return {roster:details,details,detailsUnavailable:result.denied>0||result.missingIndex>0}
  }catch(error){status({state:(error as Error).message,requested:ids.length});throw error}
 }
}
