import { Router } from 'express'
import { z } from 'zod'
import { requestContext, type RequestContext } from '../common/context.ts'
import { ApiError } from '../common/errors.ts'
import { parse, pathId } from '../common/validate.ts'
import { sendData } from '../common/http.ts'
import type { Database, Client } from '../db/pool.ts'
import { requireProgram } from './app-control/program-access.ts'
import { assetBody, attributes } from './it-assets/it-assets.routes.ts'
import * as assets from './it-assets/it-assets.service.ts'

const hardwareAttributes=attributes.pick({brand:true,model:true,cpu:true,ram:true,storage:true,os:true,hostname:true,ipAddress:true,macAddress:true,hardwareUuid:true})
const inventoryBody=z.object({machine:z.string().min(1).max(63),scannedAt:z.iso.datetime({offset:true}),serialNo:z.string().trim().max(100),attributes:hardwareAttributes,
  warnings:z.array(z.string().max(300)).max(20)}).strict()
const saveBody=z.object({inventory:inventoryBody,assetId:z.number().int().positive().nullable(),asset:assetBody,
  kind:z.enum(['UPDATE','CLEANUP','REPAIR','TRANSFER']),
  reason:z.enum(['NEW_DEVICE','INVENTORY','REASSIGNMENT','EMPLOYEE_LEFT','PERFORMANCE','MALWARE','OS_REINSTALL','HARDWARE_REPAIR','OTHER']),
  note:z.string().trim().max(2000),date:z.iso.date(),employeeId:z.number().int().positive().optional(),
  vendor:z.string().trim().max(160),reference:z.string().trim().max(160),operation:z.enum(['clean','setup']).nullable()}).strict()
type Inventory=z.infer<typeof inventoryBody>
type Asset=Record<string,any>
const normal=(s:unknown)=>String(s??'').trim().toLowerCase()
const useful=(s:unknown)=>!!normal(s)&&!/^(?:to be filled by o\.?e\.?m\.?|default string|system serial number|unknown|none|not specified|n\/a|[0f-]+)$/i.test(normal(s))
export function matchComputer(inventory:Inventory,records:Asset[]) {
  return records.map(asset=>{
    const matchedBy:string[]=[]
    if(useful(inventory.serialNo)&&normal(asset.serialNo)===normal(inventory.serialNo))matchedBy.push('serial number')
    if(useful(inventory.attributes.hardwareUuid)&&normal(asset.attributes.hardwareUuid)===normal(inventory.attributes.hardwareUuid))matchedBy.push('hardware UUID')
    const strong=matchedBy.length>0
    if(useful(inventory.attributes.hostname)&&normal(asset.attributes.hostname)===normal(inventory.attributes.hostname))matchedBy.push('hostname')
    if(useful(inventory.attributes.macAddress)&&normal(asset.attributes.macAddress).replaceAll('-',':')===normal(inventory.attributes.macAddress).replaceAll('-',':'))matchedBy.push('MAC address')
    return {asset,matchedBy,strong}
  }).filter(row=>row.matchedBy.length).sort((a,b)=>Number(b.strong)-Number(a.strong))
}
function access(c:RequestContext,write=false){
  if(c.caller.department?.portalDepartment!=='it')throw ApiError.forbidden('PC Setup requires IT.')
  requireProgram(c.caller,'pc-setup',write)
}
// Reuse the existing stock/asset services inside ONE outer transaction. All
// service reads and nested transaction callbacks use this same locked client.
function transactionalContext(c:RequestContext,client:Client):RequestContext {
  let pending=Promise.resolve()
  const query=(sql:string,params?:unknown[])=>{
    const result=pending.then(()=>client.query(sql,params))
    pending=result.then(()=>{},()=>{})
    return result
  }
  const db:Database={...c.db,
    query:async(sql,params)=>(await query(sql,params)).rows,
    one:async(sql,params)=>(await query(sql,params)).rows[0],
    transaction:async(_audit,work)=>work(client)}
  return {...c,db}
}
export function pcAssetRoutes(db:Database):Router {
  const routes=Router()
  routes.use('/pc-setup/computer',(_req,res,next)=>{res.setHeader('Cache-Control','no-store');next()})
  routes.post('/pc-setup/computer/inspect',async(req,res)=>{
    const c=requestContext(db,req);access(c)
    const inventory=parse(inventoryBody,req.body)
    const options=await assets.options(c,'pc-setup') as any
    options.categories=options.categories.filter((row:any)=>row.kind==='COMPUTER')
    const records=await assets.list(c,'pc-setup') as Asset[]
    const candidates=matchComputer(inventory,records)
    for(const match of candidates)match.asset=await assets.detail(c,match.asset.id,'pc-setup') as Asset
    const computers=records.filter(row=>row.categoryId===null||options.categories.some((category:any)=>category.id===row.categoryId))
    sendData(res,{inventory,options,candidates,computers})
  })
  routes.post('/pc-setup/computer/save',async(req,res)=>{
    const c=requestContext(db,req);access(c,true)
    const input=parse(saveBody,req.body)
    if(input.reason==='OTHER'&&!input.note)throw ApiError.validation('Explain the reason for this work.')
    if(input.kind==='REPAIR'&&(!input.note||!input.vendor))throw ApiError.validation('Enter the repair problem and provider.')
    if(input.kind==='TRANSFER'&&!input.employeeId)throw ApiError.validation('Choose the employee receiving this computer.')
    if(input.operation==='clean'&&input.kind==='UPDATE')throw ApiError.validation('Choose the reason for cleaning this computer.')
    if(input.kind==='CLEANUP'&&['NEW_DEVICE','INVENTORY'].includes(input.reason))throw ApiError.validation('Choose a cleanup reason.')
    for(const [detected,proposed] of [[input.inventory.serialNo,input.asset.serialNo],[input.inventory.attributes.hardwareUuid,input.asset.attributes.hardwareUuid]]){
      if(useful(detected)&&normal(detected)!==normal(proposed))throw ApiError.validation('Keep the detected hardware identity when saving this computer.')
    }
    const saved=await db.transaction({...c.audit,userId:c.caller.user.id},async client=>{
      await client.query('SELECT id FROM it_computer_stock WHERE id=1 FOR UPDATE')
      const tx=transactionalContext(c,client)
      const records=await assets.list(tx,'pc-setup') as Asset[]
      const matches=matchComputer(input.inventory,records).filter(row=>row.strong)
      if(matches.length>1)throw ApiError.conflict('Serial number and hardware UUID point to different assets. Resolve the conflicting identity in IT Assets first.')
      if(matches.length&&matches[0]!.asset.id!==input.assetId)throw ApiError.conflict('This computer already has an asset record. Review the matching record again.')
      // Also protect manually entered UUIDs when firmware did not supply one.
      if(useful(input.asset.attributes.hardwareUuid)&&records.some(row=>row.id!==input.assetId&&normal(row.attributes.hardwareUuid)===normal(input.asset.attributes.hardwareUuid)))throw ApiError.conflict('This hardware UUID is already registered.')
      const dates=(await client.query('SELECT bangkok_today()::text AS today')).rows[0]
      if(input.date>dates.today)throw ApiError.validation('The date cannot be in the future.')
      const before=input.assetId?await assets.detail(tx,input.assetId,'pc-setup') as Asset:null
      if(before?.maintenance?.some((row:any)=>row.date>input.date))throw ApiError.validation('The date must be on or after the latest PC Setup history entry.')
      if(before&&['REPAIR','DISPOSED','IN_TRANSIT'].includes(before.status)&&input.kind!=='UPDATE')throw ApiError.conflict('Finish the existing repair or stock movement before starting this work.')
      let asset=await assets.saveAsset(tx,input.assetId,input.asset,'pc-setup') as Asset
      const note=`PC Setup: ${input.reason}${input.note?' — '+input.note:''}`.slice(0,2000)
      const action={date:input.date,note,vendor:input.vendor,reference:input.reference,employeeId:input.employeeId}
      if(input.kind==='TRANSFER'||input.kind==='REPAIR'){
        if(input.kind==='TRANSFER'&&asset.holder?.employeeId===input.employeeId)throw ApiError.validation('This employee already holds the computer.')
        if(asset.status==='ISSUED')asset=await assets.act(tx,asset.id,'return',action,'pc-setup') as Asset
        asset=await assets.act(tx,asset.id,input.kind==='TRANSFER'?'assign':'repair',action,'pc-setup') as Asset
      }
      const operator=await tx.db.one('SELECT display_name FROM users WHERE id=$1',[c.caller.user.id])
      const snapshot=(value:Asset|null)=>value?{assetTag:value.assetTag,serialNo:value.serialNo,name:value.name,categoryId:value.categoryId,warehouseId:value.warehouseId,status:value.status,holder:value.holder,attributes:value.attributes,rowVersion:value.rowVersion}:null
      const row=(await client.query(`INSERT INTO it_asset_maintenance(asset_id,kind,reason,note,event_date,workstation,operation,status,employee_name,before_snapshot,after_snapshot,hardware_snapshot,created_by,operator_name)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING id::int`,[asset.id,input.kind,input.reason,input.note,input.date,input.inventory.machine,input.operation,input.operation?'PREPARED':'RECORDED',asset.holder?.name??null,JSON.stringify(snapshot(before)),JSON.stringify(snapshot(asset)),JSON.stringify(input.inventory),c.caller.user.id,operator?.display_name??'IT'])).rows[0]
      return {asset:await assets.detail(tx,asset.id,'pc-setup'),recordId:row.id}
    })
    sendData(res,saved)
  })
  routes.post('/pc-setup/computer/records/:id/status',async(req,res)=>{
    const c=requestContext(db,req);access(c,true)
    const input=parse(z.object({workstation:z.string().min(1).max(63),operation:z.enum(['clean','setup']),status:z.enum(['RUNNING','SUCCEEDED','FAILED']),result:z.string().max(500).default('')}).strict(),req.body)
    const value=await db.transaction({...c.audit,userId:c.caller.user.id},async client=>{
      const id=pathId(req.params.id)
      const record=(await client.query('SELECT * FROM it_asset_maintenance WHERE id=$1 FOR UPDATE',[id])).rows[0]
      if(!record||Number(record.created_by)!==c.caller.user.id||normal(record.workstation)!==normal(input.workstation)||record.operation!==input.operation)throw ApiError.forbidden('Review this computer and record the reason before starting.')
      const expected=input.status==='RUNNING'?'PREPARED':'RUNNING'
      if(record.status!==expected)throw ApiError.conflict('This operation has already started or ended. Review the computer for a new operation.')
      if(input.status==='RUNNING'){
        const current=await assets.detail(transactionalContext(c,client),Number(record.asset_id),'pc-setup') as Asset
        if(current.rowVersion!==record.after_snapshot.rowVersion)throw ApiError.conflict('The asset changed after review. Review the computer again.')
      }
      await client.query(`UPDATE it_asset_maintenance SET status=$2,result=$3,finished_at=CASE WHEN $2='RUNNING' THEN NULL ELSE now() END WHERE id=$1`,[id,input.status,input.result])
      return {recorded:true}
    })
    sendData(res,value)
  })
  return routes
}
