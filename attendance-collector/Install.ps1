param([switch]$NoShortcuts)
$ErrorActionPreference = 'Stop'
$destination = [IO.Path]::GetFullPath((Join-Path $env:LOCALAPPDATA 'Programs\TCF Connect Data Service'))
$source = [IO.Path]::GetFullPath($PSScriptRoot)
if ($source -eq $destination) { throw 'Run Install.cmd from the extracted download folder.' }
$exe = Join-Path $destination 'TCF Connect Data Service.exe'
$running = Get-Process -Name 'TCF Connect Data Service' -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $exe }
if ($running) { throw 'Quit the collector from the tray before installing an update.' }
New-Item -ItemType Directory -Path $destination -Force | Out-Null
Get-ChildItem -LiteralPath $source | Copy-Item -Destination $destination -Recurse -Force
if (!$NoShortcuts) {
    $shell = New-Object -ComObject WScript.Shell
    $shortcut = $shell.CreateShortcut((Join-Path ([Environment]::GetFolderPath('Desktop')) 'TCF Connect Data Service.lnk'))
    $shortcut.TargetPath = $exe
    $shortcut.WorkingDirectory = $destination
    $shortcut.Save()
    $menu = $shell.CreateShortcut((Join-Path ([Environment]::GetFolderPath('Programs')) 'TCF Connect Data Service.lnk'))
    $menu.TargetPath = $exe
    $menu.WorkingDirectory = $destination
    $menu.Save()
}
Write-Host "Installed: $exe"
Write-Host 'Open the desktop shortcut, sign in and click Start collection.'
Write-Host 'Existing queue and saved sign-in are preserved in your Windows profile.'
Write-Host 'Check the destination shown in the data service before starting collection. Existing DEV queues stay in their original profile.'
Write-Host 'The data service can stay in the tray and open again at Windows sign-in.'
