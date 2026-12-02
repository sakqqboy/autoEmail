/**
 * Assembles the distributable folder.
 *
 *   node scripts/make-installer.cjs
 *
 * What ships, and why it is not what electron-builder produced
 * -----------------------------------------------------------
 * electron-builder writes 'TCF Connect.exe' by taking Electron's
 * runtime and patching its icon and version information into it. That edit
 * changes the file, and Windows Smart App Control refuses to run the result:
 * not a warning that can be clicked past, a refusal. Tested on 2026-08-24
 * with Smart App Control ENFORCED:
 *
 *   builder output               BLOCKED
 *   the same file, installed     BLOCKED
 *   stock electron.exe           runs
 *   stock electron.exe, renamed  runs   (byte-for-byte identical)
 *
 * The last line is the useful one: Smart App Control judges the file's
 * contents, not its name. So the runtime ships unmodified but under the
 * application's name, and Electron finds 'resources/app.asar' beside whatever
 * executable started it, exactly as before.
 *
 * The cost is the icon. An executable's icon lives inside the executable, so
 * putting the application's icon there means editing the file, which is the
 * one thing that gets it blocked. Signing would fix it and costs money every
 * year for an internal tool. So the .exe carries Electron's icon, while the
 * shortcuts, the window and the taskbar all carry the application's.
 *
 * Why a folder and a batch file rather than a setup .exe
 * ------------------------------------------------------
 * Install.bat copies the app under the user's profile. Missing machine-level
 * VPN settings are installed by a separate elevated Windows helper.
 *
 * Nothing here weakens the machine's security settings.
 */
const { join } = require('node:path')
const { installOfficeVpn, uninstallOfficeVpn, vpnFailed } = require('./installer-office-vpn.cjs')
const support = require('./installer-remote-support.cjs')
const { cp, rm, writeFile, readFile, mkdir, stat } = require('node:fs/promises')

const appVersion = require(join(__dirname, '..', 'package.json')).version
const runtimeVersion = require(
  join(__dirname, '..', 'node_modules', 'electron', 'package.json')
).version

const root = join(__dirname, '..')
const unpacked = join(root, 'release', 'win-unpacked')
const out = join(root, 'release', 'TCF Connect')

/** The one file the shortcuts point at. Named here so nothing drifts. */
const EXE = 'TCF Connect.exe'

/** Windows-1252-safe: batch files are read in the console code page. */
const INSTALL_BAT = `@echo off
setlocal EnableExtensions
title TCF Connect - Install

rem  "Install.bat /silent" installs without waiting for a key. Used by the
rem  smoke test; a person double-clicking gets the pause.
set "QUIET="
if /I "%~1"=="/silent" set "QUIET=1"

set "TARGET=%LOCALAPPDATA%\\Programs\\TCF Connect"

echo.
echo   Installing TCF Connect
echo   to %TARGET%
echo.

rem  Never replace files while someone has an active run or unsaved work.
tasklist /NH /FO CSV /FI "IMAGENAME eq ${EXE}" 2>nul | find /I "${EXE}" >nul
if not errorlevel 1 goto :running

robocopy "%~dp0." "%TARGET%" /E /PURGE /NFL /NDL /NJH /NJS /NP /XF Install.bat Uninstall.bat README.txt ${support.excludes} >nul
if errorlevel 8 goto :failed

rem  The icon comes from icon.ico, because the executable itself is the stock
rem  Electron runtime and carries Electron's icon - see the note at the top of
rem  make-installer.cjs. It is set explicitly every time rather than left to be
rem  inherited: CreateShortcut opens any existing .lnk and keeps whatever it
rem  already held, so a stale icon path would otherwise survive forever.
powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$t = $env:LOCALAPPDATA + '\\Programs\\TCF Connect';" ^
  "$s = New-Object -ComObject WScript.Shell;" ^
  "foreach ($d in @([Environment]::GetFolderPath('Desktop'), (Join-Path $env:APPDATA 'Microsoft\\Windows\\Start Menu\\Programs'))) {" ^
  "  $l = $s.CreateShortcut((Join-Path $d 'TCF Connect - Production.lnk'));" ^
  "  $l.TargetPath = Join-Path $t 'Launch Production.cmd';" ^
  "  $l.WorkingDirectory = $t;" ^
  "  $l.IconLocation = (Join-Path $t 'icon.ico') + ',0';" ^
  "  $l.Description = 'TCF Connect - in-house tools for every department';" ^
  "  $l.Save() }"
if errorlevel 1 goto :failed

rem  Remove the old unlabelled link only if it belongs to this installation.
powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$s = New-Object -ComObject WScript.Shell;" ^
  "$exe = Join-Path ($env:LOCALAPPDATA + '\\Programs\\TCF Connect') '${EXE}';" ^
  "foreach ($d in @([Environment]::GetFolderPath('Desktop'), (Join-Path $env:APPDATA 'Microsoft\\Windows\\Start Menu\\Programs'))) {" ^
  "  $p = Join-Path $d 'TCF Connect.lnk';" ^
  "  if ((Test-Path $p) -and $s.CreateShortcut($p).TargetPath -ieq $exe) { Remove-Item -LiteralPath $p } }"

${installOfficeVpn()}
${support.offer}
echo   TCF Connect installed.
echo.
echo   A shortcut named "TCF Connect - Production" is now on your Desktop
echo   and in the Start Menu. Double-click it to run the program.
echo   Sign in with your TCG Workspace account.
echo   Shared server and mail settings are loaded automatically.
echo.
if not defined QUIET pause
exit /b 0

:running
echo   TCF Connect is running. Save your work, choose Quit TCF Connect from its tray menu, then install again.
if not defined QUIET pause
exit /b 1

${vpnFailed}

:failed
echo.
echo   Installation failed. The messages above say why.
echo.
if not defined QUIET pause
exit /b 1
`

const UNINSTALL_BAT = `@echo off
setlocal EnableExtensions
title TCF Connect - Uninstall

set "TARGET=%LOCALAPPDATA%\\Programs\\TCF Connect"

echo.
echo   This removes TCF Connect from this computer.
echo.
echo   Your settings and saved mail-server password are kept, at
echo     %APPDATA%\\tcf-connect
echo   Delete that folder too if you want them gone.
echo.
choice /C YN /M "   Remove the program"
if errorlevel 2 exit /b 0

${uninstallOfficeVpn}
${support.uninstall(false)}

del "%USERPROFILE%\\Desktop\\TCF Connect - Production.lnk" 2>nul
del "%APPDATA%\\Microsoft\\Windows\\Start Menu\\Programs\\TCF Connect - Production.lnk" 2>nul
rmdir /S /Q "%TARGET%" 2>nul

echo.
echo   Removed.
echo.
pause
exit /b 0
`

const README = `TCF Connect
===========

To install:      double-click  Install.bat
To uninstall:    double-click  Uninstall.bat

Install.bat copies the program into your own user folder
(%LOCALAPPDATA%\\Programs\\TCF Connect) and puts a shortcut on the
Desktop and in the Start Menu as "TCF Connect - Production". Outside the office,
an operation that needs the office network uses the Windows TCF VPN profile.
For a missing profile, enter your VPN username and approve any machine setup
when prompted by that operation. The profile menu also supports manual connections.

The program itself is "${EXE}" inside that folder.

Company workspace
-----------------
Sign in using your own TCG Workspace employee ID and password.
The program automatically connects to https://kpconnext.com/api/v1 and loads
the shared directory, attendance and email configuration. No separate
02-Connect-to-Server.cmd step, local database or administrator account is needed.
IT sets the shared SMTP account once in Configuration Reminders > Email >
Shared mail delivery; employees do
not enter that password. This installer contains no credentials or sessions.

If "Attendance Mail Sender" is already installed on this computer
-----------------------------------------------------------------
That was this same program under its old name. TCF Connect installs
beside it rather than over it, and Attendance Mail Sender is now one of
the tools inside it - open TCF Connect, choose HR, then Attendance Mail
Sender.

Your mail-server settings and saved password come across on the first
run; nothing has to be typed in again. Once TCF Connect works, remove
the old one with its own Uninstall.bat, or just delete its Desktop
shortcut.
`

async function main() {
  try {
    await stat(join(unpacked, 'resources', 'app.asar'))
    await stat(join(unpacked, EXE))
  } catch {
    console.error('release/win-unpacked is incomplete — run `npm run build:app` first.')
    process.exit(1)
  }

  await rm(out, { recursive: true, force: true })
  await mkdir(out, { recursive: true })

  // Everything the builder produced, minus the executable it patched.
  await cp(unpacked, out, {
    recursive: true,
    filter: (source) => !source.endsWith(EXE)
  })

  // The runtime Windows already trusts, under the name the program goes by.
  await cp(join(root, 'node_modules', 'electron', 'dist', 'electron.exe'), join(out, EXE))

  // The shortcuts' icon, since it cannot live inside the executable.
  await cp(join(root, 'build', 'icon.ico'), join(out, 'icon.ico'))
  await support.buildOptional(root, out, false)
  await cp(join(root, 'Launch Production.cmd'), join(out, 'Launch Production.cmd'))

  // Two stamps the updater relies on. `runtime.txt` is the one that matters:
  // scripts/make-update.cjs ships a partial update, and it is only safe while
  // the installed runtime is the one the new app.asar was built against.
  // Written without a trailing newline because Update.bat reads them with
  // `set /p`, which would otherwise carry stray characters into the compare.
  await writeFile(join(out, 'runtime.txt'), runtimeVersion, 'latin1')
  await writeFile(join(out, 'version.txt'), appVersion, 'latin1')

  await writeFile(join(out, 'Install.bat'), INSTALL_BAT.replace(/\n/g, '\r\n'), 'latin1')
  await writeFile(join(out, 'Uninstall.bat'), UNINSTALL_BAT.replace(/\n/g, '\r\n'), 'latin1')
  await writeFile(join(out, 'README.txt'), README.replace(/\n/g, '\r\n'), 'latin1')

  console.log(`assembled ${out}`)
  console.log(`  version ${appVersion} on Electron ${runtimeVersion}`)
  console.log(`  launched by ${EXE}`)
  console.log('  double-click Install.bat inside it to install')
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
