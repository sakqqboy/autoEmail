import { app, ipcMain } from 'electron'
import { spawn, execFile } from 'node:child_process'
import { hostname, userInfo } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { promisify } from 'node:util'
import { pcApplications, pcDepartments, pcPlan, type PcRequest, type PcState, type PcInventory, type PcAssetReview, type PcAssetSave, type PcAssetSaved } from '../../shared/pcSetup'
import { vpnUsername } from '../../shared/profileVpn'
import { assetApiUrl, pcComputerRequest, preparePcSetup, readOfficeVpnProvisioning } from '../api/tcf-asset'
import { readPcInventory } from '../pc-inventory'
import { requireProgramAccess } from '../auth/program-access'
import { requireAccessToken, requireSignedIn } from '../auth/session'
import { ensurePcSetupMedia } from '../pc-setup-media'

const state: PcState = { machine:hostname(), user:userInfo().username, running:false, message:'', success:false, canRestart:false }
let operator: string | undefined
let inventory: {value:PcInventory; owner:string; signedInAt:number|string} | undefined
const sys = (name: string) => join(process.env.SystemRoot ?? 'C:\\Windows','System32',name)
function runWorker(job: object): Promise<void> {
  const script = join(app.isPackaged ? process.resourcesPath : join(app.getAppPath(),'scripts'),'pc-setup','worker.ps1')
  return new Promise((resolve,reject) => {
    const child = spawn(sys('WindowsPowerShell/v1.0/powershell.exe'), ['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',script], {windowsHide:true, stdio:['pipe','pipe','pipe']})
    let failure = ''
    child.on('error',reject)
    child.stdin.on('error',reject)
    createInterface({input:child.stdout}).on('line',line => {
      if (line.startsWith('STEP ')) state.message = line.slice(5,505)
      if (line.startsWith('FAIL ')) failure = line.slice(5,505)
    })
    child.stderr.resume()
    child.once('close', code => code === 0 ? resolve() : reject(new Error(failure || 'Windows could not complete PC Setup.')))
    child.stdin.end(JSON.stringify(job), 'utf8')
  })
}
function mainFrame(event: Electron.IpcMainInvokeEvent) {
  if (!event.senderFrame || event.senderFrame !== event.sender.mainFrame) throw new Error('Open PC Setup in the main window.')
  return requireSignedIn()
}
export function registerPcSetup(): void {
  ipcMain.handle('pc-setup:inspect-computer',async event=>{
    const session=mainFrame(event)
    await requireProgramAccess('pc-setup',false)
    if(state.running)throw new Error('Wait for the current PC Setup operation to finish.')
    const value=await readPcInventory()
    if(requireSignedIn().signedInAt!==session.signedInAt)throw new Error('Please sign in again.')
    const review=await pcComputerRequest<PcAssetReview>('inspect',value)
    inventory={value,owner:session.user.id,signedInAt:session.signedInAt}
    return review
  })
  ipcMain.handle('pc-setup:save-computer',async(event,input:PcAssetSave)=>{
    const session=mainFrame(event)
    await requireProgramAccess('pc-setup',true)
    if(state.running)throw new Error('Wait for the current PC Setup operation to finish.')
    if(!inventory||inventory.owner!==session.user.id||inventory.signedInAt!==session.signedInAt)throw new Error('Read this computer first.')
    return pcComputerRequest<PcAssetSaved>('save',{...input,inventory:inventory.value})
  })
  ipcMain.handle('pc-setup:status', event => {
    const owner = mainFrame(event).user.id
    return operator && owner !== operator ? { ...state, message:'', success:false, canRestart:false } : { ...state }
  })
  app.on('before-quit', event => { if (state.running) event.preventDefault() })
  ipcMain.handle('pc-setup:start', async (event, input: PcRequest) => {
    const session = mainFrame(event)
    await requireProgramAccess('pc-setup',true)
    if (state.running) throw new Error('PC Setup is already running.')
    if (!input || !['setup','clean'].includes(input.action) || input.target !== hostname()) throw new Error('Confirm the name of this computer.')
    if(!Number.isSafeInteger(input.recordId)||input.recordId<1)throw new Error('Review the computer and save its details and reason first.')
    if (input.action === 'clean' && !app.isPackaged) throw new Error('Run cleanup from the installed PC Setup on the target computer. The source launcher is for development.')
    if (!pcDepartments.includes(input.department) || !Array.isArray(input.apps) || input.apps.some(id => !Object.hasOwn(pcApplications,id))) throw new Error('Invalid department or installer.')
    const username = input.action === 'setup' ? vpnUsername(input.username) : ''
    const { action, department } = input
    operator = session.user.id
    Object.assign(state,{ running:true, message:'Preparing the operation…', success:false, canRestart:false })
    let historyStarted=false
    const record=(status:'RUNNING'|'SUCCEEDED'|'FAILED',result='')=>pcComputerRequest(`records/${input.recordId}/status`,{workstation:hostname(),operation:action,status,result:result.slice(0,500)})
    try {
      await record('RUNNING');historyStarted=true
      if (action === 'setup' && input.apps.length) {
        state.message = 'Checking the selected installers…'
        const folder = join(app.isPackaged ? process.resourcesPath : join(app.getAppPath(),'scripts'),'pc-setup')
        await ensurePcSetupMedia(folder, input.apps, assetApiUrl(), requireAccessToken(), () => {
          const active = requireSignedIn()
          if (active.signedInAt !== session.signedInAt || active.user.id !== session.user.id) throw new Error('Please sign in again.')
        })
      }
      const settings = action === 'setup' ? {
        ...pcPlan(department), vpn:await readOfficeVpnProvisioning(),
        ...await preparePcSetup(department,hostname(),username)
      } : {}
      if (requireSignedIn().signedInAt !== session.signedInAt || requireSignedIn().user.id !== operator) throw new Error('Please sign in again.')
      await runWorker({ action, department, username, apps:[...new Set(input.apps)], ...settings })
      state.success = true
      state.canRestart = action === 'setup'
      state.message = action === 'setup' ? 'INSTALLATION SUCCESSFUL' : 'Cleanup complete. Sign in to Windows with the employee’s account to start setup.'
      try { await record('SUCCEEDED') }
      catch { state.message+=' · The work completed, but its history outcome could not be saved. Contact IT before repeating the operation.' }
    } catch (error) {
      state.message = error instanceof Error ? error.message : 'PC Setup failed.'
      if(historyStarted)try { await record('FAILED',state.message) } catch { state.message+=' · The history outcome could not be saved.' }
      throw error
    } finally { state.running = false }
  })
  ipcMain.handle('pc-setup:restart', async event => {
    const owner = mainFrame(event).user.id
    await requireProgramAccess('pc-setup',true)
    if (!state.canRestart || owner !== operator || state.running) throw new Error('Finish setup first.')
    state.canRestart = false
    try { await promisify(execFile)(sys('shutdown.exe'), ['/r','/t','0'], { windowsHide:true }) }
    catch (error) { state.canRestart = true; throw error }
  })
}
