import { join } from 'node:path'
import { readFile, writeFile, mkdir, rename, rm } from 'node:fs/promises'
import { copyFileSync, existsSync, mkdirSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { app, safeStorage } from 'electron'
import { DEFAULT_SETTINGS, type AppSettings } from '../../shared/types'

/**
 * Settings live in one JSON file under the operator's own Windows profile
 * (`%APPDATA%/tcf-connect/settings.json`) — never in the project folder, and
 * never in source control.
 *
 * The mail-server password is the one value that is not plain text: it is
 * encrypted with Electron's `safeStorage`, which on Windows is backed by DPAPI
 * and tied to the signed-in Windows account. Only the ciphertext is on disk.
 */

interface StoredSettings extends AppSettings {
  /** Base64 ciphertext produced by `safeStorage`. Never the password itself. */
  secrets?: Record<string, string>
}

function settingsPath(): string {
  return join(app.getPath('userData'), 'settings.json')
}

/**
 * Where the settings were before the application was called TCF Connect.
 *
 * Electron names this folder after `name` in package.json, so renaming the
 * package from `attendance-mail-sender` to `tcf-connect` moved the settings
 * folder with it. Without the migration below, the first launch after the
 * rename would look like a fresh install: no mail server, no username, and no
 * stored password — which is the point at which somebody re-types the password
 * into a chat window to ask why it stopped working.
 */
const LEGACY_FOLDER = 'attendance-mail-sender'

/**
 * The two files a migration has to bring, and why it is not just the settings.
 *
 * `safeStorage` on Windows does **not** hand the password to DPAPI directly.
 * It encrypts with a random AES key, and it is that key which DPAPI protects —
 * stored, base64'd, in `Local State` in the profile folder. So the ciphertext
 * in `settings.json` is readable only alongside the `Local State` it was
 * written next to.
 *
 * This was found by testing rather than by reasoning: copying `settings.json`
 * on its own produced a profile that reported a stored password and then threw
 * "Error while decrypting the ciphertext provided to safeStorage.decryptString"
 * on the first attempt to use it. The two keys were compared afterwards and
 * were, as that implies, different.
 */
const MIGRATED_FILES = ['Local State', 'settings.json'] as const

/**
 * Brings the old profile across, once, on the first launch after the rename.
 *
 * Two things about the timing, both load-bearing:
 *
 * 1. **It is synchronous, and it runs before `app.whenReady()`.** Chromium
 *    reads `Local State` while the browser process starts. Replacing the file
 *    after that has happened changes what is on disk and not what is in
 *    memory, so the very run that migrated would still fail to decrypt.
 * 2. **It is guarded on `settings.json` being absent**, so it happens at most
 *    once. A profile that has been used here has its own key, and overwriting
 *    that key would strand whatever was encrypted with it — the mirror image
 *    of the bug this exists to fix.
 *
 * The old folder is left exactly as it is. It is a few hundred bytes, and
 * leaving it means a migration that went wrong can be retried by hand, whereas
 * a move that half-succeeded would have destroyed the only copy.
 */
export function migrateLegacyProfile(): void {
  const userData = app.getPath('userData')
  if (existsSync(join(userData, 'settings.json'))) return

  const legacy = join(app.getPath('appData'), LEGACY_FOLDER)
  if (!existsSync(join(legacy, 'settings.json'))) return

  try {
    mkdirSync(userData, { recursive: true })
    for (const file of MIGRATED_FILES) {
      const from = join(legacy, file)
      if (existsSync(from)) copyFileSync(from, join(userData, file))
    }
  } catch {
    // A settings folder is not worth refusing to start over. The operator
    // re-enters the mail server and the password, which is exactly what a new
    // install would have asked of them anyway.
  }
}

let cache: StoredSettings | null = null

async function readStored(): Promise<StoredSettings> {
  if (cache) return cache
  try {
    const raw = await readFile(settingsPath(), 'utf-8')
    cache = { ...DEFAULT_SETTINGS, ...(JSON.parse(raw) as StoredSettings) }
  } catch {
    // No file yet, or it was hand-edited into something unparseable. Either
    // way the defaults are the right answer — nothing here is precious.
    cache = { ...DEFAULT_SETTINGS }
  }
  return cache
}

let writes: Promise<unknown> = Promise.resolve()

function updateStored(change: (current: StoredSettings) => StoredSettings): Promise<StoredSettings> {
  const write = writes.then(async () => {
    const next = change(await readStored())
    const path = settingsPath()
    const temp = path + '.' + randomUUID() + '.tmp'
    await mkdir(app.getPath('userData'), { recursive: true })
    try {
      await writeFile(temp, JSON.stringify(next, null, 2), {encoding: 'utf-8', mode: 0o600})
      await rename(temp, path)
      cache = next
      return next
    } finally { await rm(temp, {force: true}).catch(() => undefined) }
  })
  writes = write.catch(() => undefined)
  return write
}

/** The settings the renderer is allowed to see. Secrets are not included. */
export async function readSettings(): Promise<AppSettings> {
  const stored = await readStored()
  return {
    smtp: { ...DEFAULT_SETTINGS.smtp, ...stored.smtp },
    senderProfileId: stored.senderProfileId,
    sendDelayMs: stored.sendDelayMs
  }
}

export async function writeSettings(patch: Partial<AppSettings>): Promise<AppSettings> {
  const next = await updateStored(current => ({
    ...current, ...patch, smtp: { ...current.smtp, ...(patch.smtp ?? {}) }
  }))
  return readSettingsFrom(next)
}

function readSettingsFrom(stored: StoredSettings): AppSettings {
  return {
    smtp: { ...DEFAULT_SETTINGS.smtp, ...stored.smtp },
    senderProfileId: stored.senderProfileId,
    sendDelayMs: stored.sendDelayMs
  }
}

export const SMTP_PASSWORD_KEY = 'smtp.password'

/**
 * Whether there is a password here that can actually be used.
 *
 * This decrypts and throws the result away rather than checking that the
 * ciphertext exists, because the two are not the same question and the
 * difference is what the operator is shown. Ciphertext this profile cannot
 * decrypt — written under another Windows account, or carried in from a
 * profile whose key did not come with it — would otherwise show "password
 * saved" on the settings screen and fail at the first message of a run.
 *
 * Saying "no password" is the useful answer in that case: it is what the
 * screen asks them to fix, and re-entering it is a few seconds' work.
 */
export async function hasStoredPassword(): Promise<boolean> {
  return (await getSecret(SMTP_PASSWORD_KEY)) !== null
}

/** Whether this machine can encrypt at all. False on a misconfigured profile. */
export function canStoreSecrets(): boolean {
  return safeStorage.isEncryptionAvailable()
}

/**
 * Stores a secret encrypted. Used from Phase 7 for the mail-server password.
 * Passing `null` forgets it.
 */
export async function setSecret(key: string, value: string | null): Promise<void> {
  await updateStored(current => {
    const secrets = { ...(current.secrets ?? {}) }
    if (value === null) delete secrets[key]
    else {
      if (!canStoreSecrets()) throw new Error('This computer cannot store the password securely.')
      secrets[key] = safeStorage.encryptString(value).toString('base64')
    }
    return { ...current, secrets }
  })
}

/** Reads a secret back. Returns null when it was never set or cannot decrypt. */
export async function getSecret(key: string): Promise<string | null> {
  const stored = (await readStored()).secrets?.[key]
  if (!stored || !canStoreSecrets()) return null
  try {
    return safeStorage.decryptString(Buffer.from(stored, 'base64'))
  } catch {
    // Written under a different Windows account, or the profile was moved.
    return null
  }
}
