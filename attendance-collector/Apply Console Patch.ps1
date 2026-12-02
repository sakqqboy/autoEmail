param([string]$InstallRoot,[switch]$VerifyOnly)
$ErrorActionPreference='Stop'
$edition=(Get-Content -LiteralPath (Join-Path $PSScriptRoot 'edition.json') -Raw | ConvertFrom-Json).edition
if($edition -notin @('production','dev')){throw 'Invalid console patch edition.'}
if(!$InstallRoot){$name=if($edition -eq 'production'){'TCF Connect Data Service Console'}else{'TCF Connect Data Service Console DEV'};$InstallRoot=Join-Path $env:LOCALAPPDATA ('Programs\'+$name)}
$InstallRoot=[IO.Path]::GetFullPath($InstallRoot)
$runtime=Join-Path $InstallRoot 'runtime\node.exe'
$lock=Get-Content -LiteralPath (Join-Path $PSScriptRoot 'runtime.lock.json') -Raw | ConvertFrom-Json
$stream=[IO.File]::OpenRead($runtime);$sha=[Security.Cryptography.SHA256]::Create()
try{$hash=([BitConverter]::ToString($sha.ComputeHash($stream))).Replace('-','').ToLowerInvariant()}finally{$stream.Dispose();$sha.Dispose()}
if($hash -ne $lock.sha256){throw 'The installed Node runtime does not match this console patch.'}
# Run the updater outside the installation so its runtime does not lock a swap.
$temp=Join-Path ([IO.Path]::GetTempPath()) ('TCF-console-patch-'+[Guid]::NewGuid().ToString())
$null=New-Item -ItemType Directory -Path $temp
$node=Join-Path $temp 'node.exe';Copy-Item -LiteralPath $runtime -Destination $node
$options=@((Join-Path $PSScriptRoot 'scripts\apply-console-patch.mjs'),$InstallRoot)
if($VerifyOnly){$options+='--verify-only'}
try {
    & $node --no-warnings @options
    if($LASTEXITCODE -ne 0){throw 'Console patch did not complete. Read the message above; backups are retained.'}
} finally {
    # Only the temporary runtime created above; never recurse into a profile.
    try { Remove-Item -LiteralPath $node -ErrorAction Stop; Remove-Item -LiteralPath $temp -ErrorAction Stop } catch {}
}
