/** Assemble an isolated, self-contained Windows Local test installation. */
const { join, resolve, sep } = require('node:path')
const { cp, rm, writeFile, mkdir, stat, glob } = require('node:fs/promises')

const { execFileSync } = require('node:child_process')

const root = resolve(__dirname, '..')
const unpacked = join(root, 'release', 'win-unpacked')
const out = join(root, 'release', 'TCF Connect Local')
const { installOfficeVpn, uninstallOfficeVpn, vpnFailed } = require('./installer-office-vpn.cjs')
const support = require('./installer-remote-support.cjs')
const exe = 'TCF Connect Local.exe'
const version = require(join(root, 'package.json')).version

const launch = `@echo off\r\nsetlocal\r\nset "TCF_CONNECT_LOCAL_PROFILE=1"\r\nset "TCF_CONNECT_API_URL=https://kpconnext.com/api/v1"\r\nset "ELECTRON_RUN_AS_NODE="\r\nstart "" "%~dp0${exe}"\r\n`
const install = `@echo off\r\nsetlocal EnableExtensions\r\ntitle TCF Connect Local - Install\r\nset "TARGET=%LOCALAPPDATA%\\Programs\\TCF Connect Local"\r\necho Installing TCF Connect Local to %TARGET%\r\npowershell.exe -NoProfile -Command "if (Get-Process -Name 'TCF Connect Local' -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq (Join-Path $env:TARGET '${exe}') }) { exit 0 }; exit 1"\r\nif not errorlevel 1 (\r\n  echo Quit TCF Connect Local from its tray menu before installing.\r\n  if /I not "%~1"=="/silent" pause\r\n  exit /b 1\r\n)\r\nrobocopy "%~dp0." "%TARGET%" /E /PURGE /R:2 /W:1 /NFL /NDL /NJH /NJS /NP /XD "Office Collector" /XF Install.bat ${support.excludes} >nul\r\nif errorlevel 8 (echo Installation failed. & exit /b 1)\r\nif /I "%~2"=="/NoShortcuts" goto :shortcutsDone\r\npowershell -NoProfile -ExecutionPolicy Bypass -Command ^\r\n  "$t = Join-Path $env:LOCALAPPDATA 'Programs\\TCF Connect Local';" ^\r\n  "$s = New-Object -ComObject WScript.Shell;" ^\r\n  "foreach ($d in @([Environment]::GetFolderPath('Desktop'), (Join-Path $env:APPDATA 'Microsoft\\Windows\\Start Menu\\Programs'))) {" ^\r\n  "  $l = $s.CreateShortcut((Join-Path $d 'TCF Connect - Local.lnk'));" ^\r\n  "  $l.TargetPath = Join-Path $t 'Launch Local.cmd';" ^\r\n  "  $l.WorkingDirectory = $t;" ^\r\n  "  $l.IconLocation = (Join-Path $t 'icon.ico') + ',0';" ^\r\n  "  $l.Description = 'TCF Connect Local test build';" ^\r\n  "  $l.Save() }"\r\nif errorlevel 1 (echo Shortcut creation failed. & exit /b 1)\r\n:shortcutsDone\r\n${installOfficeVpn().replace(/\n/g, '\r\n')}\r\n${support.offer.replace(/\n/g, '\r\n')}\r\necho Installed. Open TCF Connect - Local and choose the Network Monitor data source.\r\nif /I not "%~1"=="/silent" pause\r\nexit /b 0\r\n${vpnFailed.replace(/\n/g, '\r\n')}\r\n`
const uninstall = `@echo off\r\nsetlocal\r\nset "TARGET=%LOCALAPPDATA%\\Programs\\TCF Connect Local"\r\necho This removes only the TCF Connect Local test app.\r\nchoice /C YN /M "Remove it"\r\nif errorlevel 2 exit /b 0\r\n${uninstallOfficeVpn}\r\n${support.uninstall(true).replace(/\n/g, '\r\n')}\r\nif exist "%TARGET%\\local-build.txt" rmdir /S /Q "%TARGET%"\r\ndel "%USERPROFILE%\\Desktop\\TCF Connect - Local.lnk" 2>nul\r\ndel "%APPDATA%\\Microsoft\\Windows\\Start Menu\\Programs\\TCF Connect - Local.lnk" 2>nul\r\necho Your Local profile in %%APPDATA%%\\tcf-connect-local was kept.\r\npause\r\n`
const readme = `TCF Connect Local ${version}\r\n\r\nOpen TCF Connect - Local to check for a signed update and start the viewer.\r\nOffice readings are displayed from Production using read-only requests.\r\nThe isolated profile is %APPDATA%\\tcf-connect-local.\r\nThe office Data Service runs on the designated office collection PC.\r\n`

async function main() {
  if (!out.startsWith(root + sep)) throw new Error('Output path must stay inside the workspace')
  await stat(join(unpacked, 'resources', 'app.asar'))
  await stat(join(root, 'node_modules', 'electron', 'dist', 'electron.exe'))
  await rm(out, { recursive: true, force: true })
  await mkdir(out, { recursive: true })
  await cp(unpacked, out, { recursive: true, filter: path => !path.endsWith('TCF Connect.exe') })
  await cp(join(root, 'node_modules', 'electron', 'dist', 'electron.exe'), join(out, exe))
  await cp(join(root, 'build', 'icon.ico'), join(out, 'icon.ico'))
  await support.buildOptional(root, out, true)
  await writeFile(join(out, 'local-build.txt'), `TCF Connect Local ${version}\n`, 'utf8')
  await writeFile(join(out, 'version.txt'), `${version}\n`, 'ascii')
  await writeFile(join(out, 'Launch Local.cmd'), launch, 'ascii')
  await writeFile(join(out, 'Install.bat'), install, 'ascii')
  await writeFile(join(out, 'Uninstall.bat'), uninstall, 'ascii')
  await writeFile(join(out, 'README.txt'), readme, 'ascii')
  const cache = join(process.env.LOCALAPPDATA, 'electron-builder', 'Cache')
  let compiler = process.env.TCF_MAKENSIS
  if (!compiler) {
    for await (const binary of glob('nsis/*/makensis.exe', { cwd: cache })) {
      compiler = join(cache, binary)
      break
    }
  }
  if (!compiler) throw new Error('Set TCF_MAKENSIS to the Windows makensis executable.')
  const setup = join(root, 'release', `TCF Connect Local ${version} Setup.exe`)
  execFileSync(compiler, ['/V2', '/DSETUP=' + setup, '/DBUNDLE=' + out, '/DVERSION=' + version,
    join(__dirname, 'local-viewer-installer.nsi')], { stdio: 'inherit' })
  console.log(`Local viewer installer ready: ${setup}`)
}

main().catch(error => { console.error(error); process.exitCode = 1 })
