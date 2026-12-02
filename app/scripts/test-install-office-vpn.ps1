$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'install-office-vpn.ps1')
. (Join-Path $PSScriptRoot 'office-vpn-network.ps1')
function Check($ok, $message) { if (-not $ok) { throw $message }; $script:checks++ }
$script:checks = 0
$temp = [IO.Path]::GetTempFileName()
try {
    foreach ($encoding in @([Text.Encoding]::GetEncoding(28591),[Text.Encoding]::Unicode,[Text.Encoding]::UTF8)) {
        $original = "# caf$([char]0xe9)`r`n192.168.1.128 alias TCF-NAS # existing`r`n127.0.0.1 localhost"
        [IO.File]::WriteAllText($temp, $original, $encoding)
        $bytes = [IO.File]::ReadAllBytes($temp)
        Check (-not (Update-OfficeHosts $temp -CheckOnly)) 'Missing hosts undetected'
        Update-OfficeHosts $temp
        Check (Update-OfficeHosts $temp -CheckOnly) 'Incomplete hosts after install'
        $after = [IO.File]::ReadAllBytes($temp)
        Check ([Convert]::ToBase64String($bytes) -ceq [Convert]::ToBase64String($after,0,$bytes.Length)) 'Rewrote original bytes'
        $text = [IO.File]::ReadAllText($temp, $encoding)
        Check ($text -match '192\.168\.1\.10\s+TCFSERVER' -and $text -match '192\.168\.1\.129\s+TCF-NAS' -and [regex]::Matches($text,'TCF-NAS').Count -eq 2) 'NAS aliases not preserved'
        Update-OfficeHosts $temp
        Check ([IO.File]::ReadAllBytes($temp).Length -eq $after.Length) 'Duplicate hosts on reinstall'
    }
    $refused = $false
    try { Get-MissingOfficeHosts '10.2.3.4 TCFSERVER' } catch { $refused = $true }
    Check $refused 'An unrelated mapping was silently replaced'
} finally { [IO.File]::Delete($temp) }

# Exercise the real location classifier against an isolated known-office ID.
$previousLocal = $env:LOCALAPPDATA
$fixtureRoot = Join-Path ([IO.Path]::GetTempPath()) ([guid]::NewGuid().ToString())
$cacheDir = Join-Path $fixtureRoot 'TCF Office VPN'
$cache = Join-Path $cacheDir 'office-network.txt'
function Get-NetConnectionProfile { return $script:fixtureProfiles }
function Find-NetRoute { [CmdletBinding()]param($RemoteIPAddress); return $script:fixtureRoute }
function Get-NetAdapter { [CmdletBinding()]param($InterfaceIndex,[switch]$IncludeHidden); return @{ HardwareInterface = $script:physical } }
try {
    $env:LOCALAPPDATA = $fixtureRoot
    [void][IO.Directory]::CreateDirectory($cacheDir)
    [IO.File]::WriteAllText($cache, 'verified-office')
    $script:fixtureProfiles = @([pscustomobject]@{InstanceID='verified-office'; InterfaceAlias='Ethernet'; IPv4Connectivity='Internet'})
    $script:physical = $true
    $script:fixtureRoute = [pscustomobject]@{InterfaceIndex=9; InterfaceAlias='Ethernet'; DestinationPrefix='192.168.1.0/24'; NextHop='0.0.0.0'}
    Check ((Get-OfficeLocation) -eq 'Office') 'An identified physical office was treated as remote'
    $script:physical = $false
    Check ((Get-OfficeLocation) -eq 'Unknown') 'Trusted an unverified virtual interface'
    $script:fixtureRoute.NextHop = '10.0.0.1'; $script:fixtureRoute.DestinationPrefix = '0.0.0.0/0'
    Check ((Get-OfficeLocation) -eq 'Remote') 'Failed to detect an off-office route'
    $script:fixtureProfiles[0].IPv4Connectivity = 'LocalNetwork'
    Check ((Get-OfficeLocation) -eq 'Offline') 'Dialed without internet'
} finally {
    $env:LOCALAPPDATA = $previousLocal
    [IO.File]::Delete($cache)
    [IO.Directory]::Delete($cacheDir)
    [IO.Directory]::Delete($fixtureRoot)
}

Write-Output "PASS $script:checks prerequisite and network classification assertions."
