const { join } = require('node:path')
const { mkdir, readFile, writeFile } = require('node:fs/promises')
const { execFileSync } = require('node:child_process')

const folder = 'Optional Remote Desktop'
const setupName = 'Setup Remote Desktop.cmd'
const excludes = '/XD "' + folder + '" /XF "' + setupName + '"'
const offer = 'if /I not "%~1"=="/silent" call "%~dp0' + setupName + '"\nif errorlevel 1 exit /b 1'
function uninstall(local) {
  const target = '%LOCALAPPDATA%\\Programs\\TCF Remote Support' + (local ? ' Local' : '')
  return 'if exist "' + target + '\\TCF Remote Support.exe" del /q "' + target + '\\TCF Remote Support.exe"\n' +
    'if exist "' + target + '\\TCF Remote Support.exe" (echo Close Remote Desktop and retry. & exit /b 1)\n' +
    'if exist "' + target + '" rd "' + target + '" 2>nul'
}
async function buildOptional(root, out, local) {
  const optional = join(out, folder)
  await mkdir(optional, { recursive: true })
  const compiler = join(process.env.WINDIR, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe')
  const sources = ['Desktop.cs', 'SupportWindow.cs'].map(file => join(root, 'remote-support', file))
  execFileSync(compiler, ['/nologo', '/warnaserror', '/optimize+', '/codepage:65001', '/target:winexe', '/platform:x64',
    '/win32icon:' + join(root, 'build', 'icon.ico'), '/reference:System.Windows.Forms.dll,System.Drawing.dll,System.Net.Http.dll,System.Web.Extensions.dll',
    '/out:' + join(optional, 'TCF Remote Support.exe'), ...sources], { stdio: 'inherit' })
  // Windows PowerShell 5 requires the BOM to display Thai source correctly.
  const ps = await readFile(join(root, 'remote-support', 'setup.ps1'), 'utf8')
  await writeFile(join(optional, 'setup.ps1'), '\ufeff' + ps.replace(/^\ufeff/, ''), 'utf8')
  const cmd = ['@echo off', 'setlocal', 'powershell.exe -NoProfile -STA -ExecutionPolicy Bypass -File "%~dp0' + folder +
    '\\setup.ps1"' + (local ? ' -Local' : ''), 'exit /b %ERRORLEVEL%', ''].join('\r\n')
  await writeFile(join(out, setupName), cmd, 'ascii')
}
module.exports = { buildOptional, excludes, offer, uninstall, folder, setupName }

