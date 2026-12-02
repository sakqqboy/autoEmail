import { Router } from 'express'
import { z } from 'zod'
import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { requestContext } from '../common/context.ts'
import { ApiError } from '../common/errors.ts'
import { parse } from '../common/validate.ts'
import { sendData } from '../common/http.ts'
import type { SecretVault } from '../common/secret-vault.ts'
import type { Database } from '../db/pool.ts'
import { requireProgram } from './app-control/program-access.ts'
import { pcAssetRoutes } from './pc-assets.ts'

const departments = ['Manager', 'Accounting', 'Legal', 'IT', 'Audit', 'HR'] as const
const pools = { Manager: 'md', IT: 'md', Accounting: 'act', Audit: 'act', HR: 'act', Legal: 'legal' } as const
export function pcSetupRoutes(db: Database, vault: SecretVault, keyFile: string, releaseDir: string): Router {
  const routes = Router()
  routes.use(pcAssetRoutes(db))
  routes.get('/pc-setup/media/:digest', (request, response) => {
    const { caller } = requestContext(db, request)
    if (caller.department?.portalDepartment !== 'it') throw ApiError.forbidden('PC Setup requires IT.')
    requireProgram(caller, 'pc-setup', true)
    const digest = request.params.digest
    if (!/^[A-F0-9]{64}$/.test(digest)) { response.sendStatus(404); return }
    response.set({'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}).type('application/octet-stream')
    response.sendFile(digest, {root: join(releaseDir, 'pc-setup-media'), dotfiles:'deny'})
  })
  routes.post('/pc-setup/prepare', async (request, response) => {
    const { caller, audit } = requestContext(db, request)
    if (caller.department?.portalDepartment !== 'it') throw ApiError.forbidden('PC Setup requires IT.')
    requireProgram(caller, 'pc-setup', true)
    const { department, employee, workstation } = parse(z.object({
      department: z.enum(departments), employee: z.string().trim().min(1).max(256),
      workstation: z.string().regex(/^[a-zA-Z0-9_.-]{1,63}$/)
    }).strict(), request.body)
    let credentials: { serverPassword: string; nasPassword: string; wifi: string }
    try {
      const all = JSON.parse(await vault.open((await readFile(join(dirname(keyFile), 'pc-setup.sealed'), 'utf8')).trim()))
      credentials = { serverPassword: all[department].server, nasPassword: all[department].nas, wifi: all.wifi }
      if (!Object.values(credentials).every(value => typeof value === 'string' && value.length)) throw new Error()
    } catch { throw new ApiError('DIRECTORY_UNAVAILABLE', 'PC Setup credentials are unavailable on this API host.') }
    const pool = pools[department]
    const slot = await db.transaction({ ...audit, userId: caller.user.id }, async client => {
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['pc-setup:' + pool])
      const identity = [department, workstation.toLowerCase(), employee.toLowerCase()]
      const previous = await client.query('SELECT slot FROM pc_setup_accounts WHERE department=$1 AND workstation=$2 AND employee=$3', identity)
      if (previous.rows.length) return Number(previous.rows[0].slot)
      const latest = await client.query('SELECT COALESCE(MAX(slot),0)+1 AS next FROM pc_setup_accounts WHERE pool=$1', [pool])
      const next = Number(latest.rows[0].next)
      if (next > (pool === 'md' ? 10 : 50)) throw ApiError.conflict('NAS account range exhausted. Contact IT.')
      await client.query('INSERT INTO pc_setup_accounts(department,workstation,employee,pool,slot) VALUES ($1,$2,$3,$4,$5)', [...identity,pool,next])
      return next
    })
    response.set('Cache-Control', 'no-store')
    sendData(response, { ...credentials, nasUser: pool + '-' + String(slot).padStart(2,'0') })
  })
  return routes
}
