import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { app } from 'electron'

/**
 * Where the bundled signature templates live.
 *
 * This deliberately does NOT ask `app.isPackaged`. That flag is derived from
 * the executable's name, and this program ships under a name the builder did
 * not choose — the stock runtime, renamed, because the patched one is blocked.
 * Trusting the flag once sent the installed build looking for
 * `app.asar/templates`, which does not exist, and it failed at the first
 * screen.
 *
 * Asking the file system instead cannot go wrong the same way: the candidates
 * are tried in order and the first that is actually on disk wins, whichever
 * way the application was started.
 */
export function templatesDir(): string {
  const candidates = [
    // Installed: resources/templates, beside app.asar.
    join(process.resourcesPath, 'templates'),
    // Beside the asar, whatever the app path turns out to be.
    join(app.getAppPath(), '..', 'templates'),
    // Development: out/main/index.js -> the project's own templates folder.
    join(__dirname, '..', '..', 'templates')
  ]

  for (const dir of candidates) {
    if (existsSync(dir)) return dir
  }

  // Nothing found. Return the development path so the error names somewhere
  // meaningful rather than an empty string.
  return candidates[candidates.length - 1] as string
}

/**
 * The application icon, for the window and the taskbar.
 *
 * This is the only thing giving the window the right picture, not a spare.
 * The distributable ships the stock Electron runtime under the application`s
 * name, unmodified, because Windows Smart App Control blocks the edited copy
 * that electron-builder produces — see the note at the top of
 * `scripts/make-installer.cjs`. Unmodified means the icon compiled into it is
 * still Electron`s, so without this the window and the taskbar would show
 * Electron`s logo while the shortcuts showed the application`s.
 *
 * Tried in the same order and for the same reason as {@link templatesDir}.
 */
export function appIconPath(): string {
  const candidates = [
    // Installed: resources/icon.ico, put there by extraResources.
    join(process.resourcesPath, 'icon.ico'),
    // Beside the executable, one level above the resources folder.
    join(app.getAppPath(), '..', '..', 'icon.ico'),
    // Development: out/main/index.js -> the project's build folder.
    join(__dirname, '..', '..', 'build', 'icon.ico')
  ]

  for (const file of candidates) {
    if (existsSync(file)) return file
  }

  return candidates[candidates.length - 1] as string
}
