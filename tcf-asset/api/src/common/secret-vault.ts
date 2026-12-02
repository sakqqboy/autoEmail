import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'

/**
 * Encrypts configuration secrets before they are written to PostgreSQL.
 *
 * The 256-bit master key is generated once on the API host and is never put in
 * source code or the database. Database backups therefore contain ciphertext,
 * while the API process can decrypt a value only on the server that owns the
 * key file. The file is created with owner-only permissions where supported.
 */
export interface SecretVault {
  seal(plainText: string): Promise<string>
  open(payload: string): Promise<string>
}

export function createSecretVault(keyFile: string): SecretVault {
  let keyPromise: Promise<Buffer> | undefined
  const key = (): Promise<Buffer> => keyPromise ??= loadOrCreateKey(keyFile)

  return {
    async seal(plainText) {
      const iv = randomBytes(12)
      const cipher = createCipheriv('aes-256-gcm', await key(), iv)
      const encrypted = Buffer.concat([cipher.update(plainText, 'utf8'), cipher.final()])
      return ['v1', iv.toString('base64url'), cipher.getAuthTag().toString('base64url'), encrypted.toString('base64url')].join('.')
    },
    async open(payload) {
      const [version, iv, tag, encrypted, extra] = payload.split('.')
      if (version !== 'v1' || !iv || !tag || !encrypted || extra !== undefined) {
        throw new Error('The stored configuration secret has an unsupported format.')
      }
      const decipher = createDecipheriv('aes-256-gcm', await key(), Buffer.from(iv, 'base64url'))
      decipher.setAuthTag(Buffer.from(tag, 'base64url'))
      return Buffer.concat([
        decipher.update(Buffer.from(encrypted, 'base64url')),
        decipher.final()
      ]).toString('utf8')
    }
  }
}

async function loadOrCreateKey(keyFile: string): Promise<Buffer> {
  try {
    return checkedKey(await readFile(keyFile, 'utf8'))
  } catch (error) {
    if (!isMissing(error)) throw error
  }

  await mkdir(dirname(keyFile), { recursive: true })
  const generated = randomBytes(32).toString('base64url')
  try {
    await writeFile(keyFile, `${generated}\n`, { encoding: 'utf8', flag: 'wx', mode: 0o600 })
    await chmod(keyFile, 0o600).catch(() => undefined)
    return checkedKey(generated)
  } catch (error) {
    if (!isAlreadyExists(error)) throw error
    return checkedKey(await readFile(keyFile, 'utf8'))
  }
}

function checkedKey(value: string): Buffer {
  const key = Buffer.from(value.trim(), 'base64url')
  if (key.length !== 32) throw new Error('CONFIG_SECRET_KEY_FILE must contain exactly one 256-bit base64url key.')
  return key
}

function isMissing(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT'
}

function isAlreadyExists(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'EEXIST'
}
