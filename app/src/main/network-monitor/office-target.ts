import { isIPv4 } from 'node:net'
import { execFile } from 'node:child_process'
import { join } from 'node:path'
import { promisify } from 'node:util'
import type { ModuleId } from '../../shared/departments'
import { requireProgramAccess } from '../auth/program-access'
import { ensureOfficeAccess } from './office-demand'

export function isOfficeHost(host: string): boolean {
  const name = host.trim().toLowerCase().replace(/\.$/, '')
  return name === 'tcfserver' || name === 'tcf-nas' || (isIPv4(name) && name.startsWith('192.168.1.'))
}

export async function requireOfficeHost(host: string): Promise<void> {
  if (isOfficeHost(host)) await ensureOfficeAccess()
}

/** Windows UNC and extended UNC paths. Local files never start a network check. */
export async function requireOfficeFile(path: string, program?: ModuleId): Promise<void> {
  const drive = /^(?:\\\\\?\\)?([a-z]):[/\\]/i.exec(path)?.[1]?.toUpperCase()
  if (process.platform === 'win32' && drive && drive + ':' !== (process.env.SystemDrive ?? 'C:').toUpperCase()) {
    const powershell = join(process.env.SystemRoot ?? 'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe')
    // Only a drive letter from the expression above can enter this command.
    const command = `$p = (Get-SmbMapping -LocalPath '${drive}:' -ErrorAction SilentlyContinue).RemotePath; if (!$p) { $p = (Get-ItemProperty 'HKCU:\\Network\\${drive}' -ErrorAction SilentlyContinue).RemotePath }; [Console]::Write([string]$p)`
    try {
      const { stdout } = await promisify(execFile)(powershell, ['-NoProfile','-NonInteractive','-Command',command], { windowsHide:true,timeout:8000 })
      path = stdout.trim() + '\\'
    } catch { return } // The normal filesystem operation still handles an unavailable drive.
  }
  const unc = /^[/\\]{2}(?:\?[/\\]UNC[/\\])?([^/\\]+)[/\\]/i.exec(path)
  if (!unc || !isOfficeHost(unc[1])) return
  if (program) await requireProgramAccess(program)
  await requireOfficeHost(unc[1])
}
