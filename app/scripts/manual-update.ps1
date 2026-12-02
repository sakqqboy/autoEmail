$ErrorActionPreference = 'Stop'
$target = [IO.Path]::GetFullPath((Join-Path $env:LOCALAPPDATA 'Programs/TCF Connect'))
$package = $PSScriptRoot
$version = (Get-Content -LiteralPath (Join-Path $package 'version.txt') -Raw).Trim()
$runtime = (Get-Content -LiteralPath (Join-Path $package 'runtime.txt') -Raw).Trim()
try {
    if (-not (Test-Path -LiteralPath (Join-Path $target 'TCF Connect.exe'))) { throw 'TCF Connect is not installed. Use the full installer from IT.' }
    if (-not (Test-Path -LiteralPath (Join-Path $target 'runtime.txt')) -or
        (Get-Content -LiteralPath (Join-Path $target 'runtime.txt') -Raw).Trim() -ne $runtime) { throw 'This older installation needs the full installer from IT.' }
    if (Get-Process -Name 'TCF Connect' -ErrorAction SilentlyContinue) { throw 'Save your work and choose Quit TCF Connect from its system tray menu (or close the window on older versions), then run Update.bat again.' }
    $installed = (Get-Content -LiteralPath (Join-Path $target 'version.txt') -Raw).Trim()
    if ([version]$installed -gt [version]$version) { throw 'A newer version is already installed. This package will not downgrade it.' }
    $id = [guid]::NewGuid().ToString()
    $stage = $target + '.stage-' + $id
    if ([IO.Path]::GetDirectoryName($stage) -ne [IO.Path]::GetDirectoryName($target)) { throw 'Invalid update location.' }
    New-Item -ItemType Directory -Path $stage | Out-Null
    & robocopy $target $stage /E /XJ /NFL /NDL /NJH /NJS /NP | Out-Null
    if ($LASTEXITCODE -ge 8) { throw 'Could not prepare a recovery copy of the installed application.' }
    $files = Get-Content -LiteralPath (Join-Path $package 'files.json') -Raw | ConvertFrom-Json
    foreach ($file in $files) {
        $relative = [string]$file.path
        if ($relative -match '(^[/\\]|(^|[/\\])\.\.([/\\]|$)|:)' -or [IO.Path]::IsPathRooted($relative)) { throw 'Unsafe update file.' }
        $source = [IO.Path]::GetFullPath((Join-Path $package $relative))
        $destination = [IO.Path]::GetFullPath((Join-Path $stage $relative))
        if (-not $source.StartsWith($package + [IO.Path]::DirectorySeparatorChar, [StringComparison]::OrdinalIgnoreCase) -or
            -not $destination.StartsWith($stage + [IO.Path]::DirectorySeparatorChar, [StringComparison]::OrdinalIgnoreCase)) { throw 'Unsafe update path.' }
        if ((Get-FileHash -LiteralPath $source -Algorithm SHA256).Hash.ToLowerInvariant() -ne $file.sha256) { throw ('Update file is damaged: ' + $relative) }
        New-Item -ItemType Directory -Path ([IO.Path]::GetDirectoryName($destination)) -Force | Out-Null
        Copy-Item -LiteralPath $source -Destination $destination -Force
    }
    $cache = Join-Path $env:LOCALAPPDATA 'TCF Connect Updates'
    New-Item -ItemType Directory -Path $cache -Force | Out-Null
    $helper = Join-Path $cache ('install-' + $id + '.ps1')
    Copy-Item -LiteralPath (Join-Path $package 'resources/install-update.ps1') -Destination $helper
    $planFile = Join-Path $cache ('plan-' + $id + '.json')
    @{ target=$target; stage=$stage; backup=($target + '.backup-' + $id); parentPid=0; version=$version; relaunch=$true } |
        ConvertTo-Json | Set-Content -LiteralPath $planFile -Encoding UTF8
    & powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File $helper -PlanFile $planFile
    if ($LASTEXITCODE -ne 0) { throw 'The update was not completed. The previous version has been kept. Contact IT.' }
    Write-Output 'Update complete. Future updates will install automatically when TCF Connect opens.'
} catch {
    Write-Error $_.Exception.Message -ErrorAction Continue
    exit 1
}
