# Fixed-profile Windows VPN helper. Accepts a username, never passwords or hosts.
[CmdletBinding()]
param([ValidateSet('status','setup','connect','disconnect')][string]$Action = 'status',
    [ValidatePattern('^[\p{L}\p{N}_.@\\-]{1,256}$')][string]$Username, [long]$OwnerWindow, [switch]$Remember, [switch]$ForOfficeRequest, [switch]$ReportProgress)
$Automatic = $ForOfficeRequest.IsPresent

# Owner suspension: stop before network discovery, native code, credential input,
# Windows authentication or any VPN provisioning. Disconnect remains available.
if ($Action -ne 'disconnect' -and $MyInvocation.InvocationName -ne '.') {
    [ordered]@{ok=$false;action=$Action;profile='TCF VPN';location='Unknown';available=$false;scope=$null;connected=$false;splitTunneling=$null;officeRouteConfigured=$false;officeRouteActive=$false;needsSetup=$false;needsElevation=$false;needsCredentials=$false;needsReconnect=$false;rasErrorCode=$null;code='CONNECTIONS_DISABLED';message='Office VPN and SSH connections are disabled by the owner. A new authorization is required.'} | ConvertTo-Json -Compress
    exit 1
}

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$WarningPreference = 'SilentlyContinue'
$script:OfficeVpnName = 'TCF VPN'
$script:OfficeVpnServer = 'tcfbkk.synology.me'
$script:OfficePrefix = '192.168.1.0/24'
. (Join-Path $PSScriptRoot 'office-vpn-network.ps1')

function Write-OfficeStage([string]$Stage) {
    if ($ReportProgress) { [Console]::Error.WriteLine('TCF_STAGE ' + $Stage) }
}

function Get-OfficeVpnCompilerParameters {
    $runtime = [Runtime.InteropServices.RuntimeEnvironment]::GetRuntimeDirectory()
    $compiler = New-Object System.CodeDom.Compiler.CompilerParameters
    $compiler.GenerateInMemory = $true
    foreach ($file in @('System.dll','System.Core.dll',(Join-Path $runtime 'System.Runtime.dll'),
        (Join-Path $runtime 'System.Runtime.InteropServices.WindowsRuntime.dll'),(Join-Path $runtime 'System.Runtime.WindowsRuntime.dll'),
        "$env:SystemRoot\System32\WinMetadata\Windows.Foundation.winmd","$env:SystemRoot\System32\WinMetadata\Windows.Security.winmd")) {
        [void]$compiler.ReferencedAssemblies.Add($file)
    }
    return $compiler
}

function Import-OfficeVpnNative {
    if (-not ('TcfConnect.OfficeVpnNative' -as [type])) {
        Add-Type -Path @((Join-Path $PSScriptRoot 'office-vpn-auth.cs'), (Join-Path $PSScriptRoot 'office-vpn-native.cs')) -CompilerParameters (Get-OfficeVpnCompilerParameters) -ErrorAction Stop
    }
}

function Test-OfficeVpnAdministrator {
    $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
    return ([Security.Principal.WindowsPrincipal]$identity).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
}

function Find-OfficeVpnProfile {
    $found = @()
    foreach ($allUsers in @($false, $true)) {
        try {
            $argsForProfile = @{ Name = $script:OfficeVpnName; ErrorAction = 'Stop' }
            if ($allUsers) { $argsForProfile.AllUserConnection = $true }
            $profile = Get-VpnConnection @argsForProfile
            if ($profile) { $found += [pscustomobject]@{ Profile = $profile; AllUsers = $allUsers } }
        } catch {
            if ($_.CategoryInfo.Category -ne 'ObjectNotFound') { throw }
        }
    }
    if ($found.Count -gt 1) { throw 'AMBIGUOUS_PROFILE' }
    if ($found.Count -eq 0) { return $null }
    return $found[0]
}

function Get-OfficeVpnState {
    param([string]$RequestedAction = 'status')
    $state = [ordered]@{
        ok = $true; action = $RequestedAction; profile = $script:OfficeVpnName
        location = $script:ActionLocation
        available = $false; scope = $null; connected = $false; splitTunneling = $null
        officeRouteConfigured = $false; officeRouteActive = $false
        needsSetup = $false; needsElevation = $false; needsCredentials = $false; needsReconnect = $false
        rasErrorCode = $null
        code = 'PROFILE_NOT_FOUND'; message = 'The existing TCF VPN profile was not found.'
    }
    $entry = Find-OfficeVpnProfile
    if (-not $entry) { $state.ok = $false; return [pscustomobject]$state }
    $profile = $entry.Profile
    $state.available = $true
    $state.scope = if ($entry.AllUsers) { 'all-users' } else { 'current-user' }
    if ($profile.ServerAddress -ine $script:OfficeVpnServer -or [string]$profile.TunnelType -ine 'L2tp') {
        $state.ok = $false; $state.code = 'PROFILE_MISMATCH'
        $state.message = 'TCF VPN must be the existing L2TP profile for tcfbkk.synology.me.'
        return [pscustomobject]$state
    }
    $state.connected = [string]$profile.ConnectionStatus -ieq 'Connected'
    $state.splitTunneling = [bool]$profile.SplitTunneling
    $officeRoutes = @($profile.Routes | Where-Object { $_.DestinationPrefix -eq $script:OfficePrefix })
    $state.officeRouteConfigured = $officeRoutes.Count -eq 1 -and [uint32]$officeRoutes[0].RouteMetric -le 1
    $state.needsSetup = -not $state.splitTunneling -or -not $state.officeRouteConfigured
    if (@($profile.Routes | Where-Object { $_.DestinationPrefix -in @('0.0.0.0/0','::/0') }).Count -gt 0) {
        $state.ok = $false; $state.needsSetup = $true; $state.code = 'DEFAULT_ROUTE_IN_PROFILE'
        $state.message = 'TCF VPN has an explicit default route. Review that profile in Windows before connecting.'
        return [pscustomobject]$state
    }
    if ($state.connected) {
        $active = $true
        # Check actual selected routes, including when home Wi-Fi overlaps the office /24.
        foreach ($address in @('192.168.1.1','192.168.1.10','192.168.1.50','192.168.1.101','192.168.1.128','192.168.1.129','192.168.1.163','192.168.1.253')) {
            try {
                $best = @(Find-NetRoute -RemoteIPAddress $address -ErrorAction Stop | Where-Object { $_.PSObject.Properties['DestinationPrefix'] })
                if ($best.Count -ne 1 -or $best[0].InterfaceAlias -ine $script:OfficeVpnName) { $active = $false }
            } catch { $active = $false }
        }
        $state.officeRouteActive = $active
    }
    if ($state.needsSetup) {
        $state.code = 'SETUP_REQUIRED'; $state.message = 'Run the reviewed one-time setup to enable split routing for office 192.168.1.0/24.'
        $state.needsElevation = $entry.AllUsers -and -not (Test-OfficeVpnAdministrator)
    } elseif ($state.connected -and -not $state.officeRouteActive) {
        $state.code = 'OFFICE_ROUTE_CONFLICT'; $state.message = 'TCF VPN is connected but Windows selects another route for an office device. Dev access remains blocked.'
    } elseif ($state.connected) {
        $state.code = 'CONNECTED'; $state.message = 'TCF VPN is connected and the office routes use this VPN.'
    } else {
        $state.code = 'DISCONNECTED'; $state.message = 'TCF VPN is configured and disconnected.'
    }
    return [pscustomobject]$state
}

function Get-OfficePhonebook($Entry) {
    $folder = if ($Entry.AllUsers) { [Environment]::GetFolderPath('CommonApplicationData') } else { [Environment]::GetFolderPath('ApplicationData') }
    return Join-Path $folder 'Microsoft\Network\Connections\Pbk\rasphone.pbk'
}

function Save-OfficeCredentials($Entry) {
    Import-OfficeVpnNative
    [TcfConnect.OfficeVpnNative]::Remember((Get-OfficePhonebook $Entry), $Username, $script:VpnProvisioning.credential)
}

function Initialize-OfficeMachine {
    & (Join-Path $PSScriptRoot 'install-office-vpn.ps1') | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'MACHINE_SETUP_FAILED' }
}

function Invoke-OfficeRasDial {
    param([switch]$Disconnect)
    if (-not $Disconnect) {
        $entry = Find-OfficeVpnProfile
        if (-not $entry) { return 623 }
        $phonebook = Get-OfficePhonebook $entry
        Import-OfficeVpnNative
        if ($Automatic) {
            Write-OfficeStage 'dial'
            return [TcfConnect.OfficeVpnNative]::ConnectRemembered($phonebook)
        }
        Write-OfficeStage 'hello'
        $outsideOffice = [Func[bool]]{
            if ((Read-OfficeLocation) -ne 'Remote') { return $false }
            Write-OfficeStage 'dial'
            return $true
        }
        if ($Username) { return [TcfConnect.OfficeVpnNative]::ConnectConfigured($phonebook, $Username, $script:VpnProvisioning.credential, [IntPtr]::new($OwnerWindow), $outsideOffice) }
        # Read the username/domain and opaque password handle from this exact
        # profile. No credentials are passed in argv, output or application data.
        return [TcfConnect.OfficeVpnNative]::Connect($phonebook, [IntPtr]::new($OwnerWindow), $outsideOffice)
    }
    $start = New-Object Diagnostics.ProcessStartInfo
    $start.FileName = Join-Path $env:SystemRoot 'System32/rasdial.exe'
    $start.Arguments = '"TCF VPN" /disconnect'
    $start.UseShellExecute = $false; $start.CreateNoWindow = $true
    $start.RedirectStandardOutput = $true; $start.RedirectStandardError = $true; $start.RedirectStandardInput = $true
    $process = New-Object Diagnostics.Process
    $process.StartInfo = $start
    try {
        [void]$process.Start()
        $process.StandardInput.Close()
        # Do not log RAS output: it can include the remembered account name.
        $outTask = $process.StandardOutput.ReadToEndAsync()
        $errTask = $process.StandardError.ReadToEndAsync()
        if (-not $process.WaitForExit(125000)) { $process.Kill(); return -1 }
        [void]$outTask.GetAwaiter().GetResult(); [void]$errTask.GetAwaiter().GetResult()
        return $process.ExitCode
    } finally { $process.Dispose() }
}

function Invoke-OfficeVpnAction {
    param([ValidateSet('status','setup','connect','disconnect')][string]$RequestedAction)
    Write-OfficeStage 'network'
    $script:ActionLocation = Read-OfficeLocation
    $state = Get-OfficeVpnState $RequestedAction
    if ($RequestedAction -eq 'status') { return $state }
    if ($Automatic -and $state.location -eq 'Office') {
        $state.ok = $true; $state.code = 'OFFICE_LAN'; $state.message = 'Using the office LAN.'; return $state
    }
    if ($Automatic -and $state.connected -and $state.ok -and $state.officeRouteActive) { return $state }
    if ($state.location -ne 'Remote') {
        $state.ok = $false; $state.code = 'VPN_LOCATION_BLOCKED'
        $state.message = switch ($state.location) {
            'Office' { 'TCF VPN is available only outside the office. Use the office LAN.' }
            'Offline' { 'Connect to the internet before using TCF VPN.' }
            default { 'Windows could not verify that this network is outside the office.' }
        }
        return $state
    }
    if ($RequestedAction -eq 'setup' -and $state.code -eq 'PROFILE_NOT_FOUND' -and $Username) {
        Write-OfficeStage 'machine'
        Initialize-OfficeMachine
        if ((Read-OfficeLocation) -ne 'Remote') { throw 'NETWORK_CHANGED' }
        Write-OfficeStage 'profile'
        Import-OfficeVpnNative
        Add-VpnConnection -Name $script:OfficeVpnName -ServerAddress $script:OfficeVpnServer -TunnelType L2tp -EncryptionLevel Required -AuthenticationMethod MSChapv2 -SplitTunneling -RememberCredential -L2tpPsk $script:VpnProvisioning.psk -Force -ErrorAction Stop | Out-Null
        $state = Get-OfficeVpnState $RequestedAction
    }
    if ($RequestedAction -eq 'status' -or -not $state.ok) { return $state }
    if ($RequestedAction -eq 'setup') {
        if ($state.connected -and $state.needsSetup) {
            $state.ok = $false; $state.needsReconnect = $true; $state.code = 'DISCONNECT_BEFORE_SETUP'
            $state.message = 'Disconnect TCF VPN explicitly before setup. Setup never disconnects a network.'
            return $state
        }
        if ($state.needsElevation) { $state.ok = $false; $state.code = 'ELEVATION_REQUIRED'; return $state }
        $entry = Find-OfficeVpnProfile
        Write-OfficeStage 'routes'
        $scopeArgs = @{}
        if ($entry.AllUsers) { $scopeArgs.AllUserConnection = $true }
        if (-not $state.officeRouteConfigured) {
            $old = @($entry.Profile.Routes | Where-Object { $_.DestinationPrefix -eq $script:OfficePrefix })
            if ($old.Count) {
                Remove-VpnConnectionRoute -ConnectionName $script:OfficeVpnName -DestinationPrefix $script:OfficePrefix @scopeArgs -Confirm:$false -ErrorAction Stop | Out-Null
            }
            Add-VpnConnectionRoute -ConnectionName $script:OfficeVpnName -DestinationPrefix $script:OfficePrefix -RouteMetric 1 @scopeArgs -ErrorAction Stop | Out-Null
        }
        if (-not $state.splitTunneling) {
            Set-VpnConnection -Name $script:OfficeVpnName -SplitTunneling $true @scopeArgs -ErrorAction Stop | Out-Null
        }
        $state = Get-OfficeVpnState $RequestedAction
        $state.ok = -not $state.needsSetup
        if ($state.ok -and $Remember -and $Username) {
            Write-OfficeStage 'credentials'
            if (-not $entry.Profile.RememberCredential) {
                Set-VpnConnection -Name $script:OfficeVpnName -RememberCredential $true @scopeArgs -ErrorAction Stop | Out-Null
            }
            Save-OfficeCredentials $entry
        }
        if ($state.ok) { $state.code = 'CONFIGURED'; $state.message = 'Saved split tunneling and office 192.168.1.0/24 route metric 1. No connection was started.' }
        return $state
    }
    if ($RequestedAction -eq 'connect') {
        if ($state.needsSetup) { $state.ok = $false; return $state }
        if ($state.connected) { $state.ok = $state.officeRouteActive; return $state }
        $entry = Find-OfficeVpnProfile
        if (-not $Username -and -not $entry.Profile.RememberCredential) {
            $state.ok = $false; $state.needsCredentials = $true; $state.code = 'CREDENTIALS_REQUIRED'
            $state.message = 'Enter your VPN username in Profile Settings > TCF VPN first.'
            return $state
        }
        $network = Get-OfficeInternetKey
        if ($Automatic -and (Test-OfficeAutoPaused $network)) {
            $state.ok = $false; $state.code = 'AUTO_PAUSED'; $state.message = 'Automatic VPN is paused on this network. Use Connect in Profile Settings to resume.'; return $state
        }
        if ((Read-OfficeLocation) -ne 'Remote') { throw 'NETWORK_CHANGED' }
        $remoteFile = Join-Path $env:LOCALAPPDATA 'TCF Office VPN\remote-network.txt'
        [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($remoteFile))
        [IO.File]::WriteAllText($remoteFile, $network)
        $rasCode = Invoke-OfficeRasDial
        if ($rasCode -eq 0) { Write-OfficeStage 'verifyRoute' }
    } else {
        if (-not $state.connected) { $state.code = 'DISCONNECTED'; return $state }
        $network = Get-OfficeInternetKey
        if ($network) {
            $pausePath = Get-OfficePausePath
            [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($pausePath))
            [IO.File]::WriteAllText($pausePath, $network)
        }
        $rasCode = Invoke-OfficeRasDial -Disconnect
    }
    for ($attempt = 0; $attempt -lt 10; $attempt++) {
        $state = Get-OfficeVpnState $RequestedAction
        if (($RequestedAction -eq 'connect' -and $state.connected -and $state.officeRouteActive) -or ($RequestedAction -eq 'disconnect' -and -not $state.connected) -or $rasCode -ne 0) { break }
        Start-Sleep -Milliseconds 500
    }
    $state.rasErrorCode = $rasCode
    if ($RequestedAction -eq 'disconnect' -and -not $state.connected) { $state.ok = $true; $state.code = 'DISCONNECTED'; $state.message = 'TCF VPN disconnected. Other VPN profiles were not changed.'; return $state }
    if ($RequestedAction -eq 'connect' -and $state.connected -and $state.officeRouteActive) {
        if (-not $Automatic -and $rasCode -eq 0) { [IO.File]::Delete((Get-OfficePausePath)) }
        if ($rasCode -eq 0 -and $Remember -and $Username) {
            if (-not $entry.Profile.RememberCredential) {
                $scopeArgs = @{}
                if ($entry.AllUsers) { $scopeArgs.AllUserConnection = $true }
                Set-VpnConnection -Name $script:OfficeVpnName -RememberCredential $true @scopeArgs -ErrorAction Stop | Out-Null
            }
            Save-OfficeCredentials $entry
        }
        $state.ok = $true; return $state
    }
    $state.ok = $false
    if ($RequestedAction -eq 'connect' -and $rasCode -eq -8) { throw 'NETWORK_CHANGED' }
    if ($RequestedAction -eq 'connect' -and $rasCode -in @(-3,-4,-5,-6,-7)) {
        $state.rasErrorCode = $null
        $state.code = switch ($rasCode) { -3 { 'WINDOWS_AUTH_CANCELLED' } -4 { 'WINDOWS_AUTH_FAILED' } -5 { 'WINDOWS_AUTH_UNAVAILABLE' } -6 { 'WINDOWS_AUTH_RETRIES_EXHAUSTED' } -7 { 'WINDOWS_AUTH_BUSY' } }
        $state.message = switch ($rasCode) { -3 { 'Windows verification was cancelled. VPN was not connected.' } -4 { 'Windows could not verify your account password. VPN was not connected.' } -5 { 'Windows verification is unavailable. Reopen TCF Connect and try again.' } -6 { 'Windows Hello could not verify your identity. Follow the instructions in Windows Sign-in options before trying again.' } -7 { 'Windows Hello is busy. Finish the other Windows verification and try again.' } }
    } elseif ($RequestedAction -eq 'connect' -and $rasCode -eq -2) {
        $state.needsCredentials = $true; $state.code = 'CREDENTIALS_REQUIRED'; $state.rasErrorCode = $null
        $state.message = 'Enter your VPN username in Profile Settings > TCF VPN first.'
    } elseif ($RequestedAction -eq 'connect' -and $rasCode -eq 691) {
        $state.needsCredentials = $true; $state.code = 'CREDENTIALS_REQUIRED'
        $state.message = 'TCF VPN rejected the VPN account. Check your VPN username or contact IT.'
    } elseif ($state.connected -and -not $state.officeRouteActive) {
        $state.code = 'OFFICE_ROUTE_CONFLICT'
    } else {
        $state.code = if ($rasCode -eq -1) { 'VPN_TIMEOUT' } else { 'VPN_CONNECTION_FAILED' }
        $state.message = 'Windows could not complete the TCF VPN action (RAS ' + $rasCode + '). Check that profile in Windows VPN settings.'
    }
    return $state
}

if ($MyInvocation.InvocationName -ne '.') {
    $mutex = $null; $locked = $false
    try {
        if ($Automatic -and ($Username -or $Action -ne 'connect')) { throw 'Invalid automatic connection request.' }
        if ($Action -ne 'status') {
            $mutex = New-Object Threading.Mutex($false, 'Local\TCFConnect.OfficeVPN')
            $locked = $mutex.WaitOne(0)
            if (-not $locked) { throw 'VPN_BUSY' }
        }
        if ($Username -and $Action -in @('setup','connect')) {
            # Delivered by the authenticated main process over an anonymous pipe.
            [Console]::InputEncoding = [Text.UTF8Encoding]::new($false)
            $script:VpnProvisioning = [Console]::In.ReadLine() | ConvertFrom-Json
            foreach ($value in @($script:VpnProvisioning.credential, $script:VpnProvisioning.psk)) {
                if ($value -isnot [string] -or -not $value.Length -or $value.Length -gt 256 -or $value -match '[\r\n\x00]') { throw 'PROVISIONING_UNAVAILABLE' }
            }
        }
        $result = Invoke-OfficeVpnAction $Action
    } catch {
        $result = [ordered]@{ ok=$false;action=$Action;profile='TCF VPN';available=$false;scope=$null;connected=$false;splitTunneling=$null;officeRouteConfigured=$false;officeRouteActive=$false;needsSetup=$false;needsElevation=$false;needsCredentials=$false;needsReconnect=$false;rasErrorCode=$null;code='VPN_HELPER_FAILED';message='TCF VPN could not be checked. Review Windows VPN settings.' }
        if ($_.Exception.Message -eq 'VPN_BUSY') { $result.code='VPN_BUSY';$result.message='Another TCF VPN action is running.' }
        if ($_.Exception.Message -eq 'MACHINE_SETUP_FAILED') { $result.code='MACHINE_SETUP_FAILED';$result.message='Windows could not prepare hosts and PolicyAgent. Retry setup and accept the administrator prompt.' }
        if ($_.Exception.Message -eq 'NETWORK_CHANGED') { $result.code='NETWORK_CHANGED';$result.message='The network changed. TCF VPN requires a verified external connection.' }
        if ($_.Exception.Message -eq 'AMBIGUOUS_PROFILE') { $result.code='AMBIGUOUS_PROFILE';$result.message='TCF VPN exists in both user and all-users scopes. Review it in Windows before continuing.' }
        if ($_.CategoryInfo.Category -eq 'PermissionDenied' -or $_.Exception -is [UnauthorizedAccessException]) { $result.code='ELEVATION_REQUIRED';$result.needsElevation=$true;$result.message='Windows administrator rights are required to update this TCF VPN profile.' }
    } finally {
        $script:VpnProvisioning = $null
        if ($locked) { $mutex.ReleaseMutex() }
        if ($mutex) { $mutex.Dispose() }
    }
    $result | ConvertTo-Json -Compress -Depth 3
    if ($result.ok) { exit 0 } else { exit 1 }
}
