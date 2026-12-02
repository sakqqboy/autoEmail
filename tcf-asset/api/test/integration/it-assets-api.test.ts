import { afterAll,beforeAll,describe,expect,it } from 'vitest'
import { freshDatabase } from '../support/db.ts'
import { person,startServer,type TestServer } from '../support/server.ts'
let server:TestServer,categoryId:number,warehouseId:number,employeeId:number,assetId:number
const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Bangkok'}).format(new Date())
const call=(path:string,method='GET',body?:unknown,token='t-it')=>server.call(`/it-assets${path}`,{token,method,...(body===undefined?{}:{body})})
beforeAll(async()=>{
 await freshDatabase();server=await startServer()
 server.directory.set([person({tcgUserId:'u-it',employeeCode:'IT-TEST',department:'IT Department'}),person({tcgUserId:'u-hr',employeeCode:'HR-TEST',department:'HR Department'})])
 await server.call('/auth/me',{token:'t-it'});await server.call('/auth/me',{token:'t-hr'})
})
afterAll(async()=>server?.close())
describe('IT asset register and stock integration',()=>{
 it('seeds two categories, permits ordinary IT and rejects HR',async()=>{
  expect((await call('','GET',undefined,'t-hr')).status).toBe(403)
  expect((await call('/options','GET',undefined,'t-hr')).status).toBe(403)
  const res=await call('/options');expect(res.status).toBe(200)
  const data=res.body.data as any
  expect(data.categories.map((x:any)=>x.name)).toEqual(['Computers','IT equipment'])
  categoryId=data.categories[0].id;warehouseId=data.warehouses[0].id;employeeId=data.employees.find((x:any)=>x.code==='HR-TEST').id
 })
 it('registers a uniquely tagged unit and receives exactly one piece into the existing ledger',async()=>{
  const body={name:'ThinkPad Test',assetTag:'IT-TEST-001',serialNo:'SERIAL-TEST-001',categoryId,warehouseId,attributes:{brand:'Lenovo',ram:'16 GB'}}
  const r=await call('','POST',body);expect(r.status,JSON.stringify(r.body)).toBe(201);assetId=(r.body.data as any).id
  const units=await server.db.query(`SELECT a.status,b.qty::float FROM asset_units a JOIN stock_balances b ON b.item_id=a.item_id WHERE a.id=$1`,[assetId]);expect(units).toEqual([{status:'IN_STOCK',qty:1}])
  const availability=await server.call('/email-provisioning/computers/availability',{token:'t-hr'})
  expect(availability.body.data).toEqual({onHand:1,reserved:0,available:1})
  expect((await call('','POST',{...body,assetTag:'IT-TEST-002'})).status).toBe(409)
  expect((await call(`/categories/${categoryId}`,'DELETE')).status).toBe(409)
 })
 it('serializes competing assignments, keeps snapshots, and deducts stock once',async()=>{
  const results=await Promise.all([call(`/${assetId}/assign`,'POST',{date:today,employeeId}),call(`/${assetId}/assign`,'POST',{date:today,employeeId})])
  expect(results.map(x=>x.status).sort()).toEqual([200,409])
  const r=await call(`/${assetId}`);const data=r.body.data as any
  expect(data.status).toBe('ISSUED');expect(data.holder.code).toBe('HR-TEST');expect(data.assignments).toHaveLength(1)
  expect((await server.call('/email-provisioning/computers/availability',{token:'t-hr'})).body.data).toEqual({onHand:0,reserved:0,available:0})
  expect((await server.db.one(`SELECT b.qty::float FROM stock_balances b JOIN asset_units a ON a.item_id=b.item_id WHERE a.id=$1`,[assetId]))?.qty).toBe(0)
  expect((await call(`/${assetId}/repair`,'POST',{date:today,note:'Screen failure',vendor:'Repair centre'})).status).toBe(409)
 })
 it('rejects retroactive movements and returns, repairs and reassigns with an intact timeline',async()=>{
  expect((await call(`/${assetId}/return`,'POST',{date:'2000-01-01'})).status).toBe(400)
  expect((await call(`/${assetId}/return`,'POST',{date:today,note:'Returned'})).status).toBe(200)
  expect((await server.call('/email-provisioning/computers/availability',{token:'t-hr'})).body.data).toEqual({onHand:1,reserved:0,available:1})
  expect((await call(`/${assetId}/return`,'POST',{date:today})).status).toBe(409)
  expect((await call(`/${assetId}/repair`,'POST',{date:today,note:'Screen failure',vendor:'Repair centre',reference:'JOB-1'})).status).toBe(200)
  expect((await call(`/${assetId}/assign`,'POST',{date:today,employeeId})).status).toBe(409)
  expect((await call(`/${assetId}/finish-repair`,'POST',{date:today,note:'Replaced display',cost:1500})).status).toBe(200)
  expect((await call(`/${assetId}/assign`,'POST',{date:today,employeeId})).status).toBe(200)
  const data=(await call(`/${assetId}`)).body.data as any
  expect(data.assignments).toHaveLength(2);expect(data.assignments[1].endDate).toBe(today)
  expect(data.repairs[0]).toMatchObject({endDate:today,cost:1500,resolution:'Replaced display'})
 })
 it('manages category order and blocks stale detail edits',async()=>{
  const r=await call('/categories','POST',{name:'Network',kind:'EQUIPMENT',color:'teal',sortOrder:3});expect(r.status).toBe(201)
  const id=(r.body.data as any).id
  expect((await call(`/categories/${id}`,'PUT',{name:'Networking',kind:'EQUIPMENT',color:'amber',sortOrder:0})).status).toBe(200)
  expect((await call(`/categories/${id}`,'DELETE')).status).toBe(200)
  const old=(await call(`/${assetId}`)).body.data as any
  const body={name:'Updated laptop',assetTag:old.assetTag,serialNo:old.serialNo,categoryId,warehouseId,attributes:old.attributes,rowVersion:old.rowVersion}
  expect((await call(`/${assetId}`,'PUT',body)).status).toBe(200)
  expect((await call(`/${assetId}`,'PUT',body)).status).toBe(409)
  expect((await call(`/${assetId}`,'PUT',{...body,rowVersion:old.rowVersion+1,attributes:{...old.attributes,macAddress:'invalid'}})).status).toBe(400)
 })
 it('refuses unauthorized writes, future dates, and changes through older movement paths while assigned',async()=>{
  expect((await call(`/${assetId}/return`,'POST',{date:today},'t-hr')).status).toBe(403)
  expect((await call(`/${assetId}/return`,'POST',{date:'2099-01-01'})).status).toBe(400)
  const user=await server.db.one(`SELECT id::int FROM users WHERE employee_code='IT-TEST'`)
  await expect(server.db.transaction({userId:user!.id},async client=>{
   await client.query(`UPDATE asset_units SET status='DISPOSED',holder_user_id=NULL,holder_department_id=NULL WHERE id=$1`,[assetId])
  })).rejects.toMatchObject({code:'VALIDATION_ERROR'})
  const data=(await call(`/${assetId}`)).body.data as any
  expect(data.status).toBe('ISSUED');expect(data.holder.code).toBe('HR-TEST')
 })
})
