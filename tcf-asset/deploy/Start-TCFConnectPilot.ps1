# Opens the installed app against the central API for this launch only.
# It does not change the workstation's permanent server selection.
$ErrorActionPreference = 'Stop'
$apiUrl = 'https://kpconnext.com/api/v1'
$exe = Join-Path $env:LOCALAPPDATA 'Programs\TCF Connect\TCF Connect.exe'
if (-not (Test-Path -LiteralPath $exe)) { throw 'Install TCF Connect 0.6.3 first.' }
$versionFile = Join-Path (Split-Path -Parent $exe) 'version.txt'
if ((Get-Content -LiteralPath $versionFile -Raw).Trim() -ne '0.6.3') { throw 'This pilot needs TCF Connect 0.6.3.' }
$health = Invoke-RestMethod "$apiUrl/health" -TimeoutSec 20
$version = Invoke-RestMethod "$apiUrl/version" -TimeoutSec 20
if ($health.success -ne $true -or $health.data.status -ne 'ok' -or
    $version.success -ne $true -or -not ($version.data.schemaVersion -ge 23)) {
  throw 'The central API is not ready.'
}
$env:TCF_CONNECT_API_URL = $apiUrl
$previousRunAsNode = $env:ELECTRON_RUN_AS_NODE
try {
  $env:ELECTRON_RUN_AS_NODE = $null
  Start-Process -FilePath $exe
} finally {
  $env:ELECTRON_RUN_AS_NODE = $previousRunAsNode
}
