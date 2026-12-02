import { ZKTecoClient } from '@graphland/zkteco'
import { networkInterfaces } from 'node:os'
import type { DatabaseSync } from 'node:sqlite'
import {
  countPresentEmployeeGroups,
  latestClosedWorkforcePeriod,
  localDateKey,
  scoreWorkforceArrivalGroups,
  type FingerScanRecord,
  type WorkforceScanGroup,
  type WorkforcePresenceSummary
} from '../../shared/workforcePresence'
import { listStoredEmployees } from '../database/employees'
import {
  readOrCreateWorkforceRecognition,
  readWorkforceRecognition,
  replaceWorkforceArrivalScores
} from '../database/workforce'

interface ScannerEndpoint {
  ip: string
  port: number
}

interface ScannerConfig {
  id: string
  name: string
  /** API entity id whose employees use this scanner; null means every other entity. */
  entityId: string | null
  endpoints: ScannerEndpoint[]
  commKey: number
  udpPort: number
}

const TCF_PORT = positiveInteger(process.env.TCF_FINGERPRINT_PORT, 4370)
const IAPF_PORT = positiveInteger(process.env.TCF_IAPF_FINGERPRINT_PORT, 5005)
const TCF_PRIVATE_IP = process.env.TCF_FINGERPRINT_IP?.trim() || '192.168.1.163'
const TCF_PUBLIC_IP = process.env.TCF_FINGERPRINT_PUBLIC_IP?.trim() || '119.110.210.3'
const IAPF_PRIVATE_IP = process.env.TCF_IAPF_FINGERPRINT_IP?.trim() || '192.168.10.10'
const IAPF_PUBLIC_IP = process.env.TCF_IAPF_FINGERPRINT_PUBLIC_IP?.trim() || '83.118.61.200'
const IAPF_ENTITY_ID = 'entity_iapf'

const SCANNERS: ScannerConfig[] = [
  {
    id: 'tcf',
    name: 'HQ Thai CC Building',
    entityId: null,
    endpoints: officeEndpoints(TCF_PRIVATE_IP, TCF_PUBLIC_IP, TCF_PORT),
    commKey: nonNegativeInteger(process.env.TCF_FINGERPRINT_COMM_KEY, 0),
    udpPort: positiveInteger(process.env.TCF_FINGERPRINT_UDP_PORT, 4000)
  },
  {
    id: 'iapf',
    name: 'IAPF office',
    entityId: IAPF_ENTITY_ID,
    endpoints: officeEndpoints(IAPF_PRIVATE_IP, IAPF_PUBLIC_IP, IAPF_PORT),
    commKey: nonNegativeInteger(process.env.TCF_IAPF_FINGERPRINT_COMM_KEY, 0),
    udpPort: positiveInteger(process.env.TCF_IAPF_FINGERPRINT_UDP_PORT, 4001)
  }
]
const CACHE_TTL_MS = 4 * 60 * 1000

let cached: WorkforcePresenceSummary | null = null
let pending: Promise<WorkforcePresenceSummary> | null = null

/**
 * Port 4370 speaks the ZKTeco binary protocol. It authenticates with the
 * device's numeric CommKey, not the administrator UserID/password shown on the
 * terminal. This office device was verified with CommKey 0. An installation
 * with a different CommKey can set TCF_FINGERPRINT_COMM_KEY without exposing
 * it to the renderer.
 */
export async function readWorkforcePresence(
  database: DatabaseSync,
  options: { force?: boolean; now?: Date } = {}
): Promise<WorkforcePresenceSummary> {
  const now = options.now ?? new Date()
  const employees = listStoredEmployees(database)
  const total = employees.filter((employee) => employee.isActive).length

  if (!options.force && cached?.updatedAt &&
      now.getTime() - new Date(cached.updatedAt).getTime() < CACHE_TTL_MS) {
    return { ...cached, total }
  }
  if (pending) return pending

  pending = fetchFromDevices(database, employees, now)
    .catch((error): WorkforcePresenceSummary => {
      const message = deviceErrorMessage(error)
      const period = latestClosedWorkforcePeriod(now)
      const recognition = readWorkforceRecognition(database, period.announcedOn)
      const sources = SCANNERS.map((scanner) => ({
        id: scanner.id,
        name: scanner.name,
        status: 'unavailable' as const,
        message
      }))
      return cached && cached.present !== null
        ? { ...cached, total, recognition: recognition ?? cached.recognition, status: 'stale', message, sources }
        : {
            present: null,
            total,
            unmatchedScans: 0,
            arrivals: [],
            recognition,
            status: 'unavailable',
            updatedAt: null,
            message,
            sources
          }
    })
    .finally(() => { pending = null })

  let result = await pending
  if (result.present === null && cached && cached.present !== null) {
    result = {
      ...cached,
      total,
      status: 'stale',
      sources: result.sources,
      message: result.message
    }
  }
  if (result.present !== null) cached = result
  return result
}

/**
 * Reads each office separately, then matches records only to employees of that
 * company. Device user ids can therefore overlap between TCF and IAPF without
 * one branch's scan being credited to somebody at the other branch.
 *
 * A partial read remains useful for today's list, but never replaces the
 * persisted leaderboard: deleting the missing office's scores would turn a
 * network problem into false attendance history. The next complete read
 * backfills both scanners for the whole scoring period.
 */
async function fetchFromDevices(
  database: DatabaseSync,
  employees: ReturnType<typeof listStoredEmployees>,
  now: Date
): Promise<WorkforcePresenceSummary> {
  const groups: WorkforceScanGroup[] = []
  const sources: WorkforcePresenceSummary['sources'] = []

  // Sequential on purpose: UDP fallback binds a local port, and two clients
  // racing for it would make one healthy scanner appear unavailable.
  for (const scanner of SCANNERS) {
    const scopedEmployees = employees.filter((employee) => scanner.entityId
      ? isIapfEmployee(employee)
      : !isIapfEmployee(employee))
    try {
      const records = await readScanner(scanner)
      groups.push({
        sourceId: scanner.id,
        sourceName: scanner.name,
        records,
        employees: scopedEmployees
      })
      sources.push({ id: scanner.id, name: scanner.name, status: 'live', message: null })
    } catch (error) {
      sources.push({
        id: scanner.id,
        name: scanner.name,
        status: 'unavailable',
        message: deviceErrorMessage(error, scanner.name)
      })
    }
  }

  const period = latestClosedWorkforcePeriod(now)
  const recognitionBefore = readWorkforceRecognition(database, period.announcedOn)
  const unavailable = sources.filter((source) => source.status === 'unavailable')
  if (groups.length === 0) {
    return {
      present: null,
      total: employees.filter((employee) => employee.isActive).length,
      unmatchedScans: 0,
      arrivals: [],
      recognition: recognitionBefore,
      status: 'unavailable',
      updatedAt: null,
      message: unavailable.map((source) => source.message).filter(Boolean).join(' '),
      sources
    }
  }

  const counts = countPresentEmployeeGroups(groups, employees, now)
  let recognition = recognitionBefore
  if (unavailable.length === 0) {
    const scoreEnd = localDateKey(now)
    const scores = scoreWorkforceArrivalGroups(groups, period.startDate, scoreEnd)
    replaceWorkforceArrivalScores(database, period.startDate, scoreEnd, scores)
    recognition = readOrCreateWorkforceRecognition(database, period, now)
  }

  const messages = unavailable.map((source) => source.message).filter((message): message is string => Boolean(message))
  if (counts.unmatchedScans > 0) {
    messages.push(
      `${counts.unmatchedScans} scanner ${counts.unmatchedScans === 1 ? 'user was' : 'users were'} not found in the active employee directory.`
    )
  }
  return {
    ...counts,
    recognition,
    status: unavailable.length === 0 ? 'live' : 'stale',
    updatedAt: now.toISOString(),
    message: messages.join(' ') || null,
    sources
  }
}

function isIapfEmployee(employee: ReturnType<typeof listStoredEmployees>[number]): boolean {
  return employee.externalEntityId === IAPF_ENTITY_ID ||
    employee.organizationUnitId === 'org_iapf' ||
    employee.organizationUnitId?.startsWith('org_iapf_') === true
}

async function readScanner(scanner: ScannerConfig): Promise<FingerScanRecord[]> {
  let lastError: unknown = new Error(`${scanner.name} has no configured endpoint.`)
  for (const endpoint of scanner.endpoints) {
    const device = new ZKTecoClient({
      ip: endpoint.ip,
      port: endpoint.port,
      timeout: 15_000,
      udpPort: scanner.udpPort,
      commKey: scanner.commKey
    })
    try {
      await device.connect()
      return await device.getAttendances()
    } catch (error) {
      lastError = error
    } finally {
      await device.disconnect().catch(() => undefined)
    }
  }
  throw lastError
}

/** Prefer an office's private address on its LAN; otherwise try its public NAT. */
function officeEndpoints(privateIp: string, publicIp: string, port: number): ScannerEndpoint[] {
  const privateEndpoint = { ip: privateIp, port }
  const publicEndpoint = { ip: publicIp, port }
  const privateFirst = localIpv4Addresses().some((address) => sameIpv4Subnet(address, privateIp))
  // Outside the office LAN its private address cannot be routed. Trying it after a
  // public timeout would only hold the Home screen open for another 15 seconds.
  const ordered = privateFirst ? [privateEndpoint, publicEndpoint] : [publicEndpoint]
  return ordered.filter((endpoint, index) =>
    ordered.findIndex((candidate) => candidate.ip === endpoint.ip && candidate.port === endpoint.port) === index)
}

function localIpv4Addresses(): string[] {
  return Object.values(networkInterfaces())
    .flatMap((addresses) => addresses ?? [])
    .filter((address) => address.family === 'IPv4' && !address.internal)
    .map((address) => address.address)
}

function sameIpv4Subnet(left: string, right: string): boolean {
  const leftParts = left.split('.')
  const rightParts = right.split('.')
  return leftParts.length === 4 && rightParts.length === 4 &&
    leftParts.slice(0, 3).join('.') === rightParts.slice(0, 3).join('.')
}

function positiveInteger(value: string | undefined, fallback: number): number {
  const parsed = Number(value)
  return Number.isInteger(parsed) && parsed > 0 && parsed <= 65_535 ? parsed : fallback
}

function nonNegativeInteger(value: string | undefined, fallback: number): number {
  const parsed = Number(value)
  return Number.isInteger(parsed) && parsed >= 0 ? parsed : fallback
}

function deviceErrorMessage(error: unknown, scannerName = 'The finger scanner'): string {
  const detail = error instanceof Error ? error.message : String(error)
  if (/timeout|time out/i.test(detail)) return `${scannerName} did not respond.`
  if (/comm(?:unication)?\s*key|unauth|password/i.test(detail)) {
    return `${scannerName} rejected its communication key.`
  }
  return `${scannerName} could not be reached.`
}
