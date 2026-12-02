function Read-ConsoleJson([string]$Path) {
    if (Test-Path -LiteralPath $Path -PathType Leaf) {
        Get-Content -LiteralPath $Path -Raw | ConvertFrom-Json
    }
}

function Test-ConsoleInstallProcess([int]$ProcessId, [string]$Executable) {
    if ($ProcessId -le 0) { throw 'The Data Service process ID is invalid.' }
    $helper = Join-Path $bundle 'scripts\console-patch-windows.ps1'
    $shell = Join-Path $PSHOME 'powershell.exe'
    $state = & $shell -NoProfile -NonInteractive -ExecutionPolicy Bypass -File $helper -Action ProcessState -ProcessId $ProcessId -ExpectedExecutable $Executable | ConvertFrom-Json
    if ($LASTEXITCODE -ne 0 -or $state.pid -ne $ProcessId) { throw 'Windows did not return a verified process result.' }
    if ($state.error) { throw ('Windows could not verify process ' + $ProcessId + '. ' + $state.error.message) }
    if ($state.running -isnot [bool]) { throw 'Windows did not report whether the process is running.' }
    return $state.running
}

function Stop-ConsoleForInstall {
    param([switch]$RequireWorker)
    $status = Read-ConsoleJson (Join-Path $profile 'console-status.json')
    $lock = Read-ConsoleJson (Join-Path $profile 'console-worker.lock')
    if (!$lock) {
        if ($RequireWorker) { throw 'The startup task is running but its Data Service worker could not be verified.' }
        return $false
    }
    if (!$status -or $status.installRoot -ne $destination -or
        $lock.pid -ne $status.pid -or $lock.generation -ne $status.generation) {
        throw 'The Data Service status and worker lock do not match this installation.'
    }
    $runtime = Join-Path $destination 'runtime\node.exe'
    $supervisor = Join-Path $PSHOME 'powershell.exe'
    if (!(Test-ConsoleInstallProcess $status.pid $runtime) -or !(Test-ConsoleInstallProcess $status.supervisorPid $supervisor)) {
        throw 'The Data Service worker or supervisor could not be verified. The installation was left in place.'
    }
    $requestPath = Join-Path $profile 'console-update-request.json'
    $ackPath = Join-Path $profile 'console-update-ack.json'
    $previous = Read-ConsoleJson $requestPath
    $expires = [DateTimeOffset]::UtcNow.AddSeconds(45)
    if ($previous -and [DateTimeOffset]$previous.expiresAt -gt [DateTimeOffset]::UtcNow) {
        throw 'A Data Service update request is already active.'
    }
    $id = [Guid]::NewGuid().ToString()
    @{id=$id;operation='prepare-update';installRoot=$destination;expiresAt=$expires.ToString('o')} |
        ConvertTo-Json -Compress | Set-Content -LiteralPath $requestPath -Encoding UTF8
    do {
        Start-Sleep -Milliseconds 250
        $ack = Read-ConsoleJson $ackPath
        if ($ack.id -ne $id) { continue }
        if (!$ack.stopped -or $ack.pid -ne $status.pid -or $ack.generation -ne $status.generation) {
            throw 'The worker refused the update or returned an invalid handoff acknowledgement.'
        }
        if ((Test-ConsoleInstallProcess $status.pid $runtime) -or (Test-ConsoleInstallProcess $status.supervisorPid $supervisor)) { continue }
        if ((Read-ConsoleJson $requestPath).id -ne $id) { throw 'The Data Service update request changed during handoff.' }
        Remove-Item -LiteralPath $requestPath
        return $true
    } while ([DateTimeOffset]::UtcNow -lt $expires)
    throw 'The worker and supervisor did not confirm a safe exit. Program files were left in place.'
}

function Wait-ConsoleTaskReady {
    $until = [DateTimeOffset]::UtcNow.AddSeconds(15)
    do {
        $task = Get-ScheduledTask -TaskName $plan.Name -TaskPath '\'
        Assert-ConsolePatchBootTask $task $plan ([Security.Principal.WindowsIdentity]::GetCurrent())
        if ($task.State -eq 'Ready') { return $task }
        Start-Sleep -Milliseconds 350
    } while ([DateTimeOffset]::UtcNow -lt $until)
    throw 'The verified Data Service startup task did not return to Ready.'
}

function Start-ConsoleInstalledTask([string]$Version) {
    $task = Wait-ConsoleTaskReady
    $priorGeneration = (Read-ConsoleJson (Join-Path $profile 'console-status.json')).generation
    Start-ScheduledTask -InputObject $task
    $until = [DateTimeOffset]::UtcNow.AddSeconds(45)
    do {
        Start-Sleep -Milliseconds 500
        $status = Read-ConsoleJson (Join-Path $profile 'console-status.json')
        if ($status.version -eq $Version -and $status.installRoot -eq $destination -and
            $status.generation -and $status.generation -ne $priorGeneration -and
            (Get-ScheduledTask -TaskName $plan.Name -TaskPath '\').State -eq 'Running' -and
            (Test-ConsoleInstallProcess $status.pid (Join-Path $destination 'runtime\node.exe')) -and
            (Test-ConsoleInstallProcess $status.supervisorPid (Join-Path $PSHOME 'powershell.exe'))) {
            return
        }
    } while ([DateTimeOffset]::UtcNow -lt $until)
    throw "Data Service $Version did not report a new running worker from the startup task."
}
