param([switch]$NoShortcuts,[switch]$NoLaunch,[switch]$ConfigureHpe,[switch]$ConfigureIapf,[switch]$NewOfficeServerSetup)
$ErrorActionPreference = 'Stop'
# Pin Windows PowerShell modules even when a PowerShell 7 parent supplied its module path.
foreach ($module in @('Microsoft.PowerShell.Utility','Microsoft.PowerShell.Security','Microsoft.PowerShell.Management')) {
    Import-Module (Join-Path $PSHOME ('Modules\'+$module+'\'+$module+'.psd1')) -ErrorAction Stop
}
$bundle = [IO.Path]::GetFullPath($PSScriptRoot)
$fileOnly=$NoShortcuts -and $NoLaunch
$legacy = Join-Path $env:LOCALAPPDATA 'Programs\TCF Connect Data Service\TCF Connect Data Service.exe'
if (Get-Process -Name 'TCF Connect Data Service' -ErrorAction SilentlyContinue) {
    throw 'First migration: choose Quit data service in the old tray menu, then rerun this text installer. The old version has no safe console-update receiver.'
}
$manifest = Get-Content -LiteralPath (Join-Path $bundle 'SHA256.json') -Raw | ConvertFrom-Json
foreach ($entry in $manifest) {
    $path = [IO.Path]::GetFullPath((Join-Path $bundle $entry.file))
    if (!$path.StartsWith($bundle.TrimEnd('\')+'\',[StringComparison]::OrdinalIgnoreCase)) { throw 'Invalid package path.' }
    if ((Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash -ne $entry.sha256) { throw ('Package verification failed: '+$entry.file) }
}
$node = Join-Path $bundle 'runtime\node.exe'
$runtimeLock=Get-Content -LiteralPath (Join-Path $bundle 'runtime.lock.json') -Raw | ConvertFrom-Json
$signature=Get-AuthenticodeSignature -LiteralPath $node
if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Subject -notmatch '(^|, )O=OpenJS Foundation(,|$)' -or
    (Get-FileHash -LiteralPath $node -Algorithm SHA256).Hash -ne $runtimeLock.sha256) { throw 'The bundled Node runtime publisher or expected hash could not be verified.' }
$target = & $node --no-warnings (Join-Path $bundle 'src\target.mjs') | ConvertFrom-Json
if ($LASTEXITCODE -ne 0 -or $target.profile -notin @('TCF Attendance Collector','TCF Connect Data Service DEV','TCF Attendance Collector Live Local')) { throw 'Invalid console destination.' }
$edition=if($target.local){'DEV'}else{'Production'}
$newOfficePassword = $NewOfficeServerSetup -and !$target.local -and !$fileOnly
if ($newOfficePassword -and [Environment]::MachineName -ine 'TCF-ITSERVER') {
    throw 'Run this office installer on TCF-ITSERVER (192.168.1.40).'
}
$name=if($target.local){'TCF Connect Data Service Console DEV'}else{'TCF Connect Data Service Console'}
$destination=[IO.Path]::GetFullPath((Join-Path $env:LOCALAPPDATA ('Programs\'+$name)))
$profile=Join-Path $env:APPDATA $target.profile
if ($bundle -eq $destination) { throw 'Run this installer from the extracted release folder.' }
. (Join-Path $bundle 'scripts\console-startup.ps1')
if (!$fileOnly) {
    $principal=[Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent())
    if (!$principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { throw 'Right-click Install Console.cmd and choose Run as administrator using the same Windows account that will run Data Service.' }
    Import-Module (Join-Path $PSHOME 'Modules\ScheduledTasks\ScheduledTasks.psd1') -ErrorAction Stop
    $otherEdition=if($target.local){'Production'}else{'DEV'}
    if (Get-ScheduledTask -TaskName "TCF Connect Data Service $otherEdition" -TaskPath '\' -ErrorAction SilentlyContinue) { throw 'This computer has a Data Service boot task for the other edition. Use a separate machine or remove that task before switching editions.' }
    $plan=New-ConsoleBootPlan $destination $profile $edition
}
. (Join-Path $bundle 'scripts\console-install-handoff.ps1')
$installedTarget = Join-Path $destination 'target.json'
if ((Test-Path -LiteralPath $installedTarget -PathType Leaf) -and
    (Get-FileHash -LiteralPath $installedTarget).Hash -ne (Get-FileHash -LiteralPath (Join-Path $bundle 'target.json')).Hash) {
    throw 'This installer does not match the existing Data Service destination.'
}
$priorPackage = Read-ConsoleJson (Join-Path $destination 'package.json')
$newPackage = Read-ConsoleJson (Join-Path $bundle 'package.json')
$taskBefore = $null
if (!$fileOnly) {
    $taskBefore = Get-ScheduledTask -TaskPath '\' -ErrorAction Stop | Where-Object TaskName -eq $plan.Name
    if ($taskBefore) { Assert-ConsolePatchBootTask $taskBefore $plan ([Security.Principal.WindowsIdentity]::GetCurrent()) }
    if ($taskBefore.State -eq 'Running' -and $NoLaunch) { throw 'An active startup task requires starting Data Service again after the update.' }
}
Write-Host 'Verified console package. Preparing a safe update of Data Service only.'
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$parentDir = Split-Path -Parent $destination
New-Item -ItemType Directory -Path $parentDir -Force | Out-Null
$stage = Join-Path $parentDir ('TCF Data Service stage '+[Guid]::NewGuid().ToString())
$backup = $destination+'.backup-'+$stamp
$rootPrefix=[IO.Path]::GetFullPath($parentDir).TrimEnd('\')+'\'
foreach ($candidate in @($destination,$stage,$backup)) {
    if (![IO.Path]::GetFullPath($candidate).StartsWith($rootPrefix,[StringComparison]::OrdinalIgnoreCase)) { throw 'Update path escaped the installation folder.' }
}
New-Item -ItemType Directory -Path $stage | Out-Null
foreach ($entry in $manifest) {
    $from=Join-Path $bundle $entry.file; $to=Join-Path $stage $entry.file
    New-Item -ItemType Directory -Path (Split-Path -Parent $to) -Force | Out-Null
    Copy-Item -LiteralPath $from -Destination $to
}
Copy-Item -LiteralPath (Join-Path $bundle 'SHA256.json') -Destination $stage
# # Existing profiles retain their ACL and DPAPI identity. Restrict new profiles.
$sid=[Security.Principal.WindowsIdentity]::GetCurrent().User
if (Test-Path -LiteralPath $profile) {
    $owner=(Get-Acl -LiteralPath $profile).GetOwner([Security.Principal.SecurityIdentifier])
    if ($owner -ne $sid) { throw 'Use the original Windows owner account for the existing Data Service profile.' }
} else {
    New-Item -ItemType Directory -Path $profile -Force | Out-Null
    $acl=[Security.AccessControl.DirectorySecurity]::new()
    $acl.SetOwner($sid); $acl.SetAccessRuleProtection($true,$false)
    foreach ($identity in @($sid,[Security.Principal.SecurityIdentifier]::new('S-1-5-18'))) {
        $rule=[Security.AccessControl.FileSystemAccessRule]::new($identity,'FullControl','ContainerInherit,ObjectInherit','None','Allow')
        $acl.AddAccessRule($rule)
    }
    Set-Acl -LiteralPath $profile -AclObject $acl
}
$validator=Join-Path $bundle 'scripts\validate-console-profile.mjs'
$saved=& $node --no-warnings $validator | ConvertFrom-Json
if ($LASTEXITCODE -ne 0) { throw 'Profile validation failed. The previous installation and original encrypted files remain available.' }
$setup=$null
if (!$fileOnly -and ($newOfficePassword -or $saved.needsLogin -or $saved.needsRestartPassword -or $ConfigureHpe -or (!$target.local -and ($saved.needsIapfKey -or $ConfigureIapf)))) {
    $setup=@{}
    try {
        if ($saved.needsLogin) {
            $setup.username=Read-Host "TCG Workspace username (IT Full Network Monitor, $edition)"
            $setup.password=Read-PrivateText 'TCG Workspace password'
        }
        if ($newOfficePassword -or $saved.needsRestartPassword) {
            $setup.restartPassword = Read-ConsoleRestartPassword -AllowGenerate:$newOfficePassword
        }
        if ($newOfficePassword -and !$setup.restartPassword) {
            $bytes = New-Object byte[] 18
            $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
            try {
                $rng.GetBytes($bytes)
                $setup.restartPassword = [Convert]::ToBase64String($bytes).Replace('+','-').Replace('/','_')
            } finally { $rng.Dispose(); [Array]::Clear($bytes,0,$bytes.Length) }
            Add-Type -AssemblyName System.Windows.Forms
            $answer = [Windows.Forms.MessageBox]::Show(
                ("Save this new Data Service restart password in your password manager." + [Environment]::NewLine +
                 [Environment]::NewLine + $setup.restartPassword + [Environment]::NewLine + [Environment]::NewLine +
                 "Choose OK after saving it. Setup will activate it on this computer."),
                'TCF-ITSERVER | New restart password','OKCancel','Information')
            if ($answer -ne 'OK') { throw 'Setup cancelled before setting the new restart password.' }
        }
        if ($ConfigureHpe -or $saved.needsLogin) {
            $email=Read-Host 'HPE Instant On email (Enter to keep or skip HPE)'
            if ($email) {
                $setup.hpe=@{email=$email;password=(Read-PrivateText 'HPE password');otp=(Read-PrivateText 'HPE MFA code (Enter if not required)')}
            }
        }
        if (!$target.local -and ($saved.needsIapfKey -or $ConfigureIapf)) {
            $iapfKey = Read-PrivateText 'IAPF scanner communication key (Enter to keep or skip IAPF)'
            if ($iapfKey) {
                $number = 0
                if ($iapfKey -notmatch '^\d{1,10}$' -or ![int]::TryParse($iapfKey,[ref]$number)) { throw 'Invalid IAPF scanner communication key.' }
                $setup.iapfKey = $iapfKey
            }
        }
    } catch { $setup.Clear(); throw } finally { $confirmation=$null; $iapfKey=$null }
}
# Collect operator input and register a missing startup task before taking the worker offline.
if (!$fileOnly -and !$taskBefore) { Register-ConsoleBootTask $plan }
$moved = $false
$installed = $false
$stopped = Stop-ConsoleForInstall -RequireWorker:($taskBefore.State -eq 'Running')
try {
    if (!$fileOnly) { $null = Wait-ConsoleTaskReady }
    if ($setup) {
        $priorEncoding=$OutputEncoding
        try {
            $OutputEncoding=[Text.UTF8Encoding]::new($false)
            $saved=$setup | ConvertTo-Json -Compress | & $node --no-warnings $validator --setup | ConvertFrom-Json
            if ($LASTEXITCODE -ne 0 -or !$saved.profileReady -or $saved.needsLogin -or $saved.needsRestartPassword) { throw 'Initial Data Service setup is incomplete.' }
        } finally { $setup.Clear(); $OutputEncoding=$priorEncoding }
    }
    if (Test-Path -LiteralPath $destination) {
        Move-Item -LiteralPath $destination -Destination $backup
        $moved = $true
    }
    Move-Item -LiteralPath $stage -Destination $destination
    $installed = $true
    if (!$fileOnly -and !$NoLaunch) { Start-ConsoleInstalledTask $newPackage.version }
} catch {
    $failure = $_
    try {
        if ($installed) {
            if (!$fileOnly -and !$NoLaunch) {
                $current = Get-ScheduledTask -TaskName $plan.Name -TaskPath '\'
                $null = Stop-ConsoleForInstall -RequireWorker:($current.State -eq 'Running')
                $null = Wait-ConsoleTaskReady
            }
            Move-Item -LiteralPath $destination -Destination $stage
        }
        if ($moved) { Move-Item -LiteralPath $backup -Destination $destination }
        if ($stopped -and !$fileOnly) { Start-ConsoleInstalledTask $priorPackage.version }
    } catch {
        throw ('Data Service recovery needs attention. Backup path: ' + $backup + '. ' + $_.Exception.Message)
    }
    throw $failure
}
if (!$NoShortcuts) {
    $shell=New-Object -ComObject WScript.Shell
    foreach ($folder in @([Environment]::GetFolderPath('Desktop'),[Environment]::GetFolderPath('Programs'))) {
        $shortcut=$shell.CreateShortcut((Join-Path $folder ($name+'.lnk')))
        $shortcut.TargetPath=Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
        $shortcut.Arguments='-NoProfile -ExecutionPolicy Bypass -File "'+(Join-Path $destination 'Start Data Service.ps1')+'" -View'
        $shortcut.WorkingDirectory=$destination; $shortcut.Save()
    }
}
Write-Host ('Installed: '+$destination)
$runKey='HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'
$priorStartup=(Get-ItemProperty -LiteralPath $runKey -Name 'TCF Connect Data Service' -ErrorAction SilentlyContinue).'TCF Connect Data Service'
if (!$fileOnly -and $priorStartup -and ($priorStartup -like ('*'+$destination+'*') -or (!$target.local -and $priorStartup -like ('*'+$legacy+'*')))) {
    Remove-ItemProperty -LiteralPath $runKey -Name 'TCF Connect Data Service'
}
Write-Host ('Previous console program retained at: '+$(if($moved){$backup}else{'No previous console installation'}))
if (!$fileOnly) {
    Write-Host "Automatic collection configured for $edition, including startup before Windows sign-in."
    if (!$NoLaunch) { & (Join-Path $destination 'Start Data Service.ps1') -View }
}
