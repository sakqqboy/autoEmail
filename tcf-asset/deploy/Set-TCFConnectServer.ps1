[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)]
  [Uri]$ApiUrl
)

$ErrorActionPreference = 'Stop'

if ($ApiUrl.Scheme -ne 'https') {
  throw 'The shared TCF Connect API must use HTTPS.'
}

$normalized = $ApiUrl.AbsoluteUri.TrimEnd('/')
if (-not $normalized.EndsWith('/api/v1', [System.StringComparison]::OrdinalIgnoreCase)) {
  throw 'The API URL must end with /api/v1.'
}

$health = Invoke-RestMethod -Uri "$normalized/health" -Headers @{ Accept = 'application/json' } -TimeoutSec 20
if ($health.success -ne $true -or $health.data.status -ne 'ok') {
  throw 'The central API health check did not pass, so this computer was not changed.'
}

$version = Invoke-RestMethod -Uri "$normalized/version" -Headers @{ Accept = 'application/json' } -TimeoutSec 20
if ($version.success -ne $true -or -not ($version.data.schemaVersion -ge 23)) {
  throw 'The central API must have database schema 23 or newer for computer requests. This computer was not changed.'
}

$targetDirectory = Join-Path $env:ProgramData 'TCF Connect'
$target = Join-Path $targetDirectory 'server.json'
New-Item -ItemType Directory -Path $targetDirectory -Force | Out-Null

if (Test-Path -LiteralPath $target) {
  $stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
  Copy-Item -LiteralPath $target -Destination "$target.$stamp.bak"
}

$content = @{ apiUrl = $normalized } | ConvertTo-Json
[System.IO.File]::WriteAllText($target, $content, [System.Text.UTF8Encoding]::new($false))

Write-Host "TCF Connect now uses $normalized"
Write-Host "Configuration: $target"
