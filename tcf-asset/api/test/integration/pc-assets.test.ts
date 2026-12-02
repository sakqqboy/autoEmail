import { beforeAll,afterAll,it,expect } from 'vitest'
import { freshDatabase } from '../support/db.ts'
import { person,startServer,type TestServer } from '../support/server.ts'
let server:TestServer,options:any,asset:any,recordId:number
const date=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Bangkok'}).format(new Date())
const inventory={machine:'TEST-PC',scannedAt:new Date().toISOString(),serialNo:'PC-ASSET-001',attributes:{hardwareUuid:'00112233-4455-6677-8899-AABBCCDDEEFF',brand:'Test',model:'Computer',cpu:'Test CPU',ram:'16 GB',storage:'512 GB',os:'Windows',hostname:'TEST-PC',ipAddress:'192.168.1.25',macAddress:'00:11:22:33:44:55'},warnings:[]}
const call=(path:string,body:unknown,token='t-it')=>server.call('/pc-setup/computer/'+path,{token,method:'POST',body})
const input=(extra:Record<string,unknown>={})=>({inventory,assetId:asset?.id??null,asset:asset?{name:asset.name,assetTag:asset.assetTag,serialNo:asset.serialNo,categoryId:asset.categoryId,warehouseId:asset.warehouseId,attributes:asset.attributes,rowVersion:asset.rowVersion}:{name:'Fixture computer',assetTag:'PC-TEST-001',serialNo:inventory.serialNo,categoryId:options.categories[0].id,warehouseId:options.warehouses[0].id,attributes:{...inventory.attributes,purchaseCost:24000,supplier:'Fixture vendor',invoice:'INVOICE-1'}},kind:'UPDATE',reason:'INVENTORY',note:'Checked all fields',date,vendor:'',reference:'',operation:null,...extra})
beforeAll(async()=>{
  await freshDatabase();server=await startServer()
  server.directory.set([person({tcgUserId:'u-it',employeeCode:'IT-PC',department:'IT Department'}),person({tcgUserId:'u-hr',employeeCode:'HR-PC',department:'HR Department'}),person({tcgUserId:'u-hr2',employeeCode:'HR-PC-2',department:'HR Department'})])
  for(const token of ['t-it','t-hr','t-hr2'])await server.call('/auth/me',{token})
})
afterAll(async()=>server?.close())
it('authorizes PC Setup independently of asset-it while refusing other departments',async()=>{
  expect((await call('inspect',inventory,'t-hr')).status).toBe(403)
  await server.db.transaction({userId:null},client=>client.query("UPDATE department_program_access SET level='none',revision=revision+1 WHERE department='it' AND module_id='asset-it'"))
  expect((await server.call('/it-assets/options',{token:'t-it'})).status).toBe(403)
  const result=await call('inspect',inventory);expect(result.status,JSON.stringify(result.body)).toBe(200)
  expect((result.body.data as any).inventory.attributes).not.toHaveProperty('condition')
  options=(result.body.data as any).options
  expect(options.canManage).toBe(true);expect(options.categories.every((c:any)=>c.kind==='COMPUTER')).toBe(true)
  expect(options.employees.map((p:any)=>p.code)).toContain('HR-PC-2')
})
it('registers one computer atomically, preserving every purchase field and recording its snapshot',async()=>{
  const result=await call('save',input());expect(result.status,JSON.stringify(result.body)).toBe(200)
  asset=(result.body.data as any).asset
  expect(asset.attributes).toMatchObject({purchaseCost:24000,supplier:'Fixture vendor',invoice:'INVOICE-1',hardwareUuid:inventory.attributes.hardwareUuid})
  expect(asset.maintenance[0]).toMatchObject({kind:'UPDATE',status:'RECORDED',before:null,reason:'INVENTORY'})
  expect((await server.db.one('SELECT b.qty::float FROM stock_balances b JOIN asset_units a ON a.item_id=b.item_id WHERE a.id=$1',[asset.id]))?.qty).toBe(1)
  const review=await call('inspect',{...inventory,serialNo:inventory.serialNo.toLowerCase()})
  expect((review.body.data as any).candidates[0]).toMatchObject({strong:true,matchedBy:['serial number','hardware UUID','hostname','MAC address']})
  expect((await call('save',input({assetId:null,asset:{...input().asset,assetTag:'PC-TEST-DUP'}}))).status).toBe(409)
})
it('updates details and records cleanup preparation without inventing a successful cleanup',async()=>{
  const request=input({kind:'CLEANUP',reason:'PERFORMANCE',operation:'clean',asset:{...input().asset,attributes:{...asset.attributes,ram:'32 GB'}}})
  const result=await call('save',request);expect(result.status,JSON.stringify(result.body)).toBe(200)
  asset=(result.body.data as any).asset;recordId=(result.body.data as any).recordId
  expect(asset.maintenance[0]).toMatchObject({status:'PREPARED',reason:'PERFORMANCE',before:{attributes:{ram:'16 GB'}},after:{attributes:{ram:'32 GB'}}})
  expect((await call('save',request)).status).toBe(409)
  expect((await call(`records/${recordId}/status`,{workstation:'OTHER-PC',operation:'clean',status:'RUNNING'})).status).toBe(403)
  expect((await call(`records/${recordId}/status`,{workstation:'TEST-PC',operation:'clean',status:'SUCCEEDED'})).status).toBe(409)
  expect((await call(`records/${recordId}/status`,{workstation:'TEST-PC',operation:'clean',status:'RUNNING'})).status).toBe(200)
  expect((await call(`records/${recordId}/status`,{workstation:'TEST-PC',operation:'clean',status:'RUNNING'})).status).toBe(409)
  expect((await call(`records/${recordId}/status`,{workstation:'TEST-PC',operation:'clean',status:'FAILED',result:'Fixture cancellation before deletion'})).status).toBe(200)
  expect((await call(`records/${recordId}/status`,{workstation:'TEST-PC',operation:'clean',status:'SUCCEEDED'})).status).toBe(409)
})
it('transfers between employees using return and issue in one transaction and keeps the reason',async()=>{
  for(const code of ['HR-PC','HR-PC-2']){
    const result=await call('save',input({kind:'TRANSFER',reason:'REASSIGNMENT',employeeId:options.employees.find((p:any)=>p.code===code).id}))
    expect(result.status,JSON.stringify(result.body)).toBe(200);asset=(result.body.data as any).asset
    expect(asset.holder.code).toBe(code)
  }
  expect(asset.assignments).toHaveLength(2)
  expect(asset.assignments[1]).toMatchObject({endDate:date,returnNote:'PC Setup: REASSIGNMENT — Checked all fields'})
  expect((await server.db.one('SELECT b.qty::float FROM stock_balances b JOIN asset_units a ON a.item_id=b.item_id WHERE a.id=$1',[asset.id]))?.qty).toBe(0)
  const count=asset.maintenance.length
  const failed=await call('save',input({kind:'TRANSFER',reason:'REASSIGNMENT',employeeId:999999}))
  expect(failed.status).toBe(400)
  const current=(await call('inspect',inventory)).body.data as any
  expect(current.candidates[0].asset).toMatchObject({rowVersion:asset.rowVersion,holder:asset.holder})
  expect(current.candidates[0].asset.maintenance).toHaveLength(count)
})
it('requires a reason and repair provider, then records the repair in the original repair timeline',async()=>{
  expect((await call('save',input({reason:''}))).status).toBe(400)
  expect((await call('save',input({reason:'OTHER',note:''}))).status).toBe(400)
  expect((await call('save',input({kind:'REPAIR',reason:'HARDWARE_REPAIR'}))).status).toBe(400)
  const result=await call('save',input({kind:'REPAIR',reason:'HARDWARE_REPAIR',note:'Broken display',vendor:'Test repair centre',reference:'TEST-JOB'}))
  expect(result.status,JSON.stringify(result.body)).toBe(200);asset=(result.body.data as any).asset
  expect(asset.status).toBe('REPAIR');expect(asset.holder).toBeNull()
  expect(asset.repairs[0]).toMatchObject({vendor:'Test repair centre',reference:'TEST-JOB',issue:'PC Setup: HARDWARE_REPAIR — Broken display'})
})
it('blocks identity alteration, future dates and changes to historical facts',async()=>{
  expect((await call('save',input({asset:{...input().asset,serialNo:'WRONG'}}))).status).toBe(400)
  expect((await call('save',input({date:'2099-01-01'}))).status).toBe(400)
  await expect(server.db.transaction({userId:null},client=>client.query("UPDATE it_asset_maintenance SET reason='OTHER' WHERE id=$1",[recordId]))).rejects.toBeTruthy()
  await expect(server.db.transaction({userId:null},client=>client.query('DELETE FROM it_asset_maintenance WHERE id=$1',[recordId]))).rejects.toBeTruthy()
})
it('rejects a prepared operation when another edit changed the reviewed asset',async()=>{
  const first=await call('save',input({operation:'setup'}));expect(first.status,JSON.stringify(first.body)).toBe(200)
  asset=(first.body.data as any).asset
  const prepared=(first.body.data as any).recordId
  const second=await call('save',input());expect(second.status).toBe(200);asset=(second.body.data as any).asset
  expect((await call(`records/${prepared}/status`,{workstation:'TEST-PC',operation:'setup',status:'RUNNING'})).status).toBe(409)
})
it('prevents conflicting identifiers and distinguishes weak hostname-only matches',async()=>{
  const otherInventory={...inventory,serialNo:'PC-ASSET-002',attributes:{...inventory.attributes,hardwareUuid:'11112233-4455-6677-8899-AABBCCDDEEFF',hostname:'OTHER-PC',macAddress:'00:11:22:33:44:66'}}
  const result=await call('save',input({inventory:otherInventory,assetId:null,asset:{...input().asset,assetTag:'PC-TEST-002',serialNo:otherInventory.serialNo,attributes:otherInventory.attributes,rowVersion:undefined}}))
  expect(result.status,JSON.stringify(result.body)).toBe(200)
  const conflict={...inventory,attributes:{...inventory.attributes,hardwareUuid:otherInventory.attributes.hardwareUuid}}
  const review=await call('inspect',conflict)
  expect((review.body.data as any).candidates.filter((c:any)=>c.strong)).toHaveLength(2)
  expect((await call('save',input({inventory:conflict,asset:{...input().asset,attributes:conflict.attributes}}))).status).toBe(409)
  const weak=await call('inspect',{...inventory,serialNo:'',attributes:{hostname:'TEST-PC'}})
  expect((weak.body.data as any).candidates[0]).toMatchObject({strong:false,matchedBy:['hostname']})
  expect((weak.body.data as any).computers.length).toBeGreaterThanOrEqual(2)
})
it('allows view-only inventory reads and denies save, start and non-IT access even with a grant',async()=>{
  await server.db.transaction({userId:null},async client=>{
    await client.query("UPDATE department_program_access SET level='view',revision=revision+1 WHERE department='it' AND module_id='pc-setup'")
  })
  const review=await call('inspect',inventory);expect(review.status,JSON.stringify(review.body)).toBe(200)
  expect((review.body.data as any).options.canManage).toBe(false)
  expect((await call('save',input())).status).toBe(403)
  expect((await call(`records/${recordId}/status`,{workstation:'TEST-PC',operation:'clean',status:'RUNNING'})).status).toBe(403)
})
