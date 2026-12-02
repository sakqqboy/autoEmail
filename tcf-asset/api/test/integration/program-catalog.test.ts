import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { freshDatabase } from '../support/db.ts'
import { person, startServer, type TestServer } from '../support/server.ts'
let server: TestServer
beforeAll(async()=>{
  await freshDatabase(); server=await startServer()
  server.directory.set([
    person({tcgUserId:'u-group-it',department:'IT Department'}),
    person({tcgUserId:'u-group-hr',department:'HR Department'}),
    person({tcgUserId:'u-group-audit',department:'Financial Audit'}),
    person({tcgUserId:'u-group-admin',employeeCode:'TH5002',department:'HR Department'})
  ],'u-group-it')
})
afterAll(async()=>{await server?.close()})
const current=async()=> (await server.call('/app-control',{token:'t-group-it'})).body.data as any
async function group(moduleId:string,scope:string,ownerDepartment='hr') {
  const row=(await current()).catalog.find((r:any)=>r.moduleId===moduleId)
  return server.call(`/app-control/catalog/${moduleId}`,{token:'t-group-it',method:'PUT',body:{scope,ownerDepartment,revision:row.revision}})
}
async function assign(moduleId:string,department:string,level:string) {
  const row=(await current()).matrix.find((r:any)=>r.moduleId===moduleId&&r.department===department)
  return server.call(`/app-control/departments/${department}/${moduleId}`,{token:'t-group-it',method:'PUT',body:{level,revision:row.revision}})
}
describe('program classification and public assignments',()=>{
  it('matches every actual desktop program, including Email for New Employee; preserves initial grants',async()=>{
    const path='../../../../app/src/shared/departments.ts'
    const {MODULES}=await import(path) as {MODULES:{id:string}[]}
    const state=await current()
    expect(state.catalog.map((r:any)=>r.moduleId).sort()).toEqual(MODULES.map(m=>m.id).sort())
    expect(state.catalog).toContainEqual(expect.objectContaining({moduleId:'new-employee-email',scope:'department',ownerDepartment:'hr'}))
    expect(state.catalog).toContainEqual(expect.objectContaining({moduleId:'document-mail-sender',scope:'public'}))
    expect(state.matrix).toHaveLength(6 * (MODULES.length - 1))
    expect(state.catalog).toContainEqual(expect.objectContaining({moduleId:'pc-setup',scope:'department',ownerDepartment:'it'}))
    expect(state.matrix.every((r:any)=>r.revision===1)).toBe(true)
    expect((await server.call('/app-control',{token:'t-group-hr'})).body.data).toMatchObject({department:'hr',matrix:[],access:{'new-employee-email':'manage'}})
  })
  it('allows only IT to classify and keeps App control permanently IT-only',async()=>{
    for(const token of ['t-group-hr','t-group-admin']) expect((await server.call('/app-control/catalog/new-employee-email',{token,method:'PUT',body:{scope:'public',ownerDepartment:'hr',revision:1}})).status).toBe(403)
    expect((await group('app-control','public','it')).status).toBe(400)
    expect((await assign('new-employee-email','audit','manage')).status).toBe(400)
    expect((await server.call('/email-provisioning/settings',{token:'t-group-audit'})).status).toBe(403)
  })
  it('makes a program public without granting everyone; assignments are persisted and enforced immediately',async()=>{
    expect((await group('new-employee-email','public')).status).toBe(200)
    expect((await server.call('/email-provisioning/settings',{token:'t-group-audit'})).status).toBe(403)
    expect((await assign('new-employee-email','audit','view')).status).toBe(200)
    expect((await server.call('/email-provisioning/settings',{token:'t-group-audit'})).status).toBe(200)
    expect((await server.call('/email-provisioning/requests',{token:'t-group-audit',method:'POST',body:{}})).status).toBe(403)
    expect((await assign('new-employee-email','audit','manage')).status).toBe(200)
    expect((await server.call('/app-control',{token:'t-group-audit'})).body.data).toMatchObject({access:{'new-employee-email':'manage'}})
  })
  it('department-only reclassification revokes other departments atomically and never revives old public grants',async()=>{
    const before=(await current()).catalog.find((r:any)=>r.moduleId==='new-employee-email')
    expect((await group('new-employee-email','department','it')).status).toBe(200)
    expect((await server.call('/email-provisioning/settings',{token:'t-group-audit'})).status).toBe(403)
    expect((await server.call('/email-provisioning/settings',{token:'t-group-hr'})).status).toBe(403)
    expect((await server.call('/email-provisioning/settings',{token:'t-group-it'})).status).toBe(200)
    expect((await server.call('/app-control/catalog/new-employee-email',{token:'t-group-it',method:'PUT',body:{scope:'public',ownerDepartment:'hr',revision:before.revision}})).status).toBe(409)
    expect((await group('new-employee-email','public','it')).status).toBe(200)
    expect((await server.call('/email-provisioning/settings',{token:'t-group-audit'})).status).toBe(403)
    const audit=await server.db.one<{actor:string}>(`SELECT u.tcg_user_id AS actor FROM audit_logs a JOIN users u ON u.id=a.user_id WHERE a.entity='program_catalog' AND a.after->>'module_id'='new-employee-email' ORDER BY a.id DESC LIMIT 1`)
    expect(audit?.actor).toBe('u-group-it')
  })
  it('global disable still overrides a public assignment',async()=>{
    expect((await assign('new-employee-email','audit','manage')).status).toBe(200)
    expect((await server.call('/app-control/new-employee-email',{token:'t-group-it',method:'PUT',body:{enabled:false}})).status).toBe(200)
    expect((await server.call('/email-provisioning/settings',{token:'t-group-audit'})).status).toBe(403)
  })
  it('lets IT retain or change the owner access level without making the program public',async()=>{
    const row=(await current()).catalog.find((r:any)=>r.moduleId==='configuration-reminders')
    expect((await server.call('/app-control/catalog/configuration-reminders',{token:'t-group-it',method:'PUT',body:{scope:'department',ownerDepartment:'it',ownerAccess:'view',revision:row.revision}})).status).toBe(200)
    expect((await server.call('/configuration-reminders',{token:'t-group-it'})).status).toBe(200)
    expect((await server.call('/configuration-reminders',{token:'t-group-it',method:'POST',body:{}})).status).toBe(403)
    expect((await assign('configuration-reminders','audit','manage')).status).toBe(400)
  })
})
