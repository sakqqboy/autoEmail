param([Parameter(Mandatory=$true)][string]$PlanFile)
$ErrorActionPreference = 'Stop'
$plan = Get-Content -LiteralPath $PlanFile -Raw | ConvertFrom-Json
$target = [IO.Path]::GetFullPath($plan.target)
$stage = [IO.Path]::GetFullPath($plan.stage)
$backup = [IO.Path]::GetFullPath($plan.backup)
$statePath = $target + '.update-state.json'
$lock = $null
$movedOld = $false
$movedNew = $false

function Write-State([string]$status, [string]$message) {
    $state = @{ status=$status; message=$message; workerPid=$PID; planFile=$PlanFile; version=$plan.version }
    $temp = $statePath + '.tmp'
    [IO.File]::WriteAllText($temp, ($state | ConvertTo-Json -Compress))
    Move-Item -LiteralPath $temp -Destination $statePath -Force
}

try {
    # All directory moves are between verified siblings of the installation.
    if ([IO.Path]::GetDirectoryName($stage) -ne [IO.Path]::GetDirectoryName($target) -or
        [IO.Path]::GetDirectoryName($backup) -ne [IO.Path]::GetDirectoryName($target) -or
        -not $stage.StartsWith($target + '.stage-', [StringComparison]::OrdinalIgnoreCase) -or
        -not $backup.StartsWith($target + '.backup-', [StringComparison]::OrdinalIgnoreCase) -or
        [IO.Path]::GetFileName($target) -notin @('TCF Connect','TCF Connect Local') -or
        $plan.version -notmatch '^\d+\.\d+\.\d+$') { throw 'Invalid update paths or version.' }
    foreach ($path in @($target, $stage, $backup)) {
        if ((Test-Path -LiteralPath $path) -and ((Get-Item -LiteralPath $path).Attributes -band [IO.FileAttributes]::ReparsePoint)) {
            throw 'The update cannot replace a linked installation folder.'
        }
    }
    $lock = [IO.File]::Open($target + '.update-lock', 'OpenOrCreate', 'ReadWrite', 'None')
    Write-State 'ready' 'Waiting for TCF Connect to close.'
    if ($plan.parentPid -gt 0) {
        $parent = Get-Process -Id $plan.parentPid -ErrorAction SilentlyContinue
        if ($parent -and -not $parent.WaitForExit(120000)) { throw 'TCF Connect is still running. Choose Quit TCF Connect from its system tray menu before updating.' }
    }
    $isLocal = [IO.Path]::GetFileName($target) -eq 'TCF Connect Local'
    $exeName = if ($isLocal) {'TCF Connect Local.exe'} else {'TCF Connect.exe'}
    $exe = Join-Path $target $exeName
    $running = @(Get-Process -Name ([IO.Path]::GetFileNameWithoutExtension($exeName)) -ErrorAction SilentlyContinue | Where-Object { $_.Path -ieq $exe })
    if ($running.Count -gt 0) { throw 'TCF Connect is still running. Save your work and choose Quit TCF Connect from its system tray menu before updating.' }
    if (-not (Test-Path -LiteralPath (Join-Path $stage 'resources/app.asar')) -or
        -not (Test-Path -LiteralPath (Join-Path $stage $exeName)) -or
        ($isLocal -ne (Test-Path -LiteralPath (Join-Path $stage 'local-build.txt'))) -or
        (Get-Content -LiteralPath (Join-Path $stage 'version.txt') -Raw).Trim() -ne $plan.version) { throw 'The staged update is incomplete.' }
    if (Test-Path -LiteralPath $backup) { throw 'The backup destination already exists.' }
    Write-State 'installing' 'Installing TCF Connect.'
    if (Test-Path -LiteralPath $target) {
        Move-Item -LiteralPath $target -Destination $backup
        $movedOld = $true
    }
    Move-Item -LiteralPath $stage -Destination $target
    $movedNew = $true
    Write-State 'installed' 'Update installed successfully.'
    if ($plan.relaunch) {
        $env:ELECTRON_RUN_AS_NODE = $null
        $child = Start-Process -FilePath $exe -WorkingDirectory $target -PassThru
        if ($child.WaitForExit(2500)) { throw 'The updated program could not start. The previous version will be restored.' }
    }
    # Keep the previous installation as a recovery copy; never touch userData.
    Remove-Item -LiteralPath $statePath -Force
    Write-Output ('Updated TCF Connect to ' + $plan.version)
} catch {
    $failure = $_.Exception.Message
    try {
        if ($movedNew -and (Test-Path -LiteralPath $target)) {
            Move-Item -LiteralPath $target -Destination $stage
        }
        if ($movedOld -and (Test-Path -LiteralPath $backup) -and -not (Test-Path -LiteralPath $target)) {
            Move-Item -LiteralPath $backup -Destination $target
        }
        if ($lock) { Write-State 'failed' $failure }
    } catch { }
    Write-Error $failure -ErrorAction Continue
    exit 1
} finally {
    if ($lock) { $lock.Dispose() }
}
