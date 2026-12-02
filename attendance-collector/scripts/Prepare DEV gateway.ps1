param(
    [Parameter(Mandatory, ParameterSetName='Lan')][string]$OfficeAddress,
    [Parameter(Mandatory, ParameterSetName='Vpn')][string]$VpnAddress
)
$ErrorActionPreference = 'Stop'
$dir = Join-Path $env:LOCALAPPDATA 'TCF Connect DEV Gateway'
$hostAddress = $OfficeAddress
$certificateName = 'TCF Connect DEV Gateway'
if ($VpnAddress) {
    $profile = Get-VpnConnection -Name 'TCF VPN' -ErrorAction SilentlyContinue
    if ($VpnAddress -notmatch '^192\.168\.2\.([1-9]|[1-9][0-9]|1[0-9][0-9]|2[0-4][0-9]|25[0-4])$' -or
        $profile.ConnectionStatus -ne 'Connected' -or
        !(Get-NetIPAddress -InterfaceAlias 'TCF VPN' -AddressFamily IPv4 -IPAddress $VpnAddress -ErrorAction SilentlyContinue)) {
        throw 'Choose the address already assigned to this computer by TCF VPN.'
    }
    $hostAddress = $VpnAddress
    $dir = Join-Path $dir 'vpn'
    $certificateName += ' over TCF VPN'
} elseif ($OfficeAddress -notmatch '^192\.168\.1\.([1-9]|[1-9][0-9]|1[0-9][0-9]|2[0-4][0-9]|25[0-4])$' -or
    !(Get-NetIPAddress -AddressFamily IPv4 -IPAddress $OfficeAddress -ErrorAction SilentlyContinue)) {
    throw 'Choose this DEV computer''s address on the TCF office LAN.'
}
New-Item -ItemType Directory -Path $dir -Force | Out-Null
$key = Join-Path $dir 'server.key'
$cert = Join-Path $dir 'server.pem'
$settings = Join-Path $dir 'client.json'
if (Test-Path $settings) {
    $saved = Get-Content -LiteralPath $settings -Raw | ConvertFrom-Json
    if ($saved.host -ne $hostAddress) { throw 'The existing gateway certificate belongs to another address.' }
} else {
    if ((Test-Path $key) -or (Test-Path $cert)) { throw 'Incomplete DEV gateway identity. Inspect the existing key and certificate before continuing.' }
    $openssl = (Get-Command openssl.exe -ErrorAction SilentlyContinue).Source
    if (!$openssl) { $openssl = Join-Path $env:ProgramFiles 'Git\usr\bin\openssl.exe' }
    & $openssl req -x509 -newkey rsa:3072 -nodes -sha256 -days 730 -keyout $key -out $cert -subj "/CN=$certificateName" -addext "subjectAltName=IP:$hostAddress" -addext 'extendedKeyUsage=serverAuth' -addext 'basicConstraints=critical,CA:FALSE'
    if ($LASTEXITCODE -ne 0) { throw 'Could not create the DEV gateway identity.' }
    $public = @{host=$hostAddress; machine=[Environment]::MachineName; certificate=[IO.File]::ReadAllText($cert)}
    [IO.File]::WriteAllText($settings, ($public | ConvertTo-Json), [Text.UTF8Encoding]::new($false))
}
Write-Output "DEV gateway configured for $hostAddress on port 9443."
