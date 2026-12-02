# Fixed workstation probes, independent of the network selected on the API host.
function Get-OfficeInternetKey {
    $profiles = @(Get-NetConnectionProfile -ErrorAction Stop | Where-Object {
        $_.IPv4Connectivity -eq 'Internet' -and $_.InterfaceAlias -ine 'TCF VPN'
    })
    return (($profiles.InstanceID | Sort-Object -Unique) -join ',')
}

function Get-OfficeLocation {
    # Owner suspension: no SSH keyscan or TCP probe, including during status/setup.
    return 'Unknown'
    $network = Get-OfficeInternetKey
    if (-not $network) { return 'Offline' }
    $route = @(Find-NetRoute -RemoteIPAddress '192.168.1.253' -ErrorAction Stop | Where-Object { $_.DestinationPrefix })[0]
    if (-not $route) { return 'Unknown' }
    $known = Join-Path $env:LOCALAPPDATA 'TCF Office VPN\office-network.txt'
    $knownOffice = [IO.File]::Exists($known) -and [IO.File]::ReadAllText($known) -eq $network
    if ($route.InterfaceAlias -ieq 'TCF VPN') {
        if ($knownOffice) { return 'Office' }
        $remote = Join-Path $env:LOCALAPPDATA 'TCF Office VPN\remote-network.txt'
        if ([IO.File]::Exists($remote) -and [IO.File]::ReadAllText($remote) -eq $network) { return 'Remote' }
        # Existing Windows tunnels can predate either cache. Only probe the
        # underlying interface, never the NAS through the active tunnel.
        $physical = @(Get-NetAdapter -Physical | Where-Object Status -eq 'Up')
        if (-not $physical.Count) { return 'Unknown' }
        foreach ($adapter in $physical) {
            $onLink = Get-NetRoute -InterfaceIndex $adapter.ifIndex -AddressFamily IPv4 -ErrorAction Stop |
                Where-Object { $_.DestinationPrefix -eq '192.168.1.0/24' -and $_.NextHop -eq '0.0.0.0' }
            if (-not $onLink) { continue }
            $tcp = [Net.Sockets.TcpClient]::new()
            try {
                $tcp.Client.SetSocketOption([Net.Sockets.SocketOptionLevel]::IP, [Net.Sockets.SocketOptionName]31,
                    [Net.IPAddress]::HostToNetworkOrder([int]$adapter.ifIndex))
                try { if ($tcp.ConnectAsync('192.168.1.253',2200).Wait(1500) -and $tcp.Connected) { return 'Unknown' } }
                catch [AggregateException] { if ($_.Exception.InnerException -isnot [Net.Sockets.SocketException]) { throw } }
            } finally { $tcp.Dispose() }
        }
        return 'Remote'
    }
    if ($route.NextHop -ne '0.0.0.0' -or $route.DestinationPrefix -ne '192.168.1.0/24') { return 'Remote' }
    $adapter = Get-NetAdapter -InterfaceIndex $route.InterfaceIndex -IncludeHidden -ErrorAction Stop
    if (-not $adapter.HardwareInterface) { return 'Unknown' }
    if ($knownOffice) { return 'Office' }
    # A home LAN can have the identical subnet. Check the same pinned NAS key used by Dev Office.
    $scan = Join-Path $env:SystemRoot 'System32\OpenSSH\ssh-keyscan.exe'
    if (-not [IO.File]::Exists($scan)) {
        # Without OpenSSH, an unreachable SSH port still rules out the office anchor.
        $tcp = [Net.Sockets.TcpClient]::new()
        try {
            $task = $tcp.ConnectAsync('192.168.1.253', 2200)
            if ($task.Wait(1500) -and $tcp.Connected) { return 'Unknown' }
        } catch {} finally { $tcp.Dispose() }
        return 'Remote'
    }
    $hash = [Security.Cryptography.SHA256]::Create()
    try {
        # Windows PowerShell 5 treats redirected SSH banner text as an error.
        $lines = & { $ErrorActionPreference = 'Continue'; & $scan -T 2 -p 2200 -t rsa,ecdsa,ed25519 192.168.1.253 2>$null }
        $answered = $false
        foreach ($line in $lines) {
            if ($line -notmatch '^\S+\s+(?:ssh-rsa|ssh-ed25519|ecdsa-sha2-\S+)\s+([A-Za-z0-9+/]+=*)\s*$') { continue }
            $answered = $true
            $key = [Convert]::FromBase64String($Matches[1])
            if ([Convert]::ToBase64String($hash.ComputeHash($key)).TrimEnd('=') -ceq '4DwN/LoJicgig8Smrp1hgMdUG9WfQLz9ewNBfjqPw1U') {
                [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($known))
                [IO.File]::WriteAllText($known, $network)
                return 'Office'
            }
        }
        if ($answered) { return 'Unknown' }
    } finally { $hash.Dispose() }
    return 'Remote'
}

function Read-OfficeLocation {
    try { return Get-OfficeLocation } catch { return 'Unknown' }
}

function Get-OfficePausePath {
    return Join-Path $env:LOCALAPPDATA 'TCF Office VPN\pause-network.txt'
}
function Test-OfficeAutoPaused([string]$Network) {
    $path = Get-OfficePausePath
    if (-not [IO.File]::Exists($path)) { return $false }
    if ($Network -and [IO.File]::ReadAllText($path) -eq $Network) { return $true }
    [IO.File]::Delete($path)
    return $false
}
