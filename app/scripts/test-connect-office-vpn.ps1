# Pure mocked checks: no real VPN cmdlet mutation, RAS dial or disconnect.
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'connect-office-vpn.ps1')
$testData = Join-Path ([IO.Path]::GetTempPath()) ([guid]::NewGuid().ToString())
$env:LOCALAPPDATA = $testData
$script:checks = 0
function Assert-OfficeTest([bool]$Condition,[string]$Message) {
    if (-not $Condition) { throw $Message }
    $script:checks++
}
function Reset-OfficeFixture {
    $script:profile = [pscustomobject]@{ Name='TCF VPN';ServerAddress='tcfbkk.synology.me';TunnelType='L2tp';ConnectionStatus='Disconnected';SplitTunneling=$false;RememberCredential=$true;Routes=@() }
    $script:allUsers = $false; $script:duplicate = $false; $script:administrator = $false
    $script:bestAlias = 'TCF VPN'; $script:rasCode = 0; $script:operations = @()
}
function Test-OfficeVpnAdministrator { return $script:administrator }
function Get-OfficeInternetKey { return '' }
function Get-OfficeLocation { return 'Remote' }
function Initialize-OfficeMachine { }
function Get-VpnConnection {
    [CmdletBinding()]param([string]$Name,[switch]$AllUserConnection)
    if ($Name -ne 'TCF VPN') { throw 'Unexpected profile name' }
    if ([bool]$AllUserConnection -ne $script:allUsers -and -not $script:duplicate) { Write-Error 'Not found' -Category ObjectNotFound; return }
    return $script:profile
}
function Find-NetRoute {
    [CmdletBinding()]param([string]$RemoteIPAddress)
    Assert-OfficeTest ($RemoteIPAddress -match '^192\.168\.1\.(1|10|50|101|128|129|163|253)$') 'Unexpected route target'
    [pscustomobject]@{ IPAddress='192.168.2.3';InterfaceAlias=$script:bestAlias }
    [pscustomobject]@{ DestinationPrefix='192.168.1.0/24';InterfaceAlias=$script:bestAlias }
}
function Add-VpnConnectionRoute {
    [CmdletBinding()]param([string]$ConnectionName,[string]$DestinationPrefix,[uint32]$RouteMetric,[switch]$AllUserConnection)
    Assert-OfficeTest ($ConnectionName -eq 'TCF VPN' -and $DestinationPrefix -eq '192.168.1.0/24' -and $RouteMetric -eq 1) 'Unexpected route mutation'
    $script:operations += 'add-office-route'
    $script:profile.Routes = @([pscustomobject]@{DestinationPrefix=$DestinationPrefix;RouteMetric=$RouteMetric})
}
function Remove-VpnConnectionRoute {
    [CmdletBinding(SupportsShouldProcess)]param([string]$ConnectionName,[string]$DestinationPrefix,[switch]$AllUserConnection)
    Assert-OfficeTest ($ConnectionName -eq 'TCF VPN' -and $DestinationPrefix -eq '192.168.1.0/24') 'Unexpected route removal'
    $script:operations += 'remove-office-route'; $script:profile.Routes = @()
}
function Set-VpnConnection {
    [CmdletBinding()]param([string]$Name,[bool]$SplitTunneling,[switch]$AllUserConnection)
    Assert-OfficeTest ($Name -eq 'TCF VPN' -and $SplitTunneling) 'Unexpected profile mutation'
    $script:operations += 'split-tunneling'; $script:profile.SplitTunneling = $SplitTunneling
}
function Invoke-OfficeRasDial {
    param([switch]$Disconnect)
    $script:operations += $(if ($Disconnect) { 'disconnect' } else { 'connect' })
    if ($script:rasCode -eq 0) { $script:profile.ConnectionStatus = if ($Disconnect) { 'Disconnected' } else { 'Connected' } }
    return $script:rasCode
}

Reset-OfficeFixture
$state = Invoke-OfficeVpnAction status
Assert-OfficeTest ($state.needsSetup -and $state.scope -eq 'current-user' -and $script:operations.Count -eq 0) 'Status changed state'
$state = Invoke-OfficeVpnAction connect
Assert-OfficeTest (-not $state.ok -and $state.code -eq 'SETUP_REQUIRED' -and $script:operations.Count -eq 0) 'Connected before safe setup'
$state = Invoke-OfficeVpnAction setup
Assert-OfficeTest ($state.ok -and $state.officeRouteConfigured -and $state.splitTunneling) 'Setup did not persist office-only split route'
Assert-OfficeTest (($script:operations -join ',') -eq 'add-office-route,split-tunneling') 'Setup invoked an unrelated action'
$state = Invoke-OfficeVpnAction connect
Assert-OfficeTest ($state.ok -and $state.connected -and $state.officeRouteActive) 'Configured connect failed'
$before = $script:operations.Count
$state = Invoke-OfficeVpnAction connect
Assert-OfficeTest ($state.ok -and $script:operations.Count -eq $before) 'An already-connected VPN was dialed again'
$script:bestAlias = 'Wi-Fi'; $before = $script:operations.Count
$state = Invoke-OfficeVpnAction connect
Assert-OfficeTest (-not $state.ok -and $state.code -eq 'OFFICE_ROUTE_CONFLICT' -and $script:operations.Count -eq $before) 'Overlapping local route was trusted'
$state = Invoke-OfficeVpnAction disconnect
Assert-OfficeTest ($state.ok -and -not $state.connected -and $script:operations[-1] -eq 'disconnect') 'Explicit disconnect failed'
$script:profile.RememberCredential = $false; $before = $script:operations.Count
$state = Invoke-OfficeVpnAction connect
Assert-OfficeTest ($state.needsCredentials -and $script:operations.Count -eq $before) 'Missing credentials invoked a hidden prompt'
$script:profile.RememberCredential = $true; $script:rasCode = 691
$state = Invoke-OfficeVpnAction connect
Assert-OfficeTest ($state.needsCredentials -and $state.rasErrorCode -eq 691) 'Authentication failure did not request native credentials UI'
$script:rasCode = -2
$state = Invoke-OfficeVpnAction connect
Assert-OfficeTest (-not $state.ok -and $state.needsCredentials -and $null -eq $state.rasErrorCode -and $state.code -eq 'CREDENTIALS_REQUIRED') 'RememberCredential without saved credentials must request native sign-in'
$script:rasCode = 809
$state = Invoke-OfficeVpnAction connect
Assert-OfficeTest (-not $state.ok -and $state.rasErrorCode -eq 809 -and -not $state.needsCredentials) 'Connection diagnostic lost or requested unnecessary password'
Reset-OfficeFixture
$script:allUsers = $true
$state = Invoke-OfficeVpnAction setup
Assert-OfficeTest (-not $state.ok -and $state.needsElevation -and $script:operations.Count -eq 0) 'All-users profile changed without administrator'
Reset-OfficeFixture
$script:profile.ServerAddress = 'other.example'
$state = Invoke-OfficeVpnAction connect
Assert-OfficeTest ($state.code -eq 'PROFILE_MISMATCH' -and $script:operations.Count -eq 0) 'Wrong VPN server accepted'
Reset-OfficeFixture
$script:profile.TunnelType = 'Sstp'
$state = Invoke-OfficeVpnAction setup
Assert-OfficeTest ($state.code -eq 'PROFILE_MISMATCH' -and $script:operations.Count -eq 0) 'Wrong VPN tunnel accepted'
Reset-OfficeFixture
$script:duplicate = $true; $rejected = $false
try { Invoke-OfficeVpnAction connect | Out-Null } catch { $rejected = $_.Exception.Message -eq 'AMBIGUOUS_PROFILE' }
Assert-OfficeTest $rejected 'Ambiguous profile accepted'
Reset-OfficeFixture
$script:profile.Routes = @([pscustomobject]@{DestinationPrefix='192.168.1.0/24';RouteMetric=40})
$state = Invoke-OfficeVpnAction setup
Assert-OfficeTest ($state.ok -and ($script:operations -join ',') -eq 'remove-office-route,add-office-route,split-tunneling') 'Office route metric was not safely replaced'
Reset-OfficeFixture
$script:profile.ConnectionStatus = 'Connected'
$state = Invoke-OfficeVpnAction setup
Assert-OfficeTest (-not $state.ok -and $state.needsReconnect -and $script:operations.Count -eq 0) 'Setup automatically disconnected an active VPN'
Reset-OfficeFixture
$script:profile.Routes = @([pscustomobject]@{DestinationPrefix='0.0.0.0/0';RouteMetric=1})
$state = Invoke-OfficeVpnAction connect
Assert-OfficeTest ($state.code -eq 'DEFAULT_ROUTE_IN_PROFILE' -and $script:operations.Count -eq 0) 'An explicit VPN default route was accepted'
Write-Output ('PASS ' + $script:checks + ' mocked VPN assertions; no real connection/profile changes.')

# New personal settings path. Native types load for configuration constants only;
# all connection cmdlets and RAS calls above remain mocked.
Import-OfficeVpnNative
function Add-VpnConnection {
    [CmdletBinding()]param($Name,$ServerAddress,$TunnelType,$EncryptionLevel,$AuthenticationMethod,[switch]$SplitTunneling,$L2tpPsk,[switch]$Force,[switch]$RememberCredential)
    Assert-OfficeTest ($Name -eq 'TCF VPN' -and $ServerAddress -eq 'tcfbkk.synology.me' -and $TunnelType -eq 'L2tp') 'Unexpected VPN provisioning target'
    Assert-OfficeTest ($EncryptionLevel -eq 'Required' -and $AuthenticationMethod -eq 'MSChapv2' -and $SplitTunneling -and $RememberCredential -and $L2tpPsk -eq 'fixture-ipsec-key') 'Incomplete VPN configuration'
    $script:profile = [pscustomobject]@{Name=$Name;ServerAddress=$ServerAddress;TunnelType=$TunnelType;ConnectionStatus='Disconnected';SplitTunneling=$true;RememberCredential=$true;Routes=@()}
    $script:operations += 'create-profile'
}
Reset-OfficeFixture
$script:profile = $null; $Username = 'fixture-user'; $script:VpnProvisioning = @{credential='fixture-vpn-secret';psk='fixture-ipsec-key'}
$state = Invoke-OfficeVpnAction status
Assert-OfficeTest ($state.code -eq 'PROFILE_NOT_FOUND' -and $script:operations.Count -eq 0) 'Visiting settings created a VPN'
$state = Invoke-OfficeVpnAction setup
Assert-OfficeTest ($state.ok -and ($script:operations -join ',') -eq 'create-profile,add-office-route') 'Missing profile was not configured with office-only route'
$state = Invoke-OfficeVpnAction setup
Assert-OfficeTest ($state.ok -and $script:operations.Count -eq 2) 'Repeated setup changed an existing ready profile'
$state = Invoke-OfficeVpnAction connect
Assert-OfficeTest ($state.ok -and $state.connected) 'Configured username incorrectly required a remembered VPN password'
$before = $script:operations.Count
$state = Invoke-OfficeVpnAction setup
Assert-OfficeTest ($state.ok -and $script:operations.Count -eq $before) 'Ready connected profile should allow idempotent setup'
$script:profile.ConnectionStatus = 'Disconnected'
foreach ($code in @(-3,-4,-5)) {
    $script:rasCode = $code
    $state = Invoke-OfficeVpnAction connect
    Assert-OfficeTest (-not $state.ok -and -not $state.connected -and -not $state.needsCredentials -and $state.code -like 'WINDOWS_AUTH_*') 'Windows verification failure requested VPN credentials or reported success'
}
Write-Output ('PASS ' + $script:checks + ' total mocked VPN assertions including first-machine setup and Windows verification failures.')

$script:Automatic = $true; Remove-Variable Username
function Test-OfficeAutoPaused { return $false }
foreach ($location in @('Office','Offline','Unknown','Remote')) {
    function Get-OfficeLocation { return $location }
    $before = $script:operations.Count
    $script:rasCode = 0
    $state = Invoke-OfficeVpnAction connect
    Assert-OfficeTest (($script:operations.Count -gt $before) -eq ($location -eq 'Remote')) "Unexpected automatic dial for $location"
}
$script:Automatic = $false; $script:Remember = $true; $Username = 'fixture-user'; $script:profile.ConnectionStatus = 'Disconnected'
function Save-OfficeCredentials($Entry) {
    Assert-OfficeTest ($Entry.Profile.RememberCredential -and $script:VpnProvisioning.credential -eq 'fixture-vpn-secret' -and $Username -eq 'fixture-user') 'Wrong saved credentials'
    $script:operations += 'save-credentials'
}
$state = Invoke-OfficeVpnAction setup
Assert-OfficeTest ($state.ok -and $script:operations[-1] -eq 'save-credentials') 'Setup did not remember credentials'
Write-Output "PASS $script:checks VPN assertions."
foreach ($location in @('Office','Offline','Unknown')) {
    $before = $script:operations.Count
    foreach ($a in @('connect','setup','disconnect')) {
        $state = Invoke-OfficeVpnAction $a
        Assert-OfficeTest (-not $state.ok -and $state.code -eq 'VPN_LOCATION_BLOCKED' -and $before -eq $script:operations.Count) "Manual $a must be blocked on $location"
    }
}
$fixtureDirectory = Join-Path $testData 'TCF Office VPN'
[IO.File]::Delete((Join-Path $fixtureDirectory 'remote-network.txt'))
[IO.Directory]::Delete($fixtureDirectory)
[IO.Directory]::Delete($testData)
Write-Output "PASS $script:checks VPN assertions including the manual location gate."
