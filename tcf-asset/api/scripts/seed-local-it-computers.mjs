// Local review fixture only. Uses the application's stock/history services.
// Run from api: node --env-file-if-exists=.env.local scripts/seed-local-it-computers.mjs
// Existing fixtures are verified, never reset or silently overwritten.
import assert from 'node:assert/strict'
import { createDatabase } from '../src/db/pool.ts'
import { loadDepartment, loadRoles } from '../src/auth/identity.repository.ts'
import { capabilitiesOf, roleCodesOf } from '../src/auth/permissions.ts'
import { assetBody, actionBody } from '../src/modules/it-assets/it-assets.routes.ts'
import * as assets from '../src/modules/it-assets/it-assets.service.ts'
import { getAvailability } from '../src/modules/provisioning/computers.ts'

const url = new URL(process.env.DATABASE_URL)
assert.equal(url.hostname, '127.0.0.1', 'This fixture is local only')
assert.equal(url.port, '5440', 'Use the local development database')
assert.equal(url.pathname, '/tcf_asset', 'Use the local development database')
const db = createDatabase({ databaseUrl: url.toString() })
const prefix = 'TEST-PC-'
const audit = { traceId: 'local-it-computers-demo-10', ip: '127.0.0.1', clientVersion: 'local-test-fixture' }

async function context(database) {
  const user = await database.one(`SELECT u.id::int, u.display_name AS "displayName",
    u.employee_code AS "employeeCode",u.department_id::int AS "departmentId",
    u.tcg_role AS "tcgRole",u.is_active AS "isActive"
    FROM users u JOIN departments d ON d.id=u.department_id
    WHERE d.code='IT' AND u.is_active ORDER BY u.id LIMIT 1`)
  assert.ok(user, 'An active local IT user is required')
  const department = await loadDepartment(database, user.departmentId)
  const roles = await loadRoles(database, user.id)
  return { db: database, audit, caller: { user, department, roles,
    roleCodes: roleCodesOf(roles, user.departmentId), can: capabilitiesOf(roles, user.departmentId) } }
}

async function verify(c) {
  const rows = (await assets.list(c)).filter(a => a.assetTag.startsWith(prefix))
  assert.equal(rows.length, 10)
  assert.equal(rows.filter(a => a.status === 'IN_STOCK').length, 3)
  assert.equal(rows.filter(a => a.status === 'ISSUED' && a.holder?.code.startsWith('TEST-ASSET-')).length, 7)
  const balances = await c.db.query(`SELECT a.asset_tag,a.status,coalesce(sum(b.qty),0)::int AS qty
    FROM asset_units a LEFT JOIN stock_balances b ON b.item_id=a.item_id
    WHERE a.asset_tag LIKE 'TEST-PC-%' GROUP BY a.id ORDER BY a.asset_tag`)
  for (const row of balances) assert.equal(row.qty, row.status === 'IN_STOCK' ? 1 : 0, row.asset_tag)
  const hr = await c.db.one(`SELECT u.id::int FROM users u JOIN departments d ON d.id=u.department_id
    WHERE d.code='HR' AND u.is_active ORDER BY u.id LIMIT 1`)
  assert.ok(hr, 'An active local HR user is required')
  const hrDepartment = await c.db.one(`SELECT id::int FROM departments WHERE code='HR'`)
  const availability = await getAvailability({ ...c, caller: { ...c.caller,
    user: { ...c.caller.user, id: hr.id }, roles: [], roleCodes: ['STAFF'],
    department: await loadDepartment(c.db, hrDepartment.id) } })
  assert.equal(availability.available, 3, 'HR must display three available computers')
  return { total: rows.length, availableAtIT: 3, assigned: 7, hrAvailability: availability,
    assets: rows.map(a => ({ tag: a.assetTag, status: a.status, holder: a.holder?.name ?? null })) }
}

try {
  const c = await context(db)
  const result = await db.transaction({ ...audit, userId: c.caller.user.id }, async client => {
    await client.query(`SELECT pg_advisory_xact_lock(hashtext('local-it-computers-demo-10'))`)
    // All service calls below share this transaction, including their ledger writes.
    const txDb = { query: async (sql, params) => (await client.query(sql, params)).rows,
      one: async (sql, params) => (await client.query(sql, params)).rows[0],
      transaction: async (_audit, work) => work(client),
      isReachable: async () => true, close: async () => {} }
    const tx = { ...c, db: txDb }
    const existing = await txDb.query(`SELECT id FROM asset_units WHERE asset_tag LIKE 'TEST-PC-%'`)
    if (existing.length) return { created: false, ...await verify(tx) }
    const category = await txDb.one(`SELECT id::int FROM it_asset_categories WHERE kind='COMPUTER' AND is_active ORDER BY sort_order,id LIMIT 1`)
    const warehouse = await txDb.one(`SELECT w.id::int FROM warehouses w JOIN departments d ON d.id=w.department_id WHERE d.code='IT' AND w.is_active ORDER BY w.id LIMIT 1`)
    assert.ok(category && warehouse, 'Computers category and IT warehouse must exist')
    await client.query(`SELECT id FROM it_computer_stock WHERE id=1 FOR UPDATE`)
    assert.equal((await getAvailability(tx)).available, 3, 'Review HR capacity before seeding')
    const today = (await txDb.one(`SELECT bangkok_today()::text AS day`)).day
    const people = [
      ['Narin Sample', 'ACC'], ['Pimchanok Sample', 'HR'], ['Kittipong Sample', 'LEGAL'],
      ['Siriporn Sample', 'MA'], ['Thanawat Sample', 'IT'], ['Waranya Sample', 'ACC'],
      ['Pakin Sample', 'HR']
    ]
    const employeeIds = []
    for (const [index, [name, department]] of people.entries()) {
      const suffix = String(index + 1).padStart(2, '0')
      const person = await txDb.one(`INSERT INTO users(tcg_user_id,employee_code,display_name,manual_department_id,is_active)
        SELECT $1,$2,$3,d.id,true FROM departments d WHERE d.code=$4 RETURNING id::int`,
      [`local-it-asset-demo-${suffix}`, `TEST-ASSET-${suffix}`, `[TEST ${suffix}] ${name}`, department])
      assert.ok(person)
      employeeIds.push(person.id)
    }
    const models = [
      ['Lenovo', 'ThinkPad E14', 'Intel Core i5', '16 GB', '512 GB SSD', 28500],
      ['Dell', 'Latitude 5440', 'Intel Core i5', '16 GB', '512 GB SSD', 32000],
      ['HP', 'ProBook 440', 'Intel Core i5', '16 GB', '512 GB SSD', 29500],
      ['Lenovo', 'ThinkPad T14', 'Intel Core i7', '32 GB', '1 TB SSD', 42000],
      ['Dell', 'OptiPlex 7010', 'Intel Core i5', '16 GB', '512 GB SSD', 26000],
      ['HP', 'EliteBook 840', 'Intel Core i7', '32 GB', '1 TB SSD', 45000],
      ['Lenovo', 'ThinkCentre M70', 'Intel Core i5', '16 GB', '512 GB SSD', 24500],
      ['Dell', 'Latitude 3540', 'Intel Core i5', '16 GB', '512 GB SSD', 28000],
      ['HP', 'ProDesk 400', 'Intel Core i5', '16 GB', '512 GB SSD', 23500],
      ['Lenovo', 'ThinkPad L14', 'AMD Ryzen 5', '16 GB', '512 GB SSD', 27500]
    ]
    const ids = []
    for (const [index, [brand, model, cpu, ram, storage, purchaseCost]] of models.entries()) {
      const suffix = String(index + 1).padStart(3, '0')
      const asset = await assets.saveAsset(tx, null, assetBody.parse({
        assetTag: `${prefix}${suffix}`, serialNo: `TEST-SERIAL-${suffix}`,
        name: `[TEST] ${brand} ${model}`, categoryId: category.id, warehouseId: warehouse.id,
        attributes: { brand, model, cpu, ram, storage, purchaseCost,
          condition: index < 3 ? 'NEW' : 'GOOD', purchaseDate: today,
          warrantyUntil: `${Number(today.slice(0,4)) + 3}${today.slice(4)}`,
          supplier: '[TEST] Demo IT Supplier', invoice: 'TEST-INV-2026-001',
          location: index < 3 ? `IT Store / Shelf A-${index + 1}` : 'Employee workstation',
          os: 'Windows 11 Pro', hostname: `TEST-PC-${suffix}`, ipAddress: `192.0.2.${index + 10}`,
          macAddress: `02:00:00:00:00:${(index + 1).toString(16).padStart(2,'0')}`,
          notes: 'LOCAL TEST DATA. Fictional equipment, pricing and employee custody for UI review.' }
      }))
      ids.push(asset.id)
    }
    const action = (id, name, input) => assets.act(tx, id, name, actionBody.parse({ date: today, ...input }))
    // Completed repair and a returned assignment make both history tabs reviewable.
    await action(ids[0], 'repair', { note: '[TEST] Display replacement', vendor: '[TEST] Demo Service Centre', reference: 'TEST-REPAIR-001' })
    await action(ids[0], 'finish-repair', { note: '[TEST] Replaced display and passed inspection', cost: 1800 })
    await action(ids[3], 'assign', { employeeId: employeeIds[1], note: '[TEST] Temporary loan' })
    await action(ids[3], 'return', { note: '[TEST] Loan returned to IT' })
    for (let i = 3; i < ids.length; i++) {
      await action(ids[i], 'assign', { employeeId: employeeIds[i - 3], note: '[TEST] Employee computer handover' })
    }
    return { created: true, ...await verify(tx) }
  })
  console.log(JSON.stringify(result, null, 2))
  console.log('HR currently uses its existing separate capacity counter; this fixture does not change HR requests or that counter.')
} finally {
  await db.close()
}
