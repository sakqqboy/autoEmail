$ErrorActionPreference = 'Stop'
$dir = Join-Path $env:LOCALAPPDATA 'TCF Connect DEV Gateway'
$script = Join-Path $PSScriptRoot 'dev-gateway.mjs'
function Start-DevListener([string]$identityDir, [switch]$Vpn) {
    $settings = Join-Path $identityDir 'client.json'
    if (!(Test-Path -LiteralPath $settings)) { return }
    $gateway = Get-Content -Raw -LiteralPath $settings | ConvertFrom-Json
    $addresses = @{AddressFamily='IPv4'; IPAddress=$gateway.host; ErrorAction='SilentlyContinue'}
    if ($Vpn) {
        $profile = Get-VpnConnection -Name 'TCF VPN' -ErrorAction SilentlyContinue
        if ($profile.ConnectionStatus -ne 'Connected') { return }
        $addresses.InterfaceAlias = 'TCF VPN'
    }
    if (!(Get-NetIPAddress @addresses)) { return }
    if (Get-NetTCPConnection -LocalAddress $gateway.host -LocalPort 9443 -State Listen -ErrorAction SilentlyContinue) { return }
    $arguments = '"' + $script + '"'
    if ($Vpn) { $arguments += ' --vpn' }
    $process = Start-Process -WindowStyle Hidden -FilePath (Get-Command node.exe).Source -ArgumentList $arguments -PassThru -RedirectStandardError (Join-Path $identityDir 'gateway.err.log')
    for ($attempt = 0; $attempt -lt 20; $attempt++) {
        if ($process.HasExited) { throw "DEV gateway stopped. Check gateway.err.log in $identityDir." }
        if (Get-NetTCPConnection -LocalAddress $gateway.host -LocalPort 9443 -State Listen -OwningProcess $process.Id -ErrorAction SilentlyContinue) { return }
        Start-Sleep -Milliseconds 150
    }
    throw 'DEV gateway did not become ready.'
}

try { Start-DevListener $dir } catch { Write-Warning $_.Exception.Message }
Start-DevListener (Join-Path $dir 'vpn') -Vpn
