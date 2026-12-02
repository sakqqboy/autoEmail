import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { createInterface } from 'node:readline'
import { vpnStageText, type ReportVpnStage, type VpnStage } from '../../shared/profileVpn'
import { BrowserWindow } from 'electron'
import type { OfficeVpnResult } from '../../shared/networkMonitor'
import type { OfficeVpnProvisioning } from '../api/tcf-asset'
import { officeConnectionsSuspended, suspendedVpnResult } from './connection-policy'

const exec=promisify(execFile)
const system32=():string=>join(process.env['SystemRoot']??'C:\\Windows','System32')

function verificationWindow(): string {
  let window = BrowserWindow.getFocusedWindow()
  if (!window) {
    const windows = BrowserWindow.getAllWindows().filter(candidate => !candidate.isDestroyed())
    window = windows.find(candidate => candidate.isVisible()) ?? windows[0] ?? null
    // A manual click can lose focus while the API resolves the profile. Give
    // Hello the app's actual HWND when the window has since moved to the tray.
    if (window?.isMinimized()) window.restore()
    if (window && !window.isVisible()) window.show()
  }
  if (!window) throw new Error('Open the TCF Connect window to confirm your identity.')
  const handle = window.getNativeWindowHandle()
  return handle.length === 8 ? handle.readBigUInt64LE().toString() : handle.readUInt32LE().toString()
}

export async function retireLegacyVpnStartup(): Promise<void> {
  if (process.platform !== 'win32') return
  const helper = join(process.resourcesPath, 'watch-office-vpn.ps1')
  if (existsSync(helper)) await exec(join(system32(), 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
    ['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',helper,'-Mode','Unregister'], { windowsHide:true,timeout:15_000 })
}

/** Fixed helper only. Windows passwords stay inside the native helper. */
export async function runOfficeVpn(action:OfficeVpnResult['action'],username?:string,signal?:AbortSignal,provisioning?:OfficeVpnProvisioning, remember = false, automatic = false, report?: ReportVpnStage):Promise<OfficeVpnResult> {
  if (action !== 'disconnect' && officeConnectionsSuspended()) return suspendedVpnResult(action)
  if(process.platform!=='win32')throw new Error('The office VPN connection requires Windows.')
  const installed=join(process.resourcesPath,'connect-office-vpn.ps1')
  const helper=existsSync(installed)?installed:join(__dirname,'..','..','scripts','connect-office-vpn.ps1')
  if(!existsSync(helper))throw new Error('The office VPN helper is missing. Update TCF Connect Local.')
  const ownerArgs = automatic ? ['-ForOfficeRequest'] : action === 'connect' ? ['-OwnerWindow', verificationWindow()] : []
  let output:string
  let lines: ReturnType<typeof createInterface> | undefined
  try {
    const task=exec(join(system32(),'WindowsPowerShell','v1.0','powershell.exe'),
      ['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',helper,'-Action',action,...ownerArgs,...(username?['-Username',username]:[]),...(remember?['-Remember']:[]),...(report?['-ReportProgress']:[])],
      {windowsHide:true,timeout:300_000,maxBuffer:16384,signal})
    if (report && task.child.stderr) {
      lines = createInterface({input:task.child.stderr, crlfDelay:Infinity})
      lines.on('line', line => {
        if (!line.startsWith('TCF_STAGE ')) return
        const stage = line.slice(10)
        if (Object.prototype.hasOwnProperty.call(vpnStageText, stage)) report(stage as VpnStage)
      })
    }
    if (provisioning) {
      // Only the private pipe receives the secret. PowerShell never echoes it.
      task.child.stdin?.on('error', () => { /* child can exit before reading on setup failure */ })
      task.child.stdin?.end(JSON.stringify(provisioning) + '\n', 'utf8')
    }
    output=(await task).stdout
  }catch(error){
    const value=error as {stdout?:unknown}
    if(typeof value.stdout!=='string'||!value.stdout.trim())throw new Error('Windows could not complete the office VPN connection.')
    output=value.stdout
  } finally {
    lines?.close()
  }
  try {
    const value=JSON.parse(output.replace(/^\uFEFF/,'').trim()) as OfficeVpnResult
    if(value.profile!=='TCF VPN'||value.action!==action||typeof value.ok!=='boolean'||typeof value.message!=='string'||
      typeof value.connected!=='boolean'||typeof value.needsCredentials!=='boolean')throw new Error()
    return value
  }catch{throw new Error('The office VPN helper returned an invalid response.')}
}
export const connectOfficeVpn=():Promise<OfficeVpnResult>=>runOfficeVpn('connect')
export const disconnectOfficeVpn=():Promise<OfficeVpnResult>=>runOfficeVpn('disconnect')
