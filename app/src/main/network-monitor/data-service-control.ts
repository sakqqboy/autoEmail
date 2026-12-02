import { constants, createCipheriv, createHash, createPublicKey, publicEncrypt, randomBytes, randomUUID } from 'node:crypto'
import { DATA_SERVICE_ID, dataServiceControlMode, type DataServiceCommand, type DataServiceRestartReceipt, type DataServiceResult, type DataServiceTarget } from '../../shared/dataServiceControl'
import { AssetApiError, assetApiUrl, requestDataServiceControl } from '../api/tcf-asset'
import { requireSignedIn } from '../auth/session'
import { networkDataSource } from './data-source'

interface Collector extends DataServiceTarget { restartPublicKey: string }
const unavailable = 'The Data Service control endpoint is unavailable.'
const denied = 'Data Service control requires IT Full Network Monitor access.'
const validId = (value: unknown): value is string => typeof value === 'string' && DATA_SERVICE_ID.test(value)

class ControlError extends Error {
  constructor(readonly code: 'forbidden' | 'unavailable' | 'refused', message: string) { super(message) }
}

function controlSession() {
  const source = networkDataSource(assetApiUrl())
  const mode = dataServiceControlMode(source)
  if (!mode) throw new ControlError('forbidden', 'Data Service control is unavailable in this data source.')
  const owner = requireSignedIn()
  const check = (): void => {
    const current = networkDataSource(assetApiUrl())
    const session = requireSignedIn()
    if (dataServiceControlMode(current) !== mode || current.apiUrl !== source.apiUrl || current.revision !== source.revision ||
        session.user.id !== owner.user.id || session.signedInAt !== owner.signedInAt) {
      throw new ControlError('forbidden', 'The account or data source changed. Open Network Monitor again.')
    }
  }
  return { baseUrl: source.apiUrl, check }
}

async function result<T>(work: () => Promise<T>): Promise<DataServiceResult<T>> {
  try { return { ok: true, value: await work() } }
  catch (error) {
    if (error instanceof ControlError) return { ok: false, error: { code: error.code, message: error.message } }
    if (error instanceof AssetApiError) {
      const { code, message } = error.failure
      if (code === 'FORBIDDEN' || code === 'UNAUTHORIZED') return { ok: false, error: { code: 'forbidden', message: denied } }
      if (code === 'NOT_FOUND') return { ok: false, error: { code: 'not-found', message } }
      if (code === 'CONFLICT' || code === 'RATE_LIMITED' || code === 'VALIDATION_ERROR') {
        return { ok: false, error: { code: 'refused', message } }
      }
    }
    return { ok: false, error: { code: 'unavailable', message: unavailable } }
  }
}

async function collectors(baseUrl: string): Promise<Collector[]> {
  const response = await requestDataServiceControl<{ protocol: number; collectors: Collector[]; credentialRotation?: boolean }>(baseUrl, '')
  if (response?.protocol !== 1 || !Array.isArray(response.collectors)) throw new ControlError('unavailable', unavailable)
  return response.collectors.map(collector => {
    const [major = 0, minor = 0] = collector.version.split('.').map(Number)
    return { ...collector, credentialRotation: response.credentialRotation === true && (major > 1 || major === 1 && minor >= 8) }
  })
}

export function listDataServices(): Promise<DataServiceResult<DataServiceTarget[]>> {
  return result(async () => {
    const { baseUrl, check } = controlSession()
    const rows = await collectors(baseUrl)
    check()
    return rows.map(({ id, hostname, version, generation, lastSeenAt, online, ready, activeCommand, credentialRotation }) =>
      ({ id, hostname, version, generation, lastSeenAt, online, ready, activeCommand, credentialRotation }))
  })
}

export function dataServiceCommand(id: unknown): Promise<DataServiceResult<DataServiceCommand>> {
  return result(async () => {
    if (!validId(id)) throw new ControlError('refused', 'Invalid restart request ID.')
    const { baseUrl, check } = controlSession()
    const command = await requestDataServiceControl<DataServiceCommand>(baseUrl, `/commands/${id}`)
    check()
    return command
  })
}

/** Matches the Data Service receiver's RSA-OAEP-SHA256 / AES-256-GCM envelope. */
export function encryptRestartPassword(publicKeyPem: string, input: {
  collectorId: string; commandId: string; expiresAt: string; password: string
  kind?: 'credentials'; username?: string; newPassword?: string
}): { key: string; nonce: string; tag: string; data: string } {
  const publicKey = createPublicKey(publicKeyPem)
  if (publicKey.asymmetricKeyType !== 'rsa' || publicKey.asymmetricKeyDetails?.modulusLength !== 2048) {
    throw new ControlError('unavailable', 'The registered Data Service key is invalid.')
  }
  const key = randomBytes(32)
  const nonce = randomBytes(12)
  const payload = input.password.length > 256
    ? { ...input, password: createHash('sha256').update(input.password, 'utf8').digest('hex'), passwordHashed: true }
    : input
  const plaintext = Buffer.from(JSON.stringify(payload), 'utf8')
  try {
    const cipher = createCipheriv('aes-256-gcm', key, nonce)
    const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()])
    const wrapped = publicEncrypt({ key: publicKey, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' }, key)
    return { key: wrapped.toString('base64'), nonce: nonce.toString('base64'), tag: cipher.getAuthTag().toString('base64'), data: encrypted.toString('base64') }
  } finally { key.fill(0); plaintext.fill(0) }
}

export function restartDataService(collectorId: unknown, generation: unknown, password: unknown): Promise<DataServiceResult<DataServiceRestartReceipt>> {
  return sendControl(collectorId, generation, password)
}

export function changeDataServiceCredentials(collectorId: unknown, generation: unknown, password: unknown, username: unknown, newPassword: unknown): Promise<DataServiceResult<DataServiceRestartReceipt>> {
  if (typeof username !== 'string' || !username.trim() || username.length > 128 || typeof newPassword !== 'string' || !newPassword || newPassword.length > 256) {
    return Promise.resolve({ ok: false, error: { code: 'refused', message: 'Enter the new TCG Workspace username and password.' } })
  }
  return sendControl(collectorId, generation, password, { username: username.trim(), newPassword })
}

function sendControl(collectorId: unknown, generation: unknown, password: unknown, replacement?: { username: string; newPassword: string }): Promise<DataServiceResult<DataServiceRestartReceipt>> {
  return result(async () => {
    if (!validId(collectorId) || !validId(generation) || typeof password !== 'string' || !password) {
      throw new ControlError('refused', 'Enter the restart password set on this Data Service.')
    }
    const { baseUrl, check } = controlSession()
    const target = (await collectors(baseUrl)).find(collector => collector.id === collectorId)
    check()
    if (!target?.online || !target.ready || target.generation !== generation || target.activeCommand || (replacement && !target.credentialRotation)) {
      throw new ControlError('refused', 'Check the Data Service version and current status before submitting this command.')
    }
    const commandId = randomUUID(), expiresAt = new Date(Date.now() + 55_000).toISOString()
    const path = replacement ? '/credentials' : '/restart'
    const sealedPassword = encryptRestartPassword(target.restartPublicKey, { collectorId, commandId, expiresAt, password,
      ...(replacement ? { kind: 'credentials', ...replacement } : {}) })
    password = undefined
    replacement = undefined
    let receipt: DataServiceRestartReceipt
    try {
      const command = await requestDataServiceControl<DataServiceCommand>(baseUrl, path, {
        collectorId, commandId, expiresAt, expectedGeneration: generation, sealedPassword
      })
      receipt = command?.id === commandId && command.collectorId === collectorId ? { command } : { commandId, expiresAt }
    } catch (error) {
      // A lost response can follow a successful commit. Read the original ID, never submit it again.
      if (!(error instanceof AssetApiError) || !['UNREACHABLE', 'INTERNAL_ERROR'].includes(error.failure.code)) throw error
      receipt = { commandId, expiresAt }
    }
    check()
    return receipt
  })
}
