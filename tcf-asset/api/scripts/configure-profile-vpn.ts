/** Run on the API host. Read the shared credential from a private stdin pipe. */
import { randomUUID } from 'node:crypto'
import { rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { createSecretVault } from '../src/common/secret-vault.ts'
import { loadConfig } from '../src/config.ts'

if (process.stdin.isTTY || process.argv.length !== 2) throw new Error('Supply the VPN credential through redirected stdin.')
process.stdin.setEncoding('utf8')
let input = ''
for await (const chunk of process.stdin) {
  input += chunk
  if (input.length > 2048) throw new Error('The supplied configuration is too long.')
}
let pair
try { pair = JSON.parse(input) } catch { throw new Error('Supply a JSON object with credential and psk fields.') }
const { credential, psk } = pair ?? {}
if (![credential, psk].every(value => typeof value === 'string' && value.length > 0 && value.length <= 256 && !/[\r\n\0]/.test(value)))
  throw new Error('Supply the VPN password and IPsec pre-shared key.')
const keyFile = loadConfig().configurationSecretKeyFile
const vault = createSecretVault(keyFile)
const sealed = JSON.stringify({ credential: await vault.seal(credential), psk: await vault.seal(psk) })
const target = join(dirname(keyFile), 'office-vpn.sealed')
const temporary = `${target}.${randomUUID()}.tmp`
try {
  await writeFile(temporary, `${sealed}\n`, { mode: 0o600, flag: 'wx' })
  await rename(temporary, target)
} finally {
  await rm(temporary, { force: true })
}
console.log('The API host VPN credential has been configured.')
