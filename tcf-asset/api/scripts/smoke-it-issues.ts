/** Installed desktop workflow against an isolated TEST database only. */
import { createServer } from 'node:http'
import { spawn } from 'node:child_process'
import { resolve } from 'node:path'
import { freshDatabase } from '../test/support/db.ts'
import { person,startServer } from '../test/support/server.ts'

await freshDatabase()
const server=await startServer()
server.directory.set([
  person({tcgUserId:'u-issue-smoke-hr',employeeCode:'TH9981',displayName:'HR Reporter',department:'HR Department'}),
  person({tcgUserId:'u-issue-smoke-it',employeeCode:'TH9982',displayName:'IT Support',department:'IT Department'})
])
const proxy=createServer(async(request,response)=>{
  const chunks:Buffer[]=[];for await(const chunk of request)chunks.push(Buffer.from(chunk))
  if(request.url==='/api/auth/login'){
    const input=JSON.parse(Buffer.concat(chunks).toString()),it=input.username==='ISSUE-IT',suffix=it?'it':'hr'
    response.setHeader('Content-Type','application/json')
    response.end(JSON.stringify({token:`t-issue-smoke-${suffix}`,user:{id:`u-issue-smoke-${suffix}`,eid:it?'TH9982':'TH9981',name:it?'IT Support':'HR Reporter',department:it?'IT':'HR',role:'Staff',designation:'Staff',status:'Active',email:`${suffix}@example.invalid`}}));return
  }
  if(request.url?.startsWith('/api/v1/')){
    try{
      const headers=Object.fromEntries(Object.entries(request.headers).flatMap(([name,value])=>typeof value==='string'&&!['host','connection','content-length'].includes(name)?[[name,value]]:[]))
      const upstream=await fetch(`${server.url}${request.url}`,{method:request.method!,headers,...(chunks.length?{body:Buffer.concat(chunks)}:{})})
      response.writeHead(upstream.status,Object.fromEntries([...upstream.headers].filter(([key])=>!['transfer-encoding','content-encoding','content-length'].includes(key))))
      response.end(Buffer.from(await upstream.arrayBuffer()))
    }catch{response.writeHead(502).end()}
    return
  }
  response.writeHead(404).end()
})
await new Promise<void>(done=>proxy.listen(0,'127.0.0.1',done))
const base=`http://127.0.0.1:${(proxy.address() as {port:number}).port}`
try{
  const env:NodeJS.ProcessEnv={...process.env,TCF_CONNECT_LOCAL_PROFILE:'1',TCG_WORKSPACE_API_URL:base,TCF_CONNECT_API_URL:`${base}/api/v1`}
  delete env.ELECTRON_RUN_AS_NODE
  const child=spawn(resolve('../../app/node_modules/electron/dist/electron.exe'),[resolve('../../app/scripts/smoke-it-issues.cjs')],{cwd:resolve('../../app'),env,windowsHide:true,stdio:'inherit'})
  process.exitCode=await new Promise<number>(done=>child.once('exit',code=>done(code??1)))
}finally{
  await new Promise<void>(done=>proxy.close(()=>done()))
  await server.close()
}
