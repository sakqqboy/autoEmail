import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { freshDatabase } from '../support/db.ts'
import { person, startServer, type TestServer } from '../support/server.ts'
let server: TestServer
beforeAll(async () => {
  await freshDatabase(); server = await startServer()
  server.directory.set([
    person({tcgUserId:'u-policy-it',department:'IT Department'}),
    person({tcgUserId:'u-policy-hr',department:'HR Department'}),
    person({tcgUserId:'u-policy-admin',employeeCode:'TH5002',department:'HR Department'}),
    person({tcgUserId:'u-policy-audit',department:'Financial Audit'}),
    person({tcgUserId:'u-policy-audit-alias',department:'Audit Department'})
  ],'u-policy-it')
})
afterAll(async () => { await server?.close() })
async function set(moduleId: string, level: string, department = 'hr') {
  const current = (await server.call('/app-control',{token:'t-policy-it'})).body.data as any
  const group=current.catalog.find((r:any)=>r.moduleId===moduleId)
  if(group.scope==='department'&&group.ownerDepartment!==department) {
    expect((await server.call(`/app-control/catalog/${moduleId}`,{token:'t-policy-it',method:'PUT',body:{scope:'public',ownerDepartment:group.ownerDepartment,revision:group.revision}})).status).toBe(200)
  }
  const row = current.matrix.find((r:any)=>r.department===department&&r.moduleId===moduleId)
  return server.call(`/app-control/departments/${department}/${moduleId}`,{token:'t-policy-it',method:'PUT',body:{level,revision:row.revision}})
}
describe('IT department program policy',()=>{
  it('reuses Audit identity, preserves stock classification and lets IT grant both levels',async()=>{
    for(const token of ['t-policy-audit','t-policy-audit-alias']) {
      const me=(await server.call('/auth/me',{token})).body.data as any
      expect(me.department).toMatchObject({code:'AUDIT',portalDepartment:'audit',ownsStock:false})
      expect(me.roles.some((row:any)=>row.role==='AUDITOR')).toBe(false)
    }
    expect((await server.call('/configuration-reminders',{token:'t-policy-audit'})).status).toBe(403)
    expect((await set('configuration-reminders','view','audit')).status).toBe(200)
    expect((await server.call('/configuration-reminders',{token:'t-policy-audit'})).status).toBe(200)
    const body={kind:'PERMANENT',programName:'Audit fixture',configurationName:'Delegated Audit setting',expiresOn:null,details:'Test only'}
    expect((await server.call('/configuration-reminders',{token:'t-policy-audit',method:'POST',body})).status).toBe(403)
    expect((await set('configuration-reminders','manage','audit')).status).toBe(200)
    expect((await server.call('/configuration-reminders',{token:'t-policy-audit',method:'POST',body})).status).toBe(201)
    expect((await set('configuration-reminders','none','audit')).status).toBe(200)
    expect((await server.call('/configuration-reminders',{token:'t-policy-audit'})).status).toBe(403)
    const announcement=await server.call('/announcements',{token:'t-policy-audit',method:'POST',body:{sourceDepartment:'audit',title:'Audit notice',body:'Review schedule',audience:['audit']}})
    expect(announcement.status).toBe(201)
    expect(announcement.body.data).toMatchObject({fromDepartment:'audit',audience:['audit']})
    expect((await server.call('/app-control/departments/audit/network-monitor',{token:'t-policy-audit',method:'PUT',body:{level:'manage',revision:1}})).status).toBe(403)
  })
  it('exposes all explicit choices only to IT; denies non-IT admins and lockout changes',async()=>{
    const current = (await server.call('/app-control',{token:'t-policy-it'})).body.data as any
    expect(current.matrix).toHaveLength(6 * (current.catalog.length - 1))
    expect(current.matrix).toContainEqual(expect.objectContaining({department:'it',moduleId:'pc-setup',level:'manage'}))
    for(const token of ['t-policy-hr','t-policy-admin']) {
      const own = (await server.call('/app-control',{token})).body.data as any
      expect(own.matrix).toEqual([]);expect(own.access['app-control']).toBe('none')
      expect((await server.call('/app-control/departments/hr/network-monitor',{token,method:'PUT',body:{level:'manage',revision:1}})).status).toBe(403)
    }
    expect((await server.call('/app-control/departments/it/app-control',{token:'t-policy-it',method:'PUT',body:{level:'none',revision:1}})).status).toBe(400)
    expect((await set('network-monitor','owner')).status).toBe(400)
  })
  it('delegates read-only access across departments and blocks every mutation verb',async()=>{
    expect((await server.call('/network-monitor',{token:'t-policy-hr'})).status).toBe(403)
    for(const module of ['network-monitor','asset-it','configuration-reminders','time-attendance','reset-email-password','new-employee-email','employee-directory','it-issue-report','attendance-mail-sender','document-mail-sender']) expect((await set(module,'view')).status).toBe(200)
    for(const path of ['/network-monitor','/it-assets','/configuration-reminders','/scanner-attendance/settings','/email-provisioning/settings']) {
      const response = await server.call(path,{token:'t-policy-hr'});expect(response.status,JSON.stringify(response.body)).toBe(200)
    }
    for(const [method,path,body] of [
      ['POST','/network-monitor/devices',{}],['PUT','/network-monitor/devices/1',{}],['POST','/network-monitor/devices/1/restart',{}],
      ['POST','/scanner-attendance/terminals/tcf/sync',{}],['DELETE','/it-assets/categories/1',{}],['POST','/it-assets',{}],
      ['POST','/configuration-reminders',{}],['PATCH','/configuration-reminders/1',{}],
      ['POST','/email-password-reset/reset',{}],['POST','/email-provisioning/requests',{}],
      ['PUT','/workspace/directory/employees/1/assignment',{}],['POST','/it-issues',{}],
      ['POST','/mail-jobs',{tool:'attendance'}],['POST','/mail-jobs',{tool:'documents'}],
      ['POST','/NETWORK-MONITOR/devices',{}]
    ] as const) {
      const response=await server.call(path,{token:'t-policy-hr',method,body});expect(response.status,path).toBe(403)
    }
  })
  it('Full access permits a real write and read-only/revocation takes effect on the same token',async()=>{
    expect((await set('configuration-reminders','manage')).status).toBe(200)
    const created=await server.call('/configuration-reminders',{token:'t-policy-hr',method:'POST',body:{kind:'PERMANENT',programName:'Policy fixture',configurationName:'Delegated setting',expiresOn:null,details:'Test only'}})
    expect(created.status,JSON.stringify(created.body)).toBe(201)
    expect((await set('configuration-reminders','none')).status).toBe(200)
    expect((await server.call('/configuration-reminders',{token:'t-policy-hr'})).status).toBe(403)
    expect((await server.call('/configuration-reminders',{token:'t-policy-admin'})).status).toBe(403)
  })
  it('rejects stale IT edits and keeps an audit trail',async()=>{
    const current=(await server.call('/app-control',{token:'t-policy-it'})).body.data as any
    const row=current.matrix.find((r:any)=>r.department==='hr'&&r.moduleId==='network-monitor')
    expect((await set('network-monitor','manage')).status).toBe(200)
    expect((await server.call('/app-control/departments/hr/network-monitor',{token:'t-policy-it',method:'PUT',body:{level:'none',revision:row.revision}})).status).toBe(409)
    expect((await server.call('/app-control',{token:'t-policy-hr'})).body.data).toMatchObject({access:{'network-monitor':'manage'}})
    const audit=await server.db.one<{level:string;actor:string}>(`SELECT a.after->>'level' AS level,u.tcg_user_id AS actor FROM audit_logs a JOIN users u ON u.id=a.user_id WHERE a.entity='department_program_access' AND a.after->>'department'='hr' AND a.after->>'module_id'='network-monitor' ORDER BY a.id DESC LIMIT 1`)
    expect(audit).toMatchObject({level:'manage',actor:'u-policy-it'})
  })
  it('filters aggregate inventory lists for an administrator without widening program access',async()=>{
    expect((await set('asset-it','none')).status).toBe(200)
    for (const path of ['/stock-documents','/count-sessions','/reports/low-stock']) {
      const response=await server.call(path,{token:'t-policy-admin'})
      expect(response.status,JSON.stringify(response.body)).toBe(200)
    }
    const warehouse=await server.db.one<{id:number}>("SELECT w.id::int FROM warehouses w JOIN departments d ON d.id=w.department_id WHERE d.portal_department='it'")
    expect((await server.call(`/stock-documents?warehouseId=${warehouse!.id}`,{token:'t-policy-admin'})).status).toBe(403)
    expect((await server.call(`/items/1/warehouse-settings/${warehouse!.id}`,{token:'t-policy-admin',method:'PUT',body:{reorderPoint:1}})).status).toBe(403)
    expect((await server.call(`/warehouses/${warehouse!.id}`,{token:'t-policy-admin',method:'PATCH',body:{name:'Unauthorized change'}})).status).toBe(403)
  })
})
