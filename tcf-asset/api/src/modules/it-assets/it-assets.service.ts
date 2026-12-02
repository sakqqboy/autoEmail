import { programAllowed, requireProgram } from '../app-control/program-access.ts'
import { isAdmin, isAuditor } from '../../auth/guard.ts'
import { ApiError } from '../../common/errors.ts'
import type { RequestContext } from '../../common/context.ts'
import type { Client } from '../../db/pool.ts'
import { postItAssetMovement } from '../stock/stock.service.ts'
import { createAssetUnit } from '../stock/stock.repository.ts'
import type { AssetInput, ActionInput } from './it-assets.routes.ts'

export type AssetScope = 'asset-it' | 'pc-setup'
function access(c:RequestContext,write=false,scope:AssetScope='asset-it'):void {
  if(scope==='pc-setup'){
    if(c.caller.department?.portalDepartment!=='it')throw ApiError.forbidden('PC Setup requires IT.')
    return requireProgram(c.caller,'pc-setup',write)
  }
  if(c.caller.programAccess)return requireProgram(c.caller,'asset-it',write)
  if(isAdmin(c.caller)||c.caller.department?.portalDepartment==='it'&&(!write||!isAuditor(c.caller)))return
  if(!write&&isAuditor(c.caller))return
  throw ApiError.forbidden('IT employees manage this asset register. Auditors have read-only access.')
}
const query=`SELECT a.id::int,a.asset_tag AS "assetTag",coalesce(a.serial_no,'') AS "serialNo",a.status,
  a.warehouse_id::int AS "warehouseId",w.name AS warehouse,coalesce(x.name,i.name_en,i.name_th) AS name,
  x.category_id::int AS "categoryId",coalesce(x.attributes,'{}') AS attributes,coalesce(x.row_version,0) AS "rowVersion",
  (SELECT jsonb_build_object('id',h.id,'employeeId',h.employee_id,'name',h.employee_name,'code',h.employee_code,'department',h.department_name,'since',h.start_date)
    FROM it_asset_assignments h WHERE h.asset_id=a.id AND h.end_date IS NULL) AS holder,
  coalesce((SELECT count(*)::int FROM it_asset_repairs r WHERE r.asset_id=a.id),0) AS "repairCount"
 FROM asset_units a JOIN items i ON i.id=a.item_id JOIN warehouses w ON w.id=a.warehouse_id
 JOIN departments d ON d.id=w.department_id LEFT JOIN it_asset_details x ON x.asset_id=a.id WHERE d.code='IT'`
export async function list(c:RequestContext,scope:AssetScope='asset-it'):Promise<unknown>{access(c,false,scope);return c.db.query(`${query} ORDER BY a.asset_tag`)}
export async function options(c:RequestContext,scope:AssetScope='asset-it'):Promise<unknown>{
  access(c,false,scope)
  const [categories,employees,warehouses]=await Promise.all([
    c.db.query(`SELECT id::int,name,kind,color,sort_order AS "sortOrder" FROM it_asset_categories WHERE is_active ORDER BY sort_order,name`),
    c.db.query(`SELECT u.id::int,u.display_name AS name,u.employee_code AS code,d.name_en AS department FROM users u JOIN departments d ON d.id=u.department_id WHERE u.is_active ORDER BY u.display_name`),
    c.db.query(`SELECT w.id::int,w.name FROM warehouses w JOIN departments d ON d.id=w.department_id WHERE w.is_active AND d.code='IT' ORDER BY w.name`)
  ])
  return {categories,employees,warehouses,canManage:c.caller.programAccess?programAllowed(c.caller,scope,true):isAdmin(c.caller)||c.caller.department?.portalDepartment==='it'&&!isAuditor(c.caller)}
}
export async function detail(c:RequestContext,id:number,scope:AssetScope='asset-it'):Promise<unknown>{
  access(c,false,scope);const asset=await c.db.one(`${query} AND a.id=$1`,[id]);if(!asset)throw ApiError.notFound('IT asset not found.')
  const [assignments,repairs,maintenance]=await Promise.all([
    c.db.query(`SELECT id::int,employee_name AS name,employee_code AS code,department_name AS department,start_date::text AS "startDate",end_date::text AS "endDate",note,return_note AS "returnNote" FROM it_asset_assignments WHERE asset_id=$1 ORDER BY start_date DESC,id DESC`,[id]),
    c.db.query(`SELECT id::int,issue,vendor,reference,start_date::text AS "startDate",end_date::text AS "endDate",resolution,cost::float FROM it_asset_repairs WHERE asset_id=$1 ORDER BY start_date DESC,id DESC`,[id])
  ,c.db.query(`SELECT id::int,kind,reason,note,event_date::text AS date,operator_name AS operator,status,operation,employee_name AS employee,result,created_at AS "createdAt",before_snapshot AS before,after_snapshot AS after FROM it_asset_maintenance WHERE asset_id=$1 ORDER BY id DESC`,[id])]);return {...asset,assignments,repairs,maintenance}
}
const transaction=<T>(c:RequestContext,work:(client:Client)=>Promise<T>):Promise<T>=>c.db.transaction({...c.audit,userId:c.caller.user.id},work)
export async function saveCategory(c:RequestContext,id:number|null,input:{name:string;kind:string;color:string;sortOrder:number}):Promise<unknown>{
  access(c,true);return transaction(c,async client=>{
    await client.query('SELECT id FROM it_computer_stock WHERE id=1 FOR UPDATE')
    const result=id===null?await client.query(`INSERT INTO it_asset_categories(name,kind,color,sort_order) VALUES($1,$2,$3,$4) RETURNING id::int`,[input.name,input.kind,input.color,input.sortOrder]):
      await client.query(`UPDATE it_asset_categories SET name=$1,kind=$2,color=$3,sort_order=$4 WHERE id=$5 AND is_active RETURNING id::int`,[input.name,input.kind,input.color,input.sortOrder,id])
    if(!result.rows[0])throw ApiError.notFound('Category not found.');return result.rows[0]
  })
}
export async function removeCategory(c:RequestContext,id:number):Promise<unknown>{
  access(c,true);return transaction(c,async client=>{
    const found=await client.query(`SELECT id FROM it_asset_categories WHERE id=$1 AND is_active FOR UPDATE`,[id]);if(!found.rows[0])throw ApiError.notFound('Category not found.')
    if((await client.query(`SELECT 1 FROM it_asset_details WHERE category_id=$1 LIMIT 1`,[id])).rowCount)throw ApiError.conflict('Move assets to another category before deleting this category.')
    await client.query(`UPDATE it_asset_categories SET is_active=false WHERE id=$1`,[id]);return {deleted:true}
  })
}
async function lockAsset(client:Client,id:number):Promise<Record<string,any>> {
  const result=await client.query(`SELECT a.*,i.base_unit_id,w.department_id,coalesce(x.row_version,0) AS row_version
   FROM asset_units a JOIN items i ON i.id=a.item_id JOIN warehouses w ON w.id=a.warehouse_id JOIN departments d ON d.id=w.department_id
   LEFT JOIN it_asset_details x ON x.asset_id=a.id WHERE a.id=$1 AND d.code='IT' FOR UPDATE OF a`,[id])
  if(!result.rows[0])throw ApiError.notFound('IT asset not found.');return result.rows[0]
}
async function mainLocation(client:Client,warehouseId:number):Promise<number>{
  const r=await client.query(`SELECT l.id::int FROM locations l JOIN warehouses w ON w.id=l.warehouse_id JOIN departments d ON d.id=w.department_id WHERE l.warehouse_id=$1 AND l.is_active AND w.is_active AND d.code='IT' ORDER BY l.sort_order,l.id LIMIT 1`,[warehouseId])
  if(!r.rows[0])throw ApiError.validation('Choose an active IT warehouse with a storage location.');return r.rows[0].id
}
async function dateCheck(client:Client,date:string,id?:number):Promise<void>{
  const r=await client.query(`SELECT $1::date > bangkok_today() AS future`,[date]);if(r.rows[0].future)throw ApiError.validation('The date cannot be in the future.')
  if(id){const history=await client.query(`SELECT max(day)::text AS latest FROM (
    SELECT coalesce(end_date,start_date) AS day FROM it_asset_assignments WHERE asset_id=$1
    UNION ALL SELECT coalesce(end_date,start_date) FROM it_asset_repairs WHERE asset_id=$1
    UNION ALL SELECT d.posting_date FROM stock_document_line_serials s JOIN stock_document_lines l ON l.id=s.line_id JOIN stock_documents d ON d.id=l.document_id WHERE s.asset_unit_id=$1 AND d.status='POSTED') h`,[id])
    if(history.rows[0].latest&&date<history.rows[0].latest)throw ApiError.validation('The date must be on or after the latest asset movement.')
  }
}
export async function saveAsset(c:RequestContext,id:number|null,input:AssetInput,scope:AssetScope='asset-it'):Promise<unknown>{
  access(c,true,scope)
  const saved=await transaction(c,async client=>{
    // Computer requests use this row as a mutex before reading availability.
    await client.query('SELECT id FROM it_computer_stock WHERE id=1 FOR UPDATE')
    const category=await client.query(`SELECT id,kind FROM it_asset_categories WHERE id=$1 AND is_active FOR SHARE`,[input.categoryId]);if(!category.rows[0])throw ApiError.validation('Choose an active category.')
    if(scope==='pc-setup'&&category.rows[0].kind!=='COMPUTER')throw ApiError.validation('Choose a computer category.')
    const locationId=await mainLocation(client,input.warehouseId)
    if(input.attributes.purchaseDate)await dateCheck(client,input.attributes.purchaseDate)
    if(input.attributes.purchaseDate&&input.attributes.warrantyUntil&&input.attributes.warrantyUntil<input.attributes.purchaseDate)throw ApiError.validation('Warranty expiry must be on or after the purchase date.')
    if(input.attributes.hardwareUuid){
      const dup=await client.query(`SELECT 1 FROM it_asset_details WHERE lower(attributes->>'hardwareUuid')=lower($1) AND ($2::bigint IS NULL OR asset_id<>$2)`,[input.attributes.hardwareUuid,id])
      if(dup.rowCount)throw ApiError.conflict('This hardware UUID is already registered.')
    }
    if(input.serialNo){await client.query(`SELECT pg_advisory_xact_lock(hashtext($1))`,[`it-serial:${input.serialNo.toLowerCase()}`]);
      const dup=await client.query(`SELECT 1 FROM asset_units WHERE lower(serial_no)=lower($1) AND ($2::bigint IS NULL OR id<>$2)`,[input.serialNo,id]);if(dup.rowCount)throw ApiError.conflict('This serial number is already registered.')}
    let assetId=id
    if(assetId===null){
      await client.query(`INSERT INTO item_categories(code,name) VALUES('IT-REGISTER','IT tracked assets') ON CONFLICT(code) DO NOTHING`)
      await client.query(`INSERT INTO units(code,name) VALUES('PCS','Piece') ON CONFLICT(code) DO NOTHING`)
      const item=(await client.query(`INSERT INTO items(code,name_en,category_id,base_unit_id,item_type) SELECT $1,$2,c.id,u.id,'ASSET' FROM item_categories c CROSS JOIN units u WHERE c.code='IT-REGISTER' AND u.code='PCS' RETURNING id::int,base_unit_id::int`,[input.assetTag,input.name])).rows[0]
      await client.query(`INSERT INTO item_units(item_id,unit_id,factor_to_base) VALUES($1,$2,1)`,[item.id,item.base_unit_id])
      assetId=await createAssetUnit(client,item.id,input.warehouseId,locationId,{assetTag:input.assetTag,serialNo:input.serialNo||null})
      const today=(await client.query(`SELECT bangkok_today()::text AS day`)).rows[0].day
      const dept=(await client.query(`SELECT department_id::int AS id FROM warehouses WHERE id=$1`,[input.warehouseId])).rows[0].id
      await postItAssetMovement(c,client,{assetId,itemId:item.id,unitId:item.base_unit_id,warehouseId:input.warehouseId,locationId,departmentId:dept,docType:'RECEIVE',date:today,remark:`Register ${input.assetTag}`})
    } else {
      const old=await lockAsset(client,assetId)
      if(input.rowVersion!==old.row_version)throw ApiError.conflict('This asset changed. Reopen it before saving.')
      if(Number(old.warehouse_id)!==input.warehouseId)throw ApiError.validation('Use a stock transfer to change the owning warehouse.')
      if(old.asset_tag!==input.assetTag)throw ApiError.validation('The asset tag is permanent once registered.')
      await client.query(`UPDATE asset_units SET serial_no=$2 WHERE id=$1`,[assetId,input.serialNo||null])
    }
    await client.query(`INSERT INTO it_asset_details(asset_id,category_id,name,attributes) VALUES($1,$2,$3,$4)
      ON CONFLICT(asset_id) DO UPDATE SET category_id=EXCLUDED.category_id,name=EXCLUDED.name,attributes=EXCLUDED.attributes,row_version=it_asset_details.row_version+1`,[assetId,input.categoryId,input.name,JSON.stringify(input.attributes)])
    await client.query(`SELECT record_audit('it_asset',$1,'SAVE_DETAILS',NULL)`,[String(assetId)])
    return assetId
  });return detail(c,saved,scope)
}
export async function act(c:RequestContext,id:number,action:'assign'|'return'|'repair'|'finish-repair',input:ActionInput,scope:AssetScope='asset-it'):Promise<unknown>{
  access(c,true,scope)
  await transaction(c,async client=>{
    await client.query('SELECT id FROM it_computer_stock WHERE id=1 FOR UPDATE')
    const asset=await lockAsset(client,id);await dateCheck(client,input.date,id)
    const locationId=asset.location_id?Number(asset.location_id):await mainLocation(client,Number(asset.warehouse_id))
    const base={assetId:id,itemId:Number(asset.item_id),unitId:Number(asset.base_unit_id),warehouseId:Number(asset.warehouse_id),locationId,departmentId:Number(asset.department_id),date:input.date,remark:`IT Asset ${action}: ${input.note}`}
    if(action==='assign'){
      if(asset.status!=='IN_STOCK')throw ApiError.conflict('Only an available asset can be assigned.')
      if(!input.employeeId)throw ApiError.validation('Choose an employee.')
      const person=(await client.query(`SELECT u.*,d.name_en AS department FROM users u JOIN departments d ON d.id=u.department_id WHERE u.id=$1 AND u.is_active`,[input.employeeId])).rows[0]
      if(!person)throw ApiError.validation('Choose an active employee with a department.')
      const issue=await postItAssetMovement(c,client,{...base,docType:'ISSUE',departmentId:Number(person.department_id)})
      await client.query(`UPDATE asset_units SET holder_user_id=$2 WHERE id=$1`,[id,input.employeeId])
      await client.query(`INSERT INTO it_asset_assignments(asset_id,employee_id,employee_name,employee_code,department_name,start_date,note,issue_document_id,issue_line_id,created_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,[id,input.employeeId,person.display_name,person.employee_code,person.department,input.date,input.note,issue.documentId,issue.lineId,c.caller.user.id])
    } else if(action==='repair'){
      if(asset.status!=='IN_STOCK')throw ApiError.conflict('Return this asset to IT before sending it for repair.')
      if(!input.note||!input.vendor)throw ApiError.validation('Enter the problem and repair provider.')
      const issue=await postItAssetMovement(c,client,{...base,docType:'ISSUE'})
      await client.query(`UPDATE asset_units SET status='REPAIR',holder_user_id=NULL,holder_department_id=NULL WHERE id=$1`,[id])
      await client.query(`INSERT INTO it_asset_repairs(asset_id,issue,vendor,reference,start_date,issue_document_id,issue_line_id,created_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,[id,input.note,input.vendor,input.reference,input.date,issue.documentId,issue.lineId,c.caller.user.id])
    } else {
      const repairing=action==='finish-repair'
      if(asset.status!==(repairing?'REPAIR':'ISSUED'))throw ApiError.conflict('The asset is no longer in the expected state.')
      const table=repairing?'it_asset_repairs':'it_asset_assignments'
      const current=(await client.query(`SELECT * FROM ${table} WHERE asset_id=$1 AND end_date IS NULL FOR UPDATE`,[id])).rows[0]
      if(!current)throw ApiError.conflict('No active record is available. Use the original stock document for legacy movements.')
      if(repairing&&(!input.note||input.cost===undefined))throw ApiError.validation('Enter the repair outcome and cost (0 for a warranty repair).')
      if(repairing)await client.query(`UPDATE it_asset_repairs SET end_date=$2,resolution=$3,cost=$4,closed_by=$5 WHERE id=$1`,[current.id,input.date,input.note,input.cost,c.caller.user.id])
      else await client.query(`UPDATE it_asset_assignments SET end_date=$2,return_note=$3,closed_by=$4 WHERE id=$1`,[current.id,input.date,input.note,c.caller.user.id])
      await postItAssetMovement(c,client,{...base,docType:'RETURN',refDocumentId:Number(current.issue_document_id),refLineId:Number(current.issue_line_id)})
      await client.query(`UPDATE asset_units SET holder_user_id=NULL,holder_department_id=NULL WHERE id=$1`,[id])
    }
    await client.query(`UPDATE it_asset_details SET row_version=row_version+1 WHERE asset_id=$1`,[id])
  });return detail(c,id,scope)
}
