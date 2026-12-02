[CmdletBinding()]
param([ValidateSet('setup','clean')][string]$Action,[string]$OwnerSid,[string]$Selection='none')
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'cleanup.ps1')
. (Join-Path $PSScriptRoot 'inventory.ps1')
. (Join-Path $PSScriptRoot 'connections.ps1')

function Install-SelectedApps {
    $manifest=Get-Content -Raw -LiteralPath (Join-Path $PSScriptRoot 'installers.json') | ConvertFrom-Json
    if ($Selection -eq 'none') { return }
    foreach ($name in $Selection.Split('-')) {
        if ($name -notin 'chrome','foxit','emclient') { throw 'Unknown installer.' }
        $entry=$manifest.$name
        $file=Join-Path (Join-Path $PSScriptRoot 'media') $entry.file
        if ((Get-FileHash -LiteralPath $file).Hash -ne $entry.sha256) { throw "Installer checksum mismatch: $name" }
        Write-Host "Installing $name"
        $args='/quiet /norestart'
        $exe=$file
        if ($file.EndsWith('.msi')) { $exe="$env:SystemRoot\System32\msiexec.exe"; $args='/i "'+$file+'" /qn /norestart REBOOT=ReallySuppress ALLUSERS=1' }
        $process=Start-Process $exe -ArgumentList $args -Wait -PassThru
        if ($process.ExitCode -notin 0,3010) { throw "Installer failed for $name (code $($process.ExitCode))." }
        $display=@{ chrome='Google Chrome'; foxit='Foxit PDF Reader'; emclient='eM Client' }[$name]
        $registered=Get-ItemProperty 'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*','HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*' -ErrorAction SilentlyContinue | Where-Object DisplayName -like ($display+'*')
        if (!$registered) { throw "Installer exited but Windows did not register $display for this machine." }
    }
}
function Set-Workstation {
    . (Join-Path (Split-Path $PSScriptRoot) 'install-office-vpn.ps1')
    $hostsFile=Join-Path $env:SystemRoot 'System32\drivers\etc\hosts'
    Update-OfficeHosts $hostsFile
    if (!(Update-OfficeHosts $hostsFile -CheckOnly)) { throw 'Could not verify hosts entries.' }
    if (!(Test-OfficePolicy)) {
        & "$env:SystemRoot\System32\reg.exe" add 'HKLM\SYSTEM\CurrentControlSet\Services\PolicyAgent' /f /v AssumeUDPEncapsulationContextOnSendRule /t REG_DWORD /d 2 | Out-Null
        if ($LASTEXITCODE -or !(Test-OfficePolicy)) { throw 'Could not configure the VPN IPsec NAT rule.' }
    }
    $features=@(Get-WindowsOptionalFeature -Online | Where-Object FeatureName -like 'SMB1Protocol*')
    if (!$features.Count) { throw 'SMB 1.0/CIFS is unavailable on this Windows edition.' }
    foreach ($feature in $features) {
        if ($feature.State -notin 'Enabled','EnablePending') { Enable-WindowsOptionalFeature -Online -FeatureName $feature.FeatureName -All -NoRestart | Out-Null }
    }
    $missing=@(Get-WindowsOptionalFeature -Online | Where-Object { $_.FeatureName -like 'SMB1Protocol*' -and $_.State -notin 'Enabled','EnablePending' })
    if ($missing.Count) { throw ('SMB feature incomplete: '+($missing.FeatureName -join ', ')) }
    Start-Process (Join-Path $env:SystemRoot 'System32\OptionalFeatures.exe')
    Set-TimeZone -Id 'SE Asia Standard Time'
    if ((Get-TimeZone).Id -ne 'SE Asia Standard Time') { throw 'Windows time zone was not set.' }
    foreach ($tag in @('en-US','th-TH')) {
        $basic=Get-WindowsCapability -Online -Name ('Language.Basic~~~'+$tag+'~*')
        if (!$basic.Name) { throw "No Windows language capability: $tag" }
        if ($basic.State -ne 'Installed') { Add-WindowsCapability -Online -Name $basic.Name | Out-Null }
    }
    if (Get-Command Get-InstalledLanguage -ErrorAction SilentlyContinue) {
        foreach ($lang in @(Get-InstalledLanguage)) {
            if ($lang.LanguageId -notmatch '^(th|en)(-|$)') { Uninstall-Language -Language $lang.LanguageId }
        }
        if (@(Get-InstalledLanguage | Where-Object LanguageId -notmatch '^(th|en)(-|$)').Count) { throw 'A Windows display language could not be removed.' }
    }
    foreach ($cap in @(Get-WindowsCapability -Online | Where-Object { $_.State -eq 'Installed' -and $_.Name -match '^Language\..*~~~([^~]+)~' -and $Matches[1] -notmatch '^(th|en)(-|$)' })) {
        Remove-WindowsCapability -Online -Name $cap.Name | Out-Null
    }
    if (!(Get-Command Get-InstalledLanguage -ErrorAction SilentlyContinue)) {
        foreach ($pack in @(Get-WindowsPackage -Online | Where-Object { $_.PackageState -eq 'Installed' -and $_.PackageName -match '(?i)Client-LanguagePack-Package~[^~]+~[^~]+~([^~]+)~' -and $Matches[1] -notmatch '^(en|th)(-|$)' })) {
            Remove-WindowsPackage -Online -PackageName $pack.PackageName -NoRestart | Out-Null
        }
    }
    Install-SelectedApps
}
function Clear-AdminApplicationData {
    $specific = @('Microsoft\Edge\User Data','Microsoft\Edge Beta\User Data','Microsoft\Edge SxS\User Data','Microsoft\Edge Dev\User Data',
        'Microsoft\Windows\INetCache','Microsoft\Windows\WebCache','Microsoft\Windows\History','Microsoft\Credentials',
        'Microsoft\Vault','Microsoft\Office','Microsoft\Teams')
    foreach ($root in @($env:APPDATA,$env:LOCALAPPDATA,(Join-Path $env:USERPROFILE 'AppData\LocalLow'))) {
        if (!(Test-Path -LiteralPath $root)) {continue}
        foreach ($item in @(Get-ChildItem -LiteralPath $root -Force)) {
            if ($item.Name -in 'Microsoft','Packages','Programs','ConnectedDevicesPlatform','Comms','D3DSCache','Package Cache','Application Data','History','Temporary Internet Files','Temp' -or
                $item.Name -match '^tcf[ -]connect' -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) { continue }
            Remove-LocalItem $root $item.FullName
        }
        foreach ($sub in $specific) {
            $path=Join-Path $root $sub
            if (Test-Path -LiteralPath $path) { Remove-LocalItem $root $path }
        }
    }
    foreach ($tempDir in @($env:TEMP,(Join-Path $env:LOCALAPPDATA 'Temp'),(Join-Path $env:SystemRoot 'Temp')) | Select-Object -Unique) {
        if (!(Test-Path -LiteralPath $tempDir)) {continue}
        foreach ($item in @(Get-ChildItem -LiteralPath $tempDir -Force)) { Remove-LocalItem $tempDir $item.FullName }
    }
}
function Start-WorkstationCleanup {
    $identity=[Security.Principal.WindowsIdentity]::GetCurrent()
    if ($identity.User.Value -ne $OwnerSid -or !(Get-LocalUser -SID $identity.User -ErrorAction SilentlyContinue)) {
        throw 'Sign in to Windows with the local administrator profile to keep, then start PC Setup from that account.'
    }
    if (Get-NetTCPConnection -State Listen -LocalPort 9060 -ErrorAction SilentlyContinue) { throw 'This computer hosts the development API. Perform cleanup on the employee workstation.' }
    $script:protected=@($PSScriptRoot,(Join-Path $env:SystemRoot 'Installer'),(Join-Path $env:ProgramData 'Package Cache'),
        (Join-Path $env:LOCALAPPDATA 'Programs\TCF Connect'),(Join-Path $env:LOCALAPPDATA 'Programs\TCF Connect Local'),
        (Join-Path $env:APPDATA 'tcf-connect'),(Join-Path $env:APPDATA 'tcf-connect-local'))
    $profiles=@(Get-CimInstance Win32_UserProfile | Where-Object { !$_.Special -and $_.SID -match '^S-1-(5-21|12-1)-' })
    if ($OwnerSid -notin $profiles.SID) { throw 'Cannot identify administrator profile.' }
    if (@($profiles | Where-Object { $_.SID -ne $OwnerSid -and $_.Loaded }).Count) { throw 'Sign out all other Windows users before cleanup.' }
    foreach ($profile in $profiles) {
        $path=Assert-FixedPath $profile.LocalPath
        if ((Get-Item -LiteralPath $path -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) { throw "Profile is a reparse point: $path" }
    }
    $stores=@(foreach ($profile in $profiles) { Get-ProfileStores $profile })
    foreach ($mail in @(Get-CimInstance Win32_Process -Filter "Name='MailClient.exe'")) {
        if ($mail.CommandLine -match '(?i)/dblocation\s+(?:"([^"]+)"|(\S+))') { $stores+=($Matches[1]+$Matches[2]) }
    }
    $apps=@(Get-UninstallList); $packages=@(Get-RemovablePackages)
    $candidates=@(Get-CleanupTargets | Sort-Object -Unique)
    $choice=Select-CleanupTargets $profiles $apps $packages $candidates $stores
    $syncAccounts='HKCU:\Software\Microsoft\OneDrive\Accounts'
    if (Test-Path -LiteralPath $syncAccounts) {
        foreach ($account in @(Get-ChildItem -LiteralPath $syncAccounts)) {
            $synced=(Get-ItemProperty -LiteralPath $account.PSPath).UserFolder
            if ($synced -and @($choice.Paths | Where-Object {(Test-InTree $_ $synced) -or (Test-InTree $synced $_)}).Count) {
                throw "Unlink OneDrive from the retained Windows account before deleting synchronized files: $synced"
            }
        }
    }
    foreach ($path in $choice.Paths) { if ($path -notin $candidates) { throw 'Cleanup selection changed.' } }
    foreach ($mail in @(Get-Process -Name MailClient -ErrorAction SilentlyContinue)) {
        [void]$mail.CloseMainWindow(); if (!$mail.WaitForExit(8000)) { Stop-FileHolder $mail.Id }
    }
    $allStores=@($stores)+@($choice.Stores)
    # A custom DB setting is an input, never authority to remove a system directory.
    foreach ($store in $allStores) {
        $path=Assert-FixedPath $store
        $forbidden=@($env:SystemRoot,$env:ProgramData,$env:ProgramFiles,[Environment]::GetFolderPath('ProgramFilesX86'))+$script:protected
        foreach ($keep in $forbidden) {
            if ((Test-InTree $path $keep) -or (Test-InTree $keep $path)) { throw "Mail store overlaps a protected location: $path" }
        }
        foreach ($profile in $profiles) { if (Test-InTree $profile.LocalPath $path) { throw "A whole user profile cannot be a mail store: $path" } }
        $standard=@($profiles | ForEach-Object { Join-Path $_.LocalPath 'AppData\Roaming\eM Client' })
        if ($path -notin $standard -and !@($profiles | Where-Object { $_.SID -ne $OwnerSid -and (Test-InTree $path $_.LocalPath) }).Count -and !@($choice.Paths | Where-Object {Test-InTree $path $_}).Count) {
            throw "Select the work folder containing this custom eM Client database in the disk inventory: $path"
        }
        if ($path -notin $standard -and !(Get-ChildItem -LiteralPath $path -File -Filter '*.dat' | Select-Object -First 1)) {
            throw "Custom mail store lacks a database file. Check the path: $path"
        }
    }
    Backup-MailStores $allStores
    foreach ($name in 'OneDrive','Dropbox','GoogleDriveFS','chrome','msedge','firefox','brave','opera','vivaldi','thunderbird') {
        foreach ($proc in @(Get-Process -Name $name -ErrorAction SilentlyContinue)) { Stop-FileHolder $proc.Id }
    }
    foreach ($app in $apps) { Write-Host "Uninstalling $($app.DisplayName)"; Invoke-RegisteredUninstall $app }
    foreach ($package in $packages) { Remove-AppxPackage -Package $package.PackageFullName -AllUsers }
    if (@(Get-UninstallList).Count -or @(Get-RemovablePackages).Count) { throw 'User-installed applications remain. Review the uninstall list.' }
    # Credentials are removed only after every mail backup has finished.
    Clear-OldConnections
    foreach ($profile in $profiles) {
        if ($profile.SID -ne $OwnerSid) {
            Remove-CimInstance -InputObject $profile
            if (Test-Path -LiteralPath $profile.LocalPath) { throw "Windows retained $($profile.LocalPath)." }
        }
    }
    foreach ($path in $choice.Paths) { if (Test-Path -LiteralPath $path) { Remove-LocalItem $path $path } }
    # Standard mail stores are covered by the profile/AppData cleanup. A custom
    # store outside those roots is removed only inside a disk item the operator selected.
    foreach ($store in $allStores) {
        if ((Test-Path -LiteralPath $store) -and @($choice.Paths | Where-Object {Test-InTree $store $_}).Count) { Remove-LocalItem $store $store }
    }
    Clear-AdminApplicationData
    foreach ($volume in @(Get-CimInstance Win32_LogicalDisk -Filter 'DriveType=3')) {
        $bin=Join-Path ($volume.DeviceID+'\') '$Recycle.Bin'
        if (Test-Path -LiteralPath $bin) {
            foreach ($item in @(Get-ChildItem -LiteralPath $bin -Force | Where-Object Name -like 'S-1-*')) { Remove-LocalItem $bin $item.FullName }
        }
    }
}
if ($MyInvocation.InvocationName -eq '.') { return }
try {
    $admin=[Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent())
    if (!$admin.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { throw 'Windows administrator approval is required.' }
    Add-Type -Path (Join-Path $PSScriptRoot 'WindowsNative.cs')
    if ($Action -eq 'clean') { Start-WorkstationCleanup } elseif ($Action -eq 'setup') { Set-Workstation } else { throw 'Unknown PC Setup action.' }
    exit 0
} catch {
    Add-Type -AssemblyName System.Windows.Forms
    [void][Windows.Forms.MessageBox]::Show($_.Exception.Message,'PC Setup - incomplete','OK','Error')
    exit 1
}
