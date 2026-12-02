/**
 * Master data over HTTP: departments, stores, places, categories, units,
 * items, people and roles.
 *
 * The cases worth having are the ones where the system says no: a store for a
 * department that may only request, a unit an item is counted in, a category
 * that still holds items, the last administrator, and somebody who is not an
 * administrator at all. Each of those is a rule somebody will meet on a normal
 * working day.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { freshDatabase } from '../support/db.ts'
import { person, startServer, type TestServer } from '../support/server.ts'

let server: TestServer

/** The bootstrap administrator, and a member of staff with no role at all. */
const ADMIN = 't-admin'
const STAFF = 't-staff'

beforeAll(async () => {
  await freshDatabase()
  server = await startServer()
  server.directory.set(
    [
      person({ tcgUserId: 'u-admin', employeeCode: 'TH5002', displayName: 'Surasak Nakngam', department: 'IT Department' }),
      person({ tcgUserId: 'u-staff', employeeCode: 'TH7001', displayName: 'Somchai Jaidee', department: 'HR Department' })
    ],
    'u-admin'
  )
  // Signing in is what writes the people and grants the first administrator.
  await server.call('/auth/me', { token: ADMIN })
  server.directory.set(
    [
      person({ tcgUserId: 'u-admin', employeeCode: 'TH5002', displayName: 'Surasak Nakngam', department: 'IT Department' }),
      person({ tcgUserId: 'u-staff', employeeCode: 'TH7001', displayName: 'Somchai Jaidee', department: 'HR Department' })
    ],
    'u-staff'
  )
  await server.call('/auth/me', { token: STAFF })
})

afterAll(async () => {
  await server?.close()
})

const data = <T>(body: { data?: unknown }): T => body.data as T

describe('departments', () => {
  it('lists the eight the system was seeded with, stock-owning first', async () => {
    const { body } = await server.call('/departments', { token: ADMIN })
    const departments = data<{ code: string; ownsStock: boolean; aliases: string[] }[]>(body)
    expect(departments).toHaveLength(8)
    expect(departments.filter((department) => department.ownsStock).map((department) => department.code)).toEqual([
      'ACC', 'HR', 'IT', 'LEGAL', 'MA'
    ])
    expect(departments.find((department) => department.code === 'IT')?.aliases).toEqual(['IT Department'])
  })

  it('lets an administrator add one, and refuses everybody else', async () => {
    const created = await server.call('/departments', {
      token: ADMIN,
      method: 'POST',
      body: { code: 'PR', nameEn: 'Public Relations', ownsStock: false }
    })
    expect(created.status).toBe(201)
    expect(data<{ code: string; isActive: boolean }>(created.body)).toMatchObject({ code: 'PR', isActive: true })

    const refused = await server.call('/departments', {
      token: STAFF,
      method: 'POST',
      body: { code: 'XX', nameEn: 'Nope', ownsStock: false }
    })
    expect(refused.status).toBe(403)
    expect(refused.body.error?.message).toContain('Only IT')
  })

  it('refuses a code that is not a code, naming the field', async () => {
    const { status, body } = await server.call('/departments', {
      token: ADMIN,
      method: 'POST',
      body: { code: 'lower case', nameEn: 'No', ownsStock: false }
    })
    expect(status).toBe(400)
    expect(body.error?.code).toBe('VALIDATION_ERROR')
    expect(body.error?.details?.[0]?.field).toBe('code')
  })

  it('refuses a field nobody has heard of rather than ignoring it', async () => {
    const { status, body } = await server.call('/departments', {
      token: ADMIN,
      method: 'POST',
      body: { code: 'ZZ', nameEn: 'Typo', ownsStock: false, owner: 'someone' }
    })
    expect(status).toBe(400)
    expect(body.error?.details?.[0]?.message).toContain('owner')
  })

  it('will not let a department that keeps a store say it only requests', async () => {
    const departments = data<{ id: number; code: string }[]>((await server.call('/departments', { token: ADMIN })).body)
    const it = departments.find((department) => department.code === 'IT')!
    const { status, body } = await server.call(`/departments/${it.id}`, {
      token: ADMIN,
      method: 'PATCH',
      body: { ownsStock: false }
    })
    expect(status).toBe(409)
    expect(body.error?.message).toContain('keeps a store')
  })

  it('maps another TCG Workspace name to a department, and removes the mapping again', async () => {
    const departments = data<{ id: number; code: string }[]>((await server.call('/departments', { token: ADMIN })).body)
    const accounting = departments.find((department) => department.code === 'ACC')!

    const created = await server.call('/department-aliases', {
      token: ADMIN,
      method: 'POST',
      body: { alias: 'Accounting Department', departmentId: accounting.id }
    })
    expect(created.status).toBe(201)
    const alias = data<{ id: number; department: { code: string } }>(created.body)
    expect(alias.department.code).toBe('ACC')

    const listed = await server.call('/department-aliases', { token: ADMIN })
    expect(data<unknown[]>(listed.body).length).toBe(12)

    const removed = await server.call(`/department-aliases/${alias.id}`, { token: ADMIN, method: 'DELETE' })
    expect(removed.status).toBe(204)
    expect((await server.call(`/department-aliases/${alias.id}`, { token: ADMIN, method: 'DELETE' })).status).toBe(404)
  })

  it('keeps the mapping list away from people who are not administrators or auditors', async () => {
    expect((await server.call('/department-aliases', { token: STAFF })).status).toBe(403)
  })
})

describe('stores and the places inside them', () => {
  let accountingId = 0
  let jpmId = 0

  beforeAll(async () => {
    const departments = data<{ id: number; code: string }[]>((await server.call('/departments', { token: ADMIN })).body)
    accountingId = departments.find((department) => department.code === 'ACC')!.id
    jpmId = departments.find((department) => department.code === 'JPM')!.id
  })

  it('comes with one store each for the five departments that own stock', async () => {
    const { body } = await server.call('/warehouses', { token: STAFF })
    expect(data<{ code: string }[]>(body).map((warehouse) => warehouse.code)).toEqual([
      'WH-ACC', 'WH-HR', 'WH-IT', 'WH-LEGAL', 'WH-MA'
    ])
  })

  it('refuses a store for a department that may only request', async () => {
    const { status, body } = await server.call('/warehouses', {
      token: ADMIN,
      method: 'POST',
      body: { code: 'WH-JPM', name: 'JP Management Store', departmentId: jpmId }
    })
    expect(status).toBe(400)
    expect(body.error?.message).toContain('may only request')
  })

  it('adds a store with its MAIN place already in it', async () => {
    const created = await server.call('/warehouses', {
      token: ADMIN,
      method: 'POST',
      body: { code: 'WH-ACC-2', name: 'Accounting Archive', departmentId: accountingId }
    })
    expect(created.status).toBe(201)
    const warehouse = data<{ id: number }>(created.body)

    const places = await server.call(`/warehouses/${warehouse.id}/locations`, { token: ADMIN })
    expect(data<{ code: string }[]>(places.body).map((place) => place.code)).toEqual(['MAIN'])

    const added = await server.call(`/warehouses/${warehouse.id}/locations`, {
      token: ADMIN,
      method: 'POST',
      body: { code: 'SHELF-1', name: 'Shelf 1', sortOrder: 10 }
    })
    expect(added.status).toBe(201)
    const place = data<{ id: number }>(added.body)

    const renamed = await server.call(`/locations/${place.id}`, {
      token: ADMIN,
      method: 'PATCH',
      body: { name: 'Shelf one', isActive: false }
    })
    expect(data<{ name: string; isActive: boolean }>(renamed.body)).toMatchObject({ name: 'Shelf one', isActive: false })
  })

  it('answers 404 for a store that is not there', async () => {
    expect((await server.call('/warehouses/999999', { token: ADMIN })).status).toBe(404)
  })
})

describe('the catalogue', () => {
  let categoryId = 0
  let pieceId = 0
  let boxId = 0
  let itemId = 0
  let itWarehouseId = 0

  beforeAll(async () => {
    const categories = data<{ id: number; code: string }[]>((await server.call('/item-categories', { token: ADMIN })).body)
    categoryId = categories.find((category) => category.code === 'GENERAL')!.id
    const units = data<{ id: number; code: string }[]>((await server.call('/units', { token: ADMIN })).body)
    pieceId = units.find((unit) => unit.code === 'PCS')!.id
    boxId = units.find((unit) => unit.code === 'BOX')!.id
    const warehouses = data<{ id: number; code: string }[]>((await server.call('/warehouses', { token: ADMIN })).body)
    itWarehouseId = warehouses.find((warehouse) => warehouse.code === 'WH-IT')!.id
  })

  it('creates an item with its base unit listed at factor 1', async () => {
    const created = await server.call('/items', {
      token: ADMIN,
      method: 'POST',
      body: {
        code: 'PEN-BLUE',
        nameEn: 'Blue pen',
        nameTh: 'ปากกาน้ำเงิน',
        categoryId,
        baseUnitId: pieceId,
        itemType: 'CONSUMABLE',
        isShareable: true,
        units: [{ unitId: boxId, factorToBase: 12 }],
        barcodes: [{ barcode: '8850000000018', unitId: boxId }]
      }
    })
    expect(created.status).toBe(201)
    const item = data<{
      id: number
      units: { unit: { code: string }; factorToBase: number }[]
      barcodes: { barcode: string }[]
    }>(created.body)
    itemId = item.id
    expect(item.units).toEqual([
      { unit: { id: pieceId, code: 'PCS', name: expect.any(String) }, factorToBase: 1 },
      { unit: { id: boxId, code: 'BOX', name: expect.any(String) }, factorToBase: 12 }
    ])
    expect(item.barcodes).toEqual([{ barcode: '8850000000018', unitId: boxId }])
  })

  it('refuses an item with no name in either language', async () => {
    const { status, body } = await server.call('/items', {
      token: ADMIN,
      method: 'POST',
      body: { code: 'NO-NAME', categoryId, baseUnitId: pieceId, itemType: 'CONSUMABLE' }
    })
    expect(status).toBe(400)
    expect(body.error?.details?.[0]?.message).toContain('name')
  })

  it('refuses a fractional conversion for a tracked asset', async () => {
    const { status, body } = await server.call('/items', {
      token: ADMIN,
      method: 'POST',
      body: {
        code: 'LAPTOP-X1',
        nameEn: 'Laptop',
        categoryId,
        baseUnitId: pieceId,
        itemType: 'ASSET',
        units: [{ unitId: boxId, factorToBase: 1.5 }]
      }
    })
    expect(status).toBe(400)
    expect(body.error?.message).toContain('whole pieces')
  })

  it('finds an item by what a scanner read, and says how many base units it means', async () => {
    const { status, body } = await server.call('/barcodes/8850000000018', { token: STAFF })
    expect(status).toBe(200)
    expect(data<{ item: { code: string }; factorToBase: number }>(body)).toMatchObject({
      item: { code: 'PEN-BLUE' },
      factorToBase: 12
    })
  })

  it('says plainly when a barcode is not in the catalogue', async () => {
    const { status, body } = await server.call('/barcodes/0000000000000', { token: STAFF })
    expect(status).toBe(404)
    expect(body.error?.message).toContain('barcode')
  })

  it('searches, pages and sorts the catalogue', async () => {
    const { body } = await server.call('/items?q=pen&page=1&pageSize=10&sort=code:desc', { token: STAFF })
    expect(data<{ code: string }[]>(body).map((item) => item.code)).toContain('PEN-BLUE')
    expect(body).toMatchObject({ meta: { page: 1, pageSize: 10 } })
  })

  it("refuses a sort field that is not one of the list's own", async () => {
    const { status, body } = await server.call('/items?sort=secret:asc', { token: STAFF })
    expect(status).toBe(400)
    expect(body.error?.message).toContain('cannot be sorted by')
  })

  it('adds what the IT store keeps of it, and reads the balance back with the item', async () => {
    const saved = await server.call(`/items/${itemId}/warehouse-settings/${itWarehouseId}`, {
      token: ADMIN,
      method: 'PUT',
      body: { reorderPoint: 24, maxQty: 240 }
    })
    expect(saved.status).toBe(200)
    expect(data<{ reorderPoint: number; maxQty: number }>(saved.body)).toMatchObject({ reorderPoint: 24, maxQty: 240 })

    const withStock = await server.call(`/items/${itemId}?warehouseId=${itWarehouseId}`, { token: ADMIN })
    // Nothing has been received yet, so it is below its reorder point — which
    // is exactly what the low-stock report will say from Phase 7 onward.
    expect(data<{ stock: unknown }>(withStock.body).stock).toMatchObject({
      warehouseId: itWarehouseId,
      onHand: 0,
      reorderPoint: 24,
      belowReorderPoint: true
    })
  })

  it('refuses a maximum below the point it is reordered at', async () => {
    const { status } = await server.call(`/items/${itemId}/warehouse-settings/${itWarehouseId}`, {
      token: ADMIN,
      method: 'PUT',
      body: { reorderPoint: 100, maxQty: 10 }
    })
    expect(status).toBe(400)
  })

  it('will not remove a unit an item is counted in', async () => {
    const { status, body } = await server.call(`/units/${boxId}`, { token: ADMIN, method: 'DELETE' })
    expect(status).toBe(409)
    expect(body.error?.message).toContain('Deactivate it instead')
  })

  it('will not remove a category that still holds items', async () => {
    const { status, body } = await server.call(`/item-categories/${categoryId}`, { token: ADMIN, method: 'DELETE' })
    expect(status).toBe(409)
    expect(body.error?.message).toContain('item')
  })

  it('removes a category nobody is using', async () => {
    const created = await server.call('/item-categories', {
      token: ADMIN,
      method: 'POST',
      body: { code: 'TEMPORARY', name: 'Temporary' }
    })
    const category = data<{ id: number }>(created.body)
    expect((await server.call(`/item-categories/${category.id}`, { token: ADMIN, method: 'DELETE' })).status).toBe(204)
  })

  it('will not put a category under its own descendant', async () => {
    const parent = data<{ id: number }>(
      (await server.call('/item-categories', { token: ADMIN, method: 'POST', body: { code: 'TOOLS', name: 'Tools' } })).body
    )
    const child = data<{ id: number }>(
      (
        await server.call('/item-categories', {
          token: ADMIN,
          method: 'POST',
          body: { code: 'TOOLS-HAND', name: 'Hand tools', parentId: parent.id }
        })
      ).body
    )
    const { status, body } = await server.call(`/item-categories/${parent.id}`, {
      token: ADMIN,
      method: 'PATCH',
      body: { parentId: child.id }
    })
    expect(status).toBe(400)
    expect(body.error?.code).toBe('VALIDATION_ERROR')
  })

  it("keeps another department's items out of sight unless they are shared", async () => {
    await server.db.query("UPDATE program_catalog SET scope='public' WHERE module_id='asset-it'")
    await server.db.query("UPDATE department_program_access SET level='view' WHERE department='hr' AND module_id='asset-it'")
    // A private item of the IT store, and one that IT shares.
    await server.call('/items', {
      token: ADMIN,
      method: 'POST',
      body: { code: 'PRIVATE-CABLE', nameEn: 'Private cable', categoryId, baseUnitId: pieceId, itemType: 'CONSUMABLE' }
    })
    // Somchai is in HR, so the IT store is another department's.
    const { body } = await server.call(`/items?warehouseId=${itWarehouseId}`, { token: STAFF })
    const codes = data<{ code: string }[]>(body).map((item) => item.code)
    expect(codes).toContain('PEN-BLUE')
    expect(codes).not.toContain('PRIVATE-CABLE')
  })
})

describe('people and their roles', () => {
  let staffId = 0
  let hrWarehouseId = 0
  let jpmId = 0

  beforeAll(async () => {
    const { body } = await server.call('/users?q=Somchai', { token: ADMIN })
    staffId = data<{ id: number }[]>(body)[0]!.id
    const warehouses = data<{ id: number; code: string }[]>((await server.call('/warehouses', { token: ADMIN })).body)
    hrWarehouseId = warehouses.find((warehouse) => warehouse.code === 'WH-HR')!.id
    const departments = data<{ id: number; code: string }[]>((await server.call('/departments', { token: ADMIN })).body)
    jpmId = departments.find((department) => department.code === 'JPM')!.id
  })

  it('shows everyone the directory listed, with where their department came from', async () => {
    const { body } = await server.call('/users?sort=displayName:asc', { token: ADMIN })
    const users = data<{ displayName: string; department: { code: string } | null; departmentSource: string | null }[]>(body)
    expect(users.map((user) => user.displayName)).toEqual(['Somchai Jaidee', 'Surasak Nakngam'])
    expect(users[0]).toMatchObject({ department: { code: 'HR' }, departmentSource: 'DIRECTORY' })
  })

  it('keeps the list of people from somebody with no role', async () => {
    expect((await server.call('/users', { token: STAFF })).status).toBe(403)
  })

  it('lets anybody read their own record', async () => {
    const { status, body } = await server.call(`/users/${staffId}`, { token: STAFF })
    expect(status).toBe(200)
    expect(data<{ displayName: string }>(body).displayName).toBe('Somchai Jaidee')
  })

  it('places somebody by hand, and marks that it was by hand', async () => {
    const { status, body } = await server.call(`/users/${staffId}`, {
      token: ADMIN,
      method: 'PATCH',
      body: { manualDepartmentId: jpmId }
    })
    expect(status).toBe(200)
    expect(data<{ department: { code: string }; departmentSource: string }>(body)).toMatchObject({
      department: { code: 'JPM' },
      departmentSource: 'MANUAL'
    })
  })

  it('keeps that placement through a directory refresh', async () => {
    const refreshed = await server.call('/directory/refresh', { token: ADMIN, method: 'POST' })
    expect(refreshed.status).toBe(200)
    expect(data<{ received: number }>(refreshed.body).received).toBe(2)

    const { body } = await server.call(`/users/${staffId}`, { token: ADMIN })
    expect(data<{ department: { code: string }; tcgDepartment: string }>(body)).toMatchObject({
      department: { code: 'JPM' },
      tcgDepartment: 'HR Department'
    })
  })

  it('puts the placement back to what the directory says when it is cleared', async () => {
    await server.call(`/users/${staffId}`, { token: ADMIN, method: 'PATCH', body: { manualDepartmentId: null } })
    const { body } = await server.call(`/users/${staffId}`, { token: ADMIN })
    expect(data<{ department: { code: string }; departmentSource: string }>(body)).toMatchObject({
      department: { code: 'HR' },
      departmentSource: 'DIRECTORY'
    })
  })

  it('gives a store keeper their store, and refuses the role without one', async () => {
    const granted = await server.call('/role-assignments', {
      token: ADMIN,
      method: 'POST',
      body: { userId: staffId, role: 'STOCK_KEEPER', warehouseId: hrWarehouseId }
    })
    expect(granted.status).toBe(201)
    expect(data<{ role: string; warehouse: { code: string }; assignedBy: { employeeCode: string } }>(granted.body)).toMatchObject({
      role: 'STOCK_KEEPER',
      warehouse: { code: 'WH-HR' },
      assignedBy: { employeeCode: 'TH5002' }
    })

    const refused = await server.call('/role-assignments', {
      token: ADMIN,
      method: 'POST',
      body: { userId: staffId, role: 'STOCK_KEEPER' }
    })
    expect(refused.status).toBe(400)
    expect(refused.body.error?.details?.[0]?.field).toBe('warehouseId')
  })

  it("shows the new role on the person's next sign-in", async () => {
    const { body } = await server.call('/auth/me', { token: STAFF })
    const me = data<{ roles: { role: string }[]; can: { keeperOfWarehouseIds: number[] } }>(body)
    expect(me.roles.map((role) => role.role)).toEqual(['STOCK_KEEPER'])
    expect(me.can.keeperOfWarehouseIds).toEqual([hrWarehouseId])
  })

  it('will not remove the last administrator', async () => {
    const roles = data<{ id: number; role: string }[]>(
      (await server.call('/role-assignments?role=SYS_ADMIN', { token: ADMIN })).body
    )
    expect(roles).toHaveLength(1)
    const { status, body } = await server.call(`/role-assignments/${roles[0]!.id}`, { token: ADMIN, method: 'DELETE' })
    expect(status).toBe(409)
    expect(body.error?.message).toContain('last administrator')
  })

  it('records every grant in the audit log, with who did it', async () => {
    const rows = await server.db.query<{ action: string; user_id: string | null }>(
      `SELECT action, user_id FROM audit_logs WHERE entity = 'role_assignments' ORDER BY id DESC LIMIT 1`
    )
    expect(rows[0]?.action).toBe('INSERT')
    expect(rows[0]?.user_id).not.toBeNull()
  })
})

describe('settings', () => {
  it('reads the defaults the system was seeded with', async () => {
    const { body } = await server.call('/settings', { token: STAFF })
    expect(data<unknown>(body)).toMatchObject({
      requisition: { internalRequiresApproval: true, requesterDepartmentApproval: false },
      count: { defaultMode: 'FREEZE', blindByDefault: true },
      pagination: { defaultPageSize: 20, maxPageSize: 200 }
    })
  })

  it('changes only what was sent, and only for an administrator', async () => {
    expect((await server.call('/settings', { token: STAFF, method: 'PATCH', body: { count: { blindByDefault: false } } })).status).toBe(403)

    const { body } = await server.call('/settings', {
      token: ADMIN,
      method: 'PATCH',
      body: { count: { blindByDefault: false } }
    })
    expect(data<{ count: unknown; requisition: unknown }>(body)).toMatchObject({
      count: { defaultMode: 'FREEZE', blindByDefault: false },
      requisition: { internalRequiresApproval: true }
    })
  })
})
