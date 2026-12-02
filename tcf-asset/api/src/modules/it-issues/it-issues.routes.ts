import { programAllowed, requireProgram } from '../app-control/program-access.ts'
import { Router } from 'express'
import { createHash } from 'node:crypto'
import { z } from 'zod'
import { callerOf } from '../../auth/middleware.ts'
import { requestContext } from '../../common/context.ts'
import { ApiError } from '../../common/errors.ts'
import { sendData } from '../../common/http.ts'
import { parse } from '../../common/validate.ts'
import type { Client, Database } from '../../db/pool.ts'

const status = z.enum(['OPEN','IN_PROGRESS','RESOLVED','CLOSED'])
const priority = z.enum(['LOW','NORMAL','HIGH','URGENT'])
const category = z.enum(['COMPUTER','NETWORK','PRINTER','ACCOUNT','SOFTWARE','OTHER'])
const idSchema = z.coerce.number().int().positive().max(2147483647)
const createSchema = z.object({requestId:z.uuid(),subject:z.string().trim().min(1).max(160),details:z.string().trim().min(1).max(8000),category,priority}).strict()
const updateSchema = z.object({rowVersion:z.number().int().positive(),status,priority,note:z.string().trim().max(4000).default('')}).strict()
const commentSchema = z.object({requestId:z.uuid(),body:z.string().trim().min(1).max(4000)}).strict()
const columns = `i.id::int AS id, 'IT-'||i.id AS number, i.subject, i.details, i.category, i.priority, i.status,
 i.created_by::int AS "reporterId", u.display_name AS "reporterName", u.employee_code AS "reporterCode",
 i.created_at AS "createdAt", i.updated_at AS "updatedAt", i.row_version AS "rowVersion"`

interface LockedIssue { id:number; subject:string; details:string; category:string; priority:string; status:string; created_by:string; row_version:number; request_fingerprint:string }
async function lock(client:Client,id:number,userId:number,canManage:boolean):Promise<LockedIssue> {
  const row=(await client.query<LockedIssue>(`SELECT id::int,subject,details,category,priority,status,created_by,row_version FROM it_issue_cases WHERE id=$1 AND ($2::boolean OR created_by=$3) FOR UPDATE`,[id,canManage,userId])).rows[0]
  if(!row)throw ApiError.notFound('That IT case is not available.')
  return row
}

export function itIssueRoutes(db:Database):Router {
  const routes=Router()
  routes.use('/it-issues',async(_request,response,next)=>{
    response.setHeader('Cache-Control','no-store')
    const control=await db.one<{enabled:boolean}>(`SELECT enabled FROM app_controls WHERE module_id='it-issue-report'`)
    if(control?.enabled===false)throw ApiError.forbidden('IT Issue Case Report is disabled by IT.')
    next()
  })
  routes.get('/it-issues',async(request,response)=>{
    const caller=callerOf(request),canManage=caller.programAccess?programAllowed(caller,'it-issue-report',true)&&caller.department?.portalDepartment==='it':caller.department?.portalDepartment==='it'
    const query=parse(z.object({page:z.coerce.number().int().min(1).max(10000).default(1),pageSize:z.coerce.number().int().min(1).max(100).default(25),status:status.optional(),q:z.string().trim().max(120).default('')}).strict(),request.query,'query')
    const params=[canManage,caller.user.id,query.status??null,`%${query.q}%`]
    const where=`($1::boolean OR i.created_by=$2) AND ($3::text IS NULL OR i.status=$3) AND (i.subject ILIKE $4 OR i.details ILIKE $4 OR ('IT-'||i.id) ILIKE $4)`
    const total=await db.one<{total:number}>(`SELECT count(*)::int AS total FROM it_issue_cases i WHERE ${where}`,params)
    const issues=await db.query(`SELECT ${columns} FROM it_issue_cases i JOIN users u ON u.id=i.created_by WHERE ${where} ORDER BY i.updated_at DESC,i.id DESC LIMIT $5 OFFSET $6`,[...params,query.pageSize,(query.page-1)*query.pageSize])
    sendData(response,{canManage,issues,total:total?.total??0,page:query.page,pageSize:query.pageSize})
  })
  routes.get('/it-issues/:id',async(request,response)=>{
    const id=parse(idSchema,request.params.id,'path'),caller=callerOf(request),canManage=caller.programAccess?programAllowed(caller,'it-issue-report',true)&&caller.department?.portalDepartment==='it':caller.department?.portalDepartment==='it'
    const query=parse(z.object({beforeEventId:idSchema.optional()}).strict(),request.query,'query')
    const issue=await db.one(`SELECT ${columns} FROM it_issue_cases i JOIN users u ON u.id=i.created_by WHERE i.id=$1 AND ($2::boolean OR i.created_by=$3)`,[id,canManage,caller.user.id])
    if(!issue)throw ApiError.notFound('That IT case is not available.')
    const rows=await db.query(`SELECT e.id::int AS id,e.kind,e.body,e.from_status AS "fromStatus",e.to_status AS "toStatus",e.from_priority AS "fromPriority",e.to_priority AS "toPriority",e.created_at AS "createdAt",e.actor_id::int AS "actorId",u.display_name AS "actorName" FROM it_issue_events e JOIN users u ON u.id=e.actor_id WHERE e.issue_id=$1 AND ($2::bigint IS NULL OR e.id<$2) ORDER BY e.id DESC LIMIT 101`,[id,query.beforeEventId??null])
    sendData(response,{canManage,issue,events:rows.slice(0,100).reverse(),hasMoreEvents:rows.length>100})
  })
  routes.post('/it-issues',async(request,response)=>{
    const input=parse(createSchema,request.body),{caller,audit}=requestContext(db,request)
    const fingerprint=createHash('sha256').update(JSON.stringify([input.subject,input.details,input.category,input.priority])).digest('hex')
    const result=await db.transaction({...audit,userId:caller.user.id},async client=>{
      const created=(await client.query<{id:number}>(`INSERT INTO it_issue_cases(request_id,subject,details,category,priority,created_by,request_fingerprint) VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(created_by,request_id) DO NOTHING RETURNING id::int`,[input.requestId,input.subject,input.details,input.category,input.priority,caller.user.id,fingerprint])).rows[0]
      if(!created){
        const previous=(await client.query<LockedIssue>(`SELECT id::int,request_fingerprint FROM it_issue_cases WHERE created_by=$1 AND request_id=$2`,[caller.user.id,input.requestId])).rows[0]!
        if(previous.request_fingerprint!==fingerprint)throw ApiError.conflict('This case submission was already used. Refresh the case list before submitting another case.')
        return{id:previous.id}
      }
      await client.query(`INSERT INTO it_issue_events(issue_id,actor_id,kind,to_status,to_priority) VALUES($1,$2,'CREATED','OPEN',$3)`,[created.id,caller.user.id,input.priority])
      return created
    })
    sendData(response,result)
  })
  routes.put('/it-issues/:id',async(request,response)=>{
    const {caller,audit}=requestContext(db,request)
    if(caller.department?.portalDepartment!=='it')throw ApiError.forbidden('Only IT can update case status or priority.')
    const id=parse(idSchema,request.params.id,'path'),input=parse(updateSchema,request.body)
    const result=await db.transaction({...audit,userId:caller.user.id},async client=>{
      const row=await lock(client,id,caller.user.id,true)
      if(row.row_version!==input.rowVersion)throw ApiError.conflict('This case changed. Refresh it before saving your update.')
      if(row.status!==input.status&&['RESOLVED','CLOSED'].includes(input.status)&&!input.note)throw ApiError.validation('Describe the resolution before resolving or closing the case.')
      if(row.status===input.status&&row.priority===input.priority&&!input.note)return{id,rowVersion:row.row_version}
      const updated=(await client.query<{rowVersion:number}>(`UPDATE it_issue_cases SET status=$2,priority=$3,updated_at=now(),row_version=row_version+1 WHERE id=$1 RETURNING row_version AS "rowVersion"`,[id,input.status,input.priority])).rows[0]!
      await client.query(`INSERT INTO it_issue_events(issue_id,actor_id,kind,body,from_status,to_status,from_priority,to_priority) VALUES($1,$2,'UPDATED',$3,$4,$5,$6,$7)`,[id,caller.user.id,input.note,row.status,input.status,row.priority,input.priority])
      return{id,rowVersion:updated.rowVersion}
    })
    sendData(response,result)
  })
  routes.post('/it-issues/:id/comments',async(request,response)=>{
    const id=parse(idSchema,request.params.id,'path'),input=parse(commentSchema,request.body),{caller,audit}=requestContext(db,request)
    const canManage=caller.programAccess?programAllowed(caller,'it-issue-report',true)&&caller.department?.portalDepartment==='it':caller.department?.portalDepartment==='it'
    const result=await db.transaction({...audit,userId:caller.user.id},async client=>{
      await lock(client,id,caller.user.id,canManage)
      const previous=(await client.query<{body:string}>(`SELECT body FROM it_issue_events WHERE issue_id=$1 AND actor_id=$2 AND request_id=$3`,[id,caller.user.id,input.requestId])).rows[0]
      if(previous){if(previous.body!==input.body)throw ApiError.conflict('This comment was already submitted with different text. Refresh the case.');return{id}}
      await client.query(`INSERT INTO it_issue_events(issue_id,actor_id,request_id,kind,body) VALUES($1,$2,$3,'COMMENT',$4)`,[id,caller.user.id,input.requestId,input.body])
      await client.query(`UPDATE it_issue_cases SET updated_at=now(),row_version=row_version+1 WHERE id=$1`,[id])
      return{id}
    })
    sendData(response,result)
  })
  return routes
}
