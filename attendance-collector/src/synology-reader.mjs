import https from 'node:https'
import http from 'node:http'
import {isIPv4} from 'node:net'
import {createHash} from 'node:crypto'
import {requestPage,dsmRedirectPorts} from './lan-management.mjs'

const allowed=new Set(['192.168.1.128','192.168.1.129','192.168.1.253'])
// TLS identity is learned only by unauthenticated discovery from the verified
// physical LAN. Subsequent credential-bearing requests require that exact pin.
export function dsmRequest({ip,source,path,fields,pin,port=5001,protocol='https:'}){
  if(!allowed.has(ip)||!isIPv4(source)||!Number.isInteger(port)||port<1||port>65535||[22,2200].includes(port)||!/^\/webapi\/[A-Za-z0-9_./-]+\.cgi$/.test(path)||path.includes('..'))throw Error('Unregistered DSM endpoint.')
  if(protocol!=='https:'&&!(protocol==='http:'&&['192.168.1.128','192.168.1.129'].includes(ip)&&port===5000))throw Error('Unregistered DSM protocol.');
  if(protocol==='https:'&&fields?.passwd&&!pin)throw Error('DSM certificate must be pinned before sign-in.')
  const body=new URLSearchParams(fields).toString()
  return new Promise((resolve,reject)=>{
    let fingerprint
    const req=(protocol==='https:'?https:http).request({hostname:ip,port,path,method:'POST',localAddress:source,agent:false,rejectUnauthorized:false,
      headers:{'Content-Type':'application/x-www-form-urlencoded','Content-Length':Buffer.byteLength(body)},signal:AbortSignal.timeout(12000)},res=>{
      if(res.statusCode!==200){res.resume();reject(Error('DSM HTTP '+res.statusCode));return}
      let size=0;const chunks=[]
      res.on('data',chunk=>{size+=chunk.length;if(size>1048576){req.destroy(Error('DSM response too large.'));return}chunks.push(chunk)})
      res.on('error',()=>reject(Error('DSM response interrupted.')))
      res.on('end',()=>{
        try{resolve({json:JSON.parse(Buffer.concat(chunks).toString('utf8')),fingerprint})}
        catch{reject(Error('DSM returned invalid JSON.'))}
      })
    })
    if(protocol==='https:')req.on('socket',socket=>socket.once('secureConnect',()=>{
      fingerprint=socket.getPeerCertificate()?.fingerprint256
      if(!/^(?:[A-F0-9]{2}:){31}[A-F0-9]{2}$/i.test(fingerprint??'')||pin&&fingerprint!==pin){req.destroy(Error('DSM certificate identity changed.'));return}
      req.end(body)
    }))
    else req.end(body)
    req.on('error',e=>reject(Error(e.message==='DSM certificate identity changed.'?e.message:'DSM '+(protocol==='https:'?'HTTPS':'HTTP')+' connection failed'+(/^[A-Z0-9_]{2,70}$/.test(e.code??'')?' ('+e.code+')':'')+'.')))
  })
}
function success(value,login=false){
  if(value?.success!==true||!value.data){
    const code=Number(value?.error?.code)
    throw Object.assign(Error(login?'DSM authentication rejected (code '+(Number.isInteger(code)?code:'unknown')+').':'DSM read rejected (code '+(Number.isInteger(code)?code:'unknown')+').'),{auth:login})
  }
  return value.data
}
function apiPath(metadata,name){
  const api=metadata[name]
  if(!api||typeof api.path!=='string'||!/^[A-Za-z0-9_./-]+\.cgi$/.test(api.path)||api.path.includes('..'))throw Error('Required DSM API unavailable: '+name)
  return '/webapi/'+api.path
}
export function volumesFromShares(data){
  if(!Array.isArray(data.shares)||data.shares.length>1000||data.total!==data.shares.length)throw Error('Incomplete DSM share list.')
  const result=new Map()
  for(const share of data.shares){
    const a=share.additional,v=a?.volume_status
    if(!v)continue
    const name=/^\/(volume\d+)\//.exec(a.real_path??'')?.[1]
    if(!name)continue // Remote mounts are not local physical volumes.
    const totalBytes=Number(v.totalspace),freeBytes=Number(v.freespace)
    if(!Number.isSafeInteger(totalBytes)||!Number.isSafeInteger(freeBytes)||totalBytes<=0||freeBytes<0||freeBytes>totalBytes)throw Error('Invalid DSM volume capacity.')
    if(!result.has(name))result.set(name,{name:'/'+name,totalBytes,freeBytes,usedBytes:totalBytes-freeBytes})
  }
  if(!result.size)throw Error('DSM returned no readable local volume capacity.')
  return [...result.values()].sort((a,b)=>a.name.localeCompare(b.name))
}
async function managementPort(ip,source){
  if(ip!=='192.168.1.253')return 5001
  const page=await requestPage('http://192.168.1.253/',source),ports=dsmRedirectPorts(page.body)
  // A fixed custom-port redirect need not expose its protocol variable. Verify
  // TLS and unauthenticated API metadata at that exact advertised port before
  // any account is sent; never scan ports or fall back to clear-text sign-in.
  if(!ports?.https&&!ports?.http)throw Error('DSM management port is not advertised by the configured web page.')
  return ports.https??ports.http
}
export function synologyReader({loadPins,savePins,loadRejected=()=>({}),saveRejected=()=>{},request=dsmRequest,portFor=managementPort,now=Date.now}){
  const sessions=new Map()
  async function read(ip,settings,source){
    const expected=ip==='192.168.1.253'?'tcfadmin':'administrator'
    if(!allowed.has(ip)||settings?.username!==expected||typeof settings.password!=='string'||!settings.password)throw Error('Approved DSM account is not configured.')
    const identity=createHash('sha256').update(settings.username+'\0'+settings.password).digest('hex')
    if(settings.webUrl&&(!['192.168.1.128','192.168.1.129'].includes(ip)||settings.webUrl!==`http://${ip}:5000/`))throw Error('Unregistered DSM web entry.');
    const protocol=settings.webUrl?'http:':'https:',rejectionKey=settings.webUrl??ip;
    const rejected=loadRejected()?.[rejectionKey]
    if(rejected?.identity===identity)throw Object.assign(Error(rejected.message),{auth:true})
    let session=sessions.get(ip),pins=loadPins()??{}
    if(!session||session.identity!==identity||session.source!==source||session.protocol!==protocol||session.expires<now()){
      const port=protocol==='http:'?5000:await portFor(ip,source),pinKey=ip+':'+port,pin=pins[pinKey]??(port===5001?pins[ip]:undefined)
      const info=await request({ip,source,port,protocol,path:'/webapi/query.cgi',fields:{api:'SYNO.API.Info',version:'1',method:'query',query:'SYNO.API.Auth,SYNO.FileStation.List'},pin})
      const metadata=success(info.json),authPath=apiPath(metadata,'SYNO.API.Auth'),listPath=apiPath(metadata,'SYNO.FileStation.List')
      if(protocol==='https:'&&!pins[pinKey]){pins={...pins,[pinKey]:info.fingerprint};savePins(pins)}
      let login
      try{login=success((await request({ip,source,port,protocol,path:authPath,pin:pins[pinKey],fields:{api:'SYNO.API.Auth',version:String(Math.min(6,metadata['SYNO.API.Auth'].maxVersion)),method:'login',account:settings.username,passwd:settings.password,session:'FileStation',format:'sid'}})).json,true)}
      catch(e){if(e.auth&&protocol==='http:')e.message=e.message.replace('DSM authentication','DSM HTTP 5000 authentication');if(e.auth)saveRejected({...loadRejected(),[rejectionKey]:{identity,message:e.message}});throw e}
      if(typeof login.sid!=='string'||!login.sid||login.sid.length>4096)throw Error('Invalid DSM session.')
      session={identity,source,sid:login.sid,listPath,port,protocol,pin:pins[pinKey],expires:now()+15*60000};sessions.set(ip,session)
    }
    const response=await request({ip,source,port:session.port,protocol:session.protocol,path:session.listPath,pin:session.pin,fields:{api:'SYNO.FileStation.List',version:'2',method:'list_share',additional:JSON.stringify(['real_path','volume_status']),limit:'1000',_sid:session.sid}})
    if(response.json?.success===false&&[106,107,119].includes(response.json?.error?.code)){sessions.delete(ip);throw Error('DSM session expired; next collection will renew it.')}
    return volumesFromShares(success(response.json))
  }
  return async(server,settings,source)=>{
    if(settings?.webUrl&&(server.id!=='tcf-nas'||settings.webUrl!=='http://192.168.1.128:5000/'))throw Error('Unregistered DSM web entry.');
    const ips=settings?.webUrl?(settings.addresses??['192.168.1.128']):server.id==='tcf-nas'?(settings.addresses??[server.ip]):[server.ip]
    if(!ips.length||ips.length>2||ips.some(ip=>!allowed.has(ip)||(server.id==='tcf-nas')===(ip==='192.168.1.253')))throw Error('Unregistered DSM target.')
    let volumes
    const outcomes=[]
    for(const ip of ips){
      let rows
      try{
        rows=await read(ip,settings.webUrl?{...settings,webUrl:`http://${ip}:5000/`}:settings,source)
      }catch(e){
        if(!settings.webUrl)throw e
        const code=/authentication rejected \(code (\d+)\)/.exec(e.message??'')?.[1]
        const http=/^DSM HTTP (\d+)$/.exec(e.message??'')?.[1]
        outcomes.push({ip,status:code?'auth'+code:http?'http'+http:'unavailable'})
        continue
      }
      if(volumes&&JSON.stringify(volumes.map(({name,totalBytes})=>({name,totalBytes})))!==JSON.stringify(rows.map(({name,totalBytes})=>({name,totalBytes}))))throw Error('NAS interfaces report different volume identities.')
      volumes??=rows
      outcomes.push({ip,status:'OK'})
    }
    const sources=outcomes.filter(outcome=>outcome.status==='OK')
    const warning=sources.length===ips.length?null:
      'NAS HTTP 5000: '+outcomes.map(({ip,status})=>'.'+ip.split('.').at(-1)+'='+status).join('; ')+'.'
    if(!volumes)throw Object.assign(Error(warning),{auth:outcomes.every(o=>o.status.startsWith('auth'))})
    const hostname=sources.map(({ip})=>settings.webUrl?`http://${ip}:5000/`:ip).join(' / ')
    return {hostname,volumes,vpn:null,...(warning?{warning}:{})}
  }
}
