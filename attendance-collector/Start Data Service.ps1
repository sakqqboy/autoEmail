param([switch]$Background,[switch]$Source,[switch]$View,[string]$ProfileRoot,[switch]$ReleaseWorker,[switch]$AwaitReceiver)
$ErrorActionPreference = 'Stop'
if ($AwaitReceiver -and (!$ReleaseWorker -or !$Background -or [Console]::ReadLine() -cne 'start')) { exit 1 }
$root = [IO.Path]::GetFullPath($PSScriptRoot)
$runtime = Join-Path $root 'runtime\node.exe'
if ($Source) {
    $runtime=(Get-Command node.exe -ErrorAction Stop).Source
    $lock=Get-Content -LiteralPath (Join-Path $root 'runtime.lock.json') -Raw | ConvertFrom-Json
    $stream=[IO.File]::OpenRead($runtime); $sha=[Security.Cryptography.SHA256]::Create()
    try { $actual=([BitConverter]::ToString($sha.ComputeHash($stream))).Replace('-','').ToLowerInvariant() } finally { $stream.Dispose();$sha.Dispose() }
    if ($actual -ne $lock.sha256) { throw 'Source console requires the pinned Node runtime.' }
}
if (!(Test-Path -LiteralPath $runtime)) { throw 'The bundled Node runtime is missing. Run the complete console installer.' }
. (Join-Path $root 'scripts\console-view.ps1')
. (Join-Path $root 'scripts\console-startup.ps1')
$target=& $runtime --no-warnings (Join-Path $root 'src\target.mjs') | ConvertFrom-Json
if ($LASTEXITCODE -ne 0 -or !$target.profile) { throw 'Unable to resolve the Data Service profile.' }
$profile=Join-Path $env:APPDATA $target.profile
if ($ProfileRoot -and $ProfileRoot -ne $profile) { throw 'Launch Data Service using the Windows account used for installation.' }
$installed=Join-Path $env:LOCALAPPDATA 'Programs\TCF Connect Data Service Console'
$automatic=(!$Source -and !$target.local -and $root -ieq [IO.Path]::GetFullPath($installed) -and (Test-Path -LiteralPath (Join-Path $root 'console-patch-public.pem')))
if ($View) {
    if ($automatic) {
        $active=& $runtime --no-warnings (Join-Path $root 'src\console-update-host.mjs') --viewer-root
        if($LASTEXITCODE -ne 0 -or !$active){throw 'Unable to verify the active viewer release.'}
        . (Join-Path $active 'scripts\console-view.ps1')
    }
    $null=Start-ConsoleViewers $profile
    exit 0
}
if ($automatic -and $Background -and !$ReleaseWorker) {
    $step='check receiver account'
    try {
        $owner=[Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent())
        if ($owner.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
            $step='start receiver with standard user rights'
            . (Join-Path $root 'scripts\console-limited-receiver.ps1')
            $receiverExit=Start-ConsoleLimitedReceiver
        } else {
            $step='start update receiver'
            & $runtime --no-warnings (Join-Path $root 'src\console-update-host.mjs')
            $receiverExit=$LASTEXITCODE
        }
        if ($receiverExit -ne 0) { throw "Receiver exit code $receiverExit." }
        exit 0
    } catch {
        $detail=$_.Exception.GetBaseException()
        $version=(Get-Content -Raw -LiteralPath (Join-Path $root 'package.json') | ConvertFrom-Json).version
        @{version=$version;at=[DateTime]::UtcNow.ToString('o');step=$step;code=$detail.NativeErrorCode;detail=$detail.Message} |
            ConvertTo-Json -Compress | Set-Content -LiteralPath (Join-Path $profile 'console-boot-diagnostic.json') -Encoding UTF8
        throw
    }
}
if (Get-Process -Name 'TCF Connect Data Service' -ErrorAction SilentlyContinue) { throw 'Quit data service from the old tray menu before starting the console worker.' }
$worker = Join-Path $root 'src\console-worker.mjs'
$mutex = [Threading.Mutex]::new($false, 'Global\TCFDataServiceConsole-' + [Security.Principal.WindowsIdentity]::GetCurrent().User.Value)
try { $owned=$mutex.WaitOne(0) } catch [Threading.AbandonedMutexException] { $owned=$true }
if (!$owned) {
    $mutex.Dispose()
    if (!$Background) { $null=Start-ConsoleViewers $profile }
    exit 0
}
function Send-Command($message) {
    $bytes = [Text.Encoding]::UTF8.GetBytes(($message | ConvertTo-Json -Compress) + [Environment]::NewLine)
    $pipe = $process.StandardInput.BaseStream
    try { $pipe.Write($bytes, 0, $bytes.Length); $pipe.Flush() }
    finally { [Array]::Clear($bytes, 0, $bytes.Length) }
}
$failures = 0
try {
 while ($true) {
    $generation = [Guid]::NewGuid().ToString()
    $start = [Diagnostics.ProcessStartInfo]::new()
    $start.FileName = $runtime
    $start.Arguments = '--no-warnings "' + $worker + '"'
    $start.WorkingDirectory = $root
    $start.UseShellExecute = $false
    $start.CreateNoWindow = $true
    $start.RedirectStandardInput = $true
    $start.RedirectStandardOutput = $true
    $start.RedirectStandardError = $true
    $start.StandardOutputEncoding = [Text.UTF8Encoding]::new($false)
    $start.EnvironmentVariables['TCFDS_GENERATION'] = $generation
    $start.EnvironmentVariables['TCFDS_SUPERVISOR_PID'] = [string]$PID
    $process = [Diagnostics.Process]::Start($start)
    $lineTask = $process.StandardOutput.ReadLineAsync()
    $errorTask = $process.StandardError.ReadLineAsync()
    $armed = $false
    if (!$Background) { Write-Host "Data Service console | status / login / hpe / from-date / scanner-key / restart-password / quit" }
    $typed = ''
    while (!$process.HasExited) {
        if ($lineTask.IsCompleted) {
            $line = $lineTask.GetAwaiter().GetResult()
            if ($null -ne $line) {
                try {
                    $event = $line | ConvertFrom-Json
                    if ($event.type -eq 'arm-restart' -and $event.commandId -match '^[0-9a-f-]{36}$') {
                        $armed = $true
                        Send-Command @{action='restart-armed';commandId=$event.commandId}
                        if (!$Background) { Write-Host 'Verified TCF Connect restart: supervisor ready; waiting for durable queue shutdown.' }
                    } elseif ($event.type -eq 'message' -and !$Background) { Write-Host $event.text }
                    elseif ($event.type -eq 'event' -and !$Background) { Write-ConsoleEvent $event.record }
                } catch { if (!$Background) { Write-Host 'Unrecognized worker status.' } }
                $lineTask = $process.StandardOutput.ReadLineAsync()
            }
        }
        if ($errorTask.IsCompleted) {
            $errorLine = $errorTask.GetAwaiter().GetResult()
            if ($null -ne $errorLine) {
                # Never echo arbitrary exception payloads or credentials.
                if (!$Background) { Write-Host 'Worker reported a diagnostic. No secret output was written.' }
                $errorTask = $process.StandardError.ReadLineAsync()
            }
        }
        if (!$Background -and ![Console]::IsInputRedirected -and [Console]::KeyAvailable) {
            $key = [Console]::ReadKey($true)
            if ($key.Key -eq 'Enter') {
                Write-Host ''
                $command = $typed.Trim().ToLowerInvariant(); $typed = ''
                if ($command -in @('status','quit')) { Send-Command @{action=$command} }
                elseif ($command -in @('login','hpe')) {
                    $username = Read-Host $(if ($command -eq 'hpe') {'HPE email'} else {'TCG employee ID'})
                    $password = Read-PrivateText 'Password'
                    $otp = if ($command -eq 'hpe') { Read-PrivateText 'MFA code (Enter if not required)' } else { '' }
                    try { Send-Command @{action=$command;username=$username;password=$password;otp=$otp} }
                    finally { $password = $null; $otp = $null }
                } elseif ($command -eq 'restart-password') {
                    try {
                        $password=Read-ConsoleRestartPassword
                        Send-Command @{action=$command;password=$password}
                    } catch { Write-Host 'Restart password change cancelled.' }
                    finally { $password=$null }
                } elseif ($command -eq 'from-date') { Send-Command @{action=$command;value=(Read-Host 'Start date YYYY-MM-DD')} }
                elseif ($command -eq 'scanner-key') { $secret=Read-PrivateText 'Scanner communication key'; try { Send-Command @{action=$command;value=$secret} } finally { $secret=$null } }
                elseif ($command) { Send-Command @{action='unsupported'} }
            } elseif ($key.Key -eq 'Backspace' -and $typed.Length -gt 0) { $typed=$typed.Substring(0,$typed.Length-1); [Console]::Write("`b `b") }
            elseif (![char]::IsControl($key.KeyChar) -and $typed.Length -lt 32) { $typed += $key.KeyChar; [Console]::Write($key.KeyChar) }
        }
        Start-Sleep -Milliseconds 100
    }
    $process.WaitForExit()
    $workerPid=$process.Id
    $code=$process.ExitCode; $process.Dispose(); $process=$null
    if ($code -eq 0) { break }
    # Windows may report an abnormal process exit after the durable shutdown
    # acknowledgement. Do not launch a second generation on that same request.
    try {
        $ack=Get-Content -Raw -LiteralPath (Join-Path $profile 'console-update-ack.json') | ConvertFrom-Json
        $request=Get-Content -Raw -LiteralPath (Join-Path $profile 'console-update-request.json') | ConvertFrom-Json
        if ($ack.stopped -eq $true -and $ack.pid -eq $workerPid -and $ack.generation -ceq $generation -and
            $request.operation -ceq 'prepare-update' -and $request.installRoot -ieq $root -and
            $request.id -match '^[0-9a-f-]{36}$' -and $ack.id -ceq $request.id -and
            [DateTimeOffset]::Parse($request.expiresAt) -gt [DateTimeOffset]::UtcNow) { break }
    } catch { }
    if ($code -eq 75 -and $armed) { $failures=0; continue }
    $failures++
    if ($failures -ge 3) { throw 'Data Service could not recover after three starts. Its queues were preserved.' }
    if (!$Background) { Write-Host 'Worker ended unexpectedly; recovering from its durable queue.' }
    Start-Sleep -Seconds (2*$failures)
 }
} finally {
    if ($process -and !$process.HasExited) {
        try { $process.StandardInput.Close(); $process.WaitForExit() } catch {}
        $process.Dispose()
    }
    $mutex.ReleaseMutex(); $mutex.Dispose()
}
