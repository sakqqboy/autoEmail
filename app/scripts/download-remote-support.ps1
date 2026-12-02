param(
    [Parameter(Mandatory)][ValidatePattern('^\d+\.\d+\.\d+$')][string]$Version,
    [Parameter(Mandatory)][ValidatePattern('^[a-f0-9]{64}$')][string]$Sha256
)
$ErrorActionPreference = 'Stop'
$tempRoot = [IO.Path]::GetFullPath([IO.Path]::GetTempPath())
$folder = Join-Path $tempRoot ('TCF-Remote-Setup-' + [Guid]::NewGuid().ToString('N'))
[IO.Directory]::CreateDirectory($folder) | Out-Null
try {
    $zip = Join-Path $folder 'package.zip'
    $uri = "https://kpconnext.com/api/v1/client-updates/tcf-remote-desktop-$Version-setup.zip"
    $curl = Join-Path $env:WINDIR 'System32\curl.exe'
    if (Test-Path -LiteralPath $curl) {
        & $curl --fail --silent --show-error --proto '=https' --max-time 60 --output $zip $uri
        if ($LASTEXITCODE -ne 0) { throw 'Remote Desktop setup could not reach the TCF server.' }
    } else {
        Invoke-WebRequest -UseBasicParsing -MaximumRedirection 0 -TimeoutSec 60 -Uri $uri -OutFile $zip
    }
    if ((Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash -ne $Sha256) {
        throw 'Remote Desktop setup did not match the signed TCF Connect release.'
    }
    Expand-Archive -LiteralPath $zip -DestinationPath $folder
    & (Join-Path $folder 'Optional Remote Desktop\setup.ps1')
    exit $LASTEXITCODE
} finally {
    $resolved = (Resolve-Path -LiteralPath $folder).Path
    if ([IO.Path]::GetDirectoryName($resolved).TrimEnd('\') -eq $tempRoot.TrimEnd('\') -and
        [IO.Path]::GetFileName($resolved) -match '^TCF-Remote-Setup-[0-9a-f]{32}$') {
        Remove-Item -LiteralPath $resolved -Recurse -Force
    }
}

