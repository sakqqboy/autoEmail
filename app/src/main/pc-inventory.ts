import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { join } from 'node:path'
import { app } from 'electron'
import { normalizePcInventory } from '../shared/pcInventory'
import type { PcInventory } from '../shared/pcSetup'

export async function readPcInventory():Promise<PcInventory> {
  const script=join(app.isPackaged?process.resourcesPath:join(app.getAppPath(),'scripts'),'pc-setup','inventory.ps1')
  const {stdout}=await promisify(execFile)(join(process.env.SystemRoot??'C:\\Windows','System32/WindowsPowerShell/v1.0/powershell.exe'),
    ['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',script],{windowsHide:true,timeout:45000,maxBuffer:256*1024,encoding:'utf8'})
  return normalizePcInventory(JSON.parse(stdout.replace(/^\uFEFF/,'')))
}
