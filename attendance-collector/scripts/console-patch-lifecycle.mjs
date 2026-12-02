import { readFile, writeFile, unlink } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'
import { randomUUID } from 'node:crypto'
import { setTimeout as pause } from 'node:timers/promises'
import { fileHash } from '../src/console-patch.mjs'
const exec = promisify(execFile)
const readJson = async path => JSON.parse((await readFile(path, 'utf8')).replace(/^\uFEFF/, ''))
// Windows uses query-only access and checks the executable and account on
// every live result. Neither signal-0 nor SYNCHRONIZE rights are necessary.
export async function consoleProcessAlive(pid, expectedExecutable, { env = process.env } = {}) {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false
  if (process.platform !== 'win32') {
    try { process.kill(pid, 0); return true } catch (error) { if (error.code === 'ESRCH') return false; throw error }
  }
  const shell = join(env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe')
  const helper = fileURLToPath(new URL('./console-patch-windows.ps1', import.meta.url))
  const { stdout } = await exec(shell, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', helper, '-Action', 'ProcessState', '-ProcessId', String(pid), '-ExpectedExecutable', resolve(expectedExecutable)], { env, windowsHide: true, timeout: 15000, maxBuffer: 16384 })
  const state = JSON.parse(stdout.replace(/^\uFEFF/, ''))
  if (state.pid === pid && state.error) {
    const failure = new Error('Cannot verify console process ' + pid + ': ' + state.error.message)
    failure.processInspection = { pid, expectedExecutable: resolve(expectedExecutable), queryAccess: state.queryAccess, callerSid: state.callerSid, callerSession: state.callerSession, nativeCode: state.error.nativeCode, operation: state.error.operation }
    throw failure
  }
  if (state.pid !== pid || typeof state.running !== 'boolean') throw Error('Invalid read-only process check result.')
  return state.running
}
// A check returns true when ready, otherwise its last unmet condition is
// retained for the installer even after rollback replaces the status files.
async function until(stage, check, seconds) {
  const end = Date.now() + seconds * 1000
  let result
  do {
    result = await check()
    if (result === true) return
    await pause(300)
  } while (Date.now() < end)
  const detail = typeof result === 'string' ? ' ' + result : ''
  throw Error(stage + ' timed out after ' + seconds + ' seconds.' + detail)
}

export function windowsConsoleLifecycle({ installRoot, profileRoot, taskEdition, taskControl, env = process.env, readySeconds = 120, enableAutomatic=false }) {
  let launchedSupervisor
  let scheduled = false
  const statusPath = join(profileRoot, 'console-status.json')
  const helper = new URL('./console-patch-windows.ps1', import.meta.url)
  const shell = join(env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe')
  const runtime = join(installRoot, 'runtime/node.exe')
  const alive = (pid, executable = runtime) => consoleProcessAlive(pid, executable, { env })
  async function windows(action) {
    const args = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', fileURLToPath(helper), '-Action', action, '-InstallRoot', installRoot, '-ProfileRoot', profileRoot]
    if (taskEdition) args.push('-TaskEdition', taskEdition)
    try {
      const { stdout } = await exec(shell, args, { env, windowsHide: true, timeout: 60000, maxBuffer: 16384 })
      return stdout.trim() ? JSON.parse(stdout.replace(/^\uFEFF/, '')) : null
    } catch (error) {
      const detail = error.stderr?.trim().split(/\r?\n/)[0]
      if (detail) throw new Error(action + ': ' + detail, { cause: error })
      throw error
    }
  }
  const controlTask = taskControl ?? windows
  const taskState = () => controlTask('BootTaskState')
  async function startWorker() {
    if (scheduled) {
      await controlTask('StartBootTask')
    } else {
      launchedSupervisor = (await windows('StartWorker')).pid
    }
  }
  async function stopWorker() {
    let status, lock
    try { status = await readJson(statusPath) } catch {}
    try { lock = await readJson(join(profileRoot, 'console-worker.lock')) } catch {}
    if (lock && (lock.pid !== status?.pid || lock.generation !== status?.generation) && await alive(lock.pid)) {
      throw Error('An unverified worker is still starting; refusing to replace its files.')
    }
    if (!status) {
      if (scheduled) throw Error('The running startup task has no verified worker status.')
      return { running: false }
    }
    if (resolve(status.installRoot).toLowerCase() !== resolve(installRoot).toLowerCase()) throw Error('Worker profile belongs to another installation.')
    if (!await alive(status.pid)) {
      if (scheduled && (await taskState()).state !== 'Ready') throw Error('The startup task has not finished and its worker could not be verified.')
      return { running: false, generation: status.generation }
    }
    if (!await alive(status.supervisorPid, shell)) throw Error('Could not verify the live Data Service supervisor.')
    const id = randomUUID()
    await writeFile(join(profileRoot, 'console-update-request.json'), JSON.stringify({ id, operation: 'prepare-update', installRoot, expiresAt: new Date(Date.now() + 45000).toISOString() }))
    await until('Stopping the previous worker', async () => {
      let ack; try { ack = await readJson(join(profileRoot, 'console-update-ack.json')) } catch { return false }
      return ack.id === id && ack.stopped === true && ack.generation === status.generation && ack.pid === status.pid && !await alive(status.pid) && !await alive(status.supervisorPid, shell)
    }, 45)
    // Legacy workers accept any unexpired request for this installation.
    // Consume our completed handoff before starting either the update or a
    // rollback, so a replacement cannot drain itself on the previous request.
    const requestPath = join(profileRoot, 'console-update-request.json')
    const completedRequest = await readJson(requestPath)
    if (completedRequest.id !== id) throw Error('The console handoff request changed; refusing to replace the installation.')
    await unlink(requestPath)
    if (scheduled) await until('Waiting for the previous startup task to exit', async () => (await taskState()).state === 'Ready', 30)
    return { running: true, generation: status.generation }
  }
  return {
    async stop() {
      if (taskEdition) {
        const task = await taskState()
        if(enableAutomatic && (!task.callerAdministrator || !['Running','Ready'].includes(task.state))) throw Error('An existing Production startup task and its original administrator account are required to enable automatic updates.')
        scheduled = task.state === 'Running'
        if (scheduled && !task.callerAdministrator) {
          throw Error('This console is running before sign-in through Task Scheduler. Use Run as administrator as the same Windows account, then approve the Windows prompt.')
        }
        if (task.state && !['Running', 'Ready'].includes(task.state)) throw Error('The Data Service startup task is not ready for an update.')
      }
      // A refused/expired drain leaves the installed program untouched.
      const prior = await stopWorker()
      prior.scheduled = scheduled
      try { prior.viewer = (await windows('CloseViewers')).closed > 0 }
      catch (error) { if (prior.running) await startWorker(); throw error }
      return prior
    },
    async start({ prior, version, rollback = false }) {
      scheduled = rollback ? prior.scheduled : prior.scheduled || enableAutomatic
      if (prior.running || (enableAutomatic && !rollback)) {
        const startedAt = Date.now()
        await startWorker()
        await until('Starting Data Service ' + version, async () => {
          if (enableAutomatic && !rollback) {
            let diagnostic
            try { diagnostic = await readJson(join(profileRoot, 'console-boot-diagnostic.json')) } catch {}
            if (diagnostic?.version === version && Date.parse(diagnostic.at) >= startedAt) {
              throw Error('Data Service startup failed at ' + diagnostic.step + ': ' + diagnostic.detail + (diagnostic.code ? ' (Windows ' + diagnostic.code + ')' : ''))
            }
          }
          let status
          try { status = await readJson(statusPath) } catch { return 'Waiting for worker status.' }
          if (status.version !== version || status.generation === prior.generation) return 'The new worker has not reported its version and generation.'
          if (resolve(status.installRoot).toLowerCase() !== resolve(installRoot).toLowerCase()) return 'The worker reported a different installation directory.'
          if (!rollback) {
            let monitor
            try { monitor = await readJson(join(profileRoot, 'console-monitors.json')) } catch { return 'Waiting for the monitor snapshot.' }
            if (monitor.service?.version !== version || monitor.service.state !== 'running') return 'The monitor has not confirmed the running version.'
          }
          if (enableAutomatic && !rollback) {
            let receiver
            try { receiver = await readJson(join(profileRoot,'console-update-receiver.json')) } catch { return 'The automatic update receiver has not registered.' }
            if (receiver.bootstrap !== version || receiver.supervisorPid !== status.supervisorPid) return 'The automatic update receiver does not match the new supervisor.'
          }
          if (!await alive(status.pid)) return 'The reported worker has exited.'
          if (!await alive(status.supervisorPid, shell)) return 'The reported supervisor has exited.'
          if (scheduled && (await taskState()).state !== 'Running') return 'The verified startup task is not running.'
          return true
        }, readySeconds)
      }
      if (prior.viewer || (enableAutomatic && !rollback)) {
        await windows('StartViewer')
        if (!rollback) {
          const entry = join(installRoot, 'scripts/console-monitor-view.ps1'), hash = await fileHash(entry)
          const keys = version.localeCompare('1.8.7', undefined, { numeric:true }) >= 0 ? ['connectivity','equipment'] : [null]
          await until('Opening the Data Service control windows', async () => {
            const pids = new Set()
            for (const key of keys) {
              let viewer
              const label = key ?? 'dashboard'
              try { viewer = await readJson(join(profileRoot, key ? 'console-viewer-'+key+'.json' : 'console-viewer.json')) } catch { return 'Waiting for the ' + label + ' window.' }
              if (viewer.version !== version || (key && viewer.key !== key) || resolve(viewer.script).toLowerCase() !== resolve(entry).toLowerCase() || viewer.sha256 !== hash) return 'The ' + label + ' window has not confirmed the new release.'
              if (pids.has(viewer.pid) || !await alive(viewer.pid, shell)) return 'The ' + label + ' window has no distinct live process.'
              pids.add(viewer.pid)
            }
            return true
          }, Math.max(readySeconds,75))
        }
      }
    },
    async stopNew() {
      await stopWorker()
      if (scheduled && (await taskState()).state !== 'Ready') throw Error('The startup task is still running. Refusing to restore program files over it.')
      if (launchedSupervisor && await alive(launchedSupervisor, shell)) await until('Stopping the replacement supervisor', async () => !await alive(launchedSupervisor, shell), 12)
      await windows('CloseViewers')
    }
  }
}
