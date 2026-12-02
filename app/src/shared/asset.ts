/**
 * What TCF Connect knows about the TCF ASSET API.
 *
 * These are the shapes of `tcf-asset/openapi.yaml`, written out in the
 * vocabulary both processes share. They are deliberately a copy rather than an
 * import: `app/` is packaged on its own and must build without the API's
 * source tree beside it. The API's contract tests keep the authority, and
 * `tests/asset-contract.test.ts` checks this copy still agrees with them.
 *
 * Nothing here talks to the network. The renderer cannot: only `main/` holds
 * the token, and only `main/api/tcf-asset.ts` sends it.
 */

/** Where the API answers. `TCF_ASSET_API_URL` overrides it, for the day it moves to a server. */
export const PRODUCTION_ASSET_API_URL = 'https://kpconnext.com/api/v1'
export const ASSET_API_URL = 'http://127.0.0.1:9060/api/v1'

export const ASSET_ERROR_CODES = [
  'VALIDATION_ERROR',
  'UNAUTHORIZED',
  'FORBIDDEN',
  'NOT_FOUND',
  'CONFLICT',
  'INSUFFICIENT_STOCK',
  'PERIOD_LOCKED',
  'WAREHOUSE_FROZEN',
  'COUNT_VARIANCE_UNRESOLVED',
  'CLIENT_OUTDATED',
  'RATE_LIMITED',
  'INTERNAL_ERROR',
  'DIRECTORY_UNAVAILABLE'
] as const

export type AssetErrorCode = (typeof ASSET_ERROR_CODES)[number]

/** `UNREACHABLE` is this side's own: the request never arrived anywhere. */
export type AssetFailureCode = AssetErrorCode | 'UNREACHABLE'

export interface AssetFailure {
  code: AssetFailureCode
  message: string
  /** Quoted to IT; the server's log has the rest. Absent when nothing answered. */
  traceId?: string
  details?: { field?: string; message: string }[]
}

export interface AssetHealth {
  status: 'ok' | 'unavailable'
  database: 'up' | 'down'
  time: string
}

export interface AssetVersion {
  apiVersion: string
  minClientVersion: string
  schemaVersion: number
}

export interface AssetUserRef {
  id: number
  displayName: string
  employeeCode: string | null
}

export interface AssetDepartmentRef {
  id: number
  code: string
  nameEn: string
}

export interface AssetWarehouseRef {
  id: number
  code: string
  name: string
  departmentId: number
}

export interface AssetDepartment extends AssetDepartmentRef {
  nameTh: string | null
  /** False for the departments that may only request — JP Management, Financial Audit, Management. */
  ownsStock: boolean
  /** The same department in TCF Connect, when it has one. */
  portalDepartment: 'accounting' | 'audit' | 'hr' | 'it' | 'legal' | 'ma' | null
  isActive: boolean
  aliases: string[]
}

export type AssetRoleCode = 'SYS_ADMIN' | 'DEPT_HEAD' | 'STOCK_KEEPER' | 'STAFF' | 'AUDITOR'

export interface AssetRoleAssignment {
  id: number
  user: AssetUserRef
  role: AssetRoleCode
  department: AssetDepartmentRef | null
  warehouse: AssetWarehouseRef | null
  /** Null for the first administrator: nobody was there to assign it. */
  assignedBy: AssetUserRef | null
  assignedAt: string
}

/**
 * What the client may offer. Every request is checked by the server again —
 * this only decides which buttons are worth showing.
 */
export interface AssetCapabilities {
  request: boolean
  administer: boolean
  audit: boolean
  headOfDepartmentIds: number[]
  keeperOfWarehouseIds: number[]
}

export interface AssetMe {
  user: AssetUserRef
  /** Null when TCG Workspace gives no department that maps to one here. */
  department: AssetDepartment | null
  roles: AssetRoleAssignment[]
  can: AssetCapabilities
  organizationAccess?: {
    grants: Record<string, boolean>
    scopes: Array<{ scope: string; lowerRankOnly: boolean }>
    sourceRanks: Record<string, number>
  }
}

/**
 * One call to the API, as a screen asks for it.
 *
 * The screens name a path from the contract rather than being given one method
 * per endpoint: there are thirty of them in the master-data screens alone, and
 * thirty near-identical wrappers is thirty places for one of them to be wrong.
 * What keeps it safe is on the other side — `main/api/tcf-asset.ts` checks
 * every path against the list of calls this program is allowed to make.
 */
export interface AssetRequest {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE'
  path: string
  query?: Record<string, string | number | boolean | undefined>
  body?: unknown
  /**
   * For the four actions that move stock. The same key sent twice returns the
   * first answer instead of moving the stock again, so a screen makes one key
   * per intended action and reuses it when the operator retries.
   */
  idempotencyKey?: string
}

export interface AssetExportRequest extends AssetRequest {
  method?: 'GET'
  format: 'xlsx' | 'csv' | 'pdf'
  suggestedName: string
}

/** Everything the program needs before it can show a screen. */
export interface AssetConnection {
  health: AssetHealth
  version: AssetVersion
  me: AssetMe
}

/**
 * Which of the program's screens a person may open.
 *
 * Somebody opening another department's program sees the two that are about
 * asking for something; their own department's program shows what their roles
 * allow. The server decides for real — this is what the tab strip draws.
 */
export const ASSET_VISITOR_SCREENS = ['catalogue', 'requisitions'] as const
