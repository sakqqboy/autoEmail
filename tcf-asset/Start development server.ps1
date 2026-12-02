$ErrorActionPreference = 'Stop'
$apiRoot = Join-Path $PSScriptRoot 'api'
$nodePath = (Get-Command node.exe).Source
$healthUrl = 'http://127.0.0.1:9060/api/v1/health'

try { & (Join-Path $PSScriptRoot '..\attendance-collector\scripts\Start DEV gateway.ps1') }
catch { Write-Warning $_.Exception.Message }

try {
    $health = Invoke-RestMethod $healthUrl -TimeoutSec 3
    if ($health.success -and $health.data.status -eq 'ok') {
        Write-Output 'Development server is ready at http://127.0.0.1:9060/api/v1'
        exit 0
    }
} catch { }

Push-Location $apiRoot
try {
    & $nodePath 'scripts/local-db.ts' start
    if ($LASTEXITCODE -ne 0) { throw 'The development database could not be started.' }
    $server = Start-Process -FilePath $nodePath -ArgumentList '--watch', '--env-file-if-exists=.env.local', 'src/main.ts' `
        -WorkingDirectory $apiRoot -WindowStyle Hidden -PassThru `
        -RedirectStandardOutput (Join-Path $apiRoot '.local/development-server.out.log') `
        -RedirectStandardError (Join-Path $apiRoot '.local/development-server.err.log')
    for ($attempt = 0; $attempt -lt 30; $attempt++) {
        Start-Sleep -Milliseconds 500
        try {
            $health = Invoke-RestMethod $healthUrl -TimeoutSec 2
            if ($health.success -and $health.data.status -eq 'ok') {
                Write-Output 'Development server is ready at http://127.0.0.1:9060/api/v1'
                exit 0
            }
        } catch { }
        if ($server.HasExited) { throw 'Development server stopped. Check api/.local/development-server.err.log.' }
    }
    throw 'Development server did not become ready. Check api/.local/development-server.err.log.'
} finally {
    Pop-Location
}
