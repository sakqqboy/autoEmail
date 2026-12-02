$ErrorActionPreference = 'Stop'
$appRoot = $PSScriptRoot
$desktop = [Environment]::GetFolderPath('Desktop')
$shell = New-Object -ComObject WScript.Shell
$icon = Join-Path $appRoot 'build\icon.ico'
$productionIcon = Join-Path $env:LOCALAPPDATA 'Programs\TCF Connect\icon.ico'

foreach ($entry in @(
    @{ Name = 'TCF Connect - Local'; Script = 'Launch Local.cmd'; Icon = $icon; Description = 'Live development code and local API' },
    @{ Name = 'TCF Connect - Production'; Script = 'Launch Production.cmd'; Icon = $productionIcon; Description = 'Installed production version and production API' }
)) {
    $script = Join-Path $appRoot $entry.Script
    if (-not (Test-Path -LiteralPath $script)) { throw "Missing launcher: $script" }
    $shortcut = $shell.CreateShortcut((Join-Path $desktop ($entry.Name + '.lnk')))
    $shortcut.TargetPath = $script
    $shortcut.WorkingDirectory = $appRoot
    $shortcut.IconLocation = $(if (Test-Path -LiteralPath $entry.Icon) { $entry.Icon + ',0' } else { $icon + ',0' })
    $shortcut.Description = $entry.Description
    $shortcut.Save()
    Write-Output (Join-Path $desktop ($entry.Name + '.lnk'))
}

# Retire only the old installer-created shortcut, leaving unrelated links alone.
$oldPath = Join-Path $desktop 'TCF Connect.lnk'
if (Test-Path -LiteralPath $oldPath) {
    $old = $shell.CreateShortcut($oldPath)
    $installedExe = Join-Path $env:LOCALAPPDATA 'Programs\TCF Connect\TCF Connect.exe'
    if ($old.TargetPath -ieq $installedExe) {
        Remove-Item -LiteralPath $oldPath
    }
}
