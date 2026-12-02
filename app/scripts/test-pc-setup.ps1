# Fixture-only checks. All files created or removed are under one disposable test directory.
$ErrorActionPreference='Stop'
$helpers=Join-Path $PSScriptRoot 'pc-setup'
. (Join-Path $helpers 'cleanup.ps1')
Add-Type -Path (Join-Path $helpers 'WindowsNative.cs')
$fixture=Join-Path ([IO.Path]::GetTempPath()) ('tcf-pc-setup-test-'+[guid]::NewGuid().ToString('N'))
try {
    $one=Join-Path $fixture 'account-one'; $two=Join-Path $fixture 'account-two'; $dest=Join-Path $fixture 'nas'
    [void][IO.Directory]::CreateDirectory($one); [void][IO.Directory]::CreateDirectory($two)
    [IO.File]::WriteAllText((Join-Path $one 'accounts.dat'),'fixture-one')
    [IO.File]::WriteAllText((Join-Path $two 'accounts.dat'),'fixture-two')
    function Get-Process { param($Name,$ErrorAction) return }
    Backup-MailStores @($one,$two) $dest
    $manifest=Get-ChildItem -LiteralPath $dest -Recurse -Filter 'verified.json'
    $rows=Get-Content -LiteralPath $manifest.FullName -Raw | ConvertFrom-Json
    if ($rows.Count -ne 2) {throw 'Missing fixture account'}
    foreach ($row in $rows) { if ((Get-FileHash -LiteralPath $row.backup).Hash -ne $row.sha256) {throw 'Hash mismatch'} }
    $failed=$false
    try { Backup-MailStores @($one) (Join-Path $one 'accounts.dat') } catch { $failed=$true }
    if (!$failed -or !(Test-Path -LiteralPath (Join-Path $one 'accounts.dat'))) {throw 'Failed backup did not preserve the source'}
    $failed=$false; try { Remove-LocalItem $one (Join-Path $two 'accounts.dat') } catch {$failed=$true}
    if (!$failed) {throw 'Cross-root deletion was accepted'}
    $junction=Join-Path $one 'linked'
    [void](New-Item -ItemType Junction -Path $junction -Target $two)
    $failed=$false; try {Remove-LocalItem $one (Join-Path $junction 'accounts.dat')} catch {$failed=$true}
    if (!$failed) {throw 'Followed a junction'}
    Remove-LocalItem $one $junction
    if (!(Test-Path (Join-Path $two 'accounts.dat'))) {throw 'Junction target was removed'}
    $script:protected=@($two)
    $failed=$false; try {Remove-LocalItem $two $two} catch {$failed=$true}
    if (!$failed) {throw 'Protected path was removed'}
    'PASS: verified two mail stores, NAS failure, path containment, junction and protected directory.'
} finally {
    $script:protected=@()
    if ((Split-Path $fixture) -eq ([IO.Path]::GetTempPath()).TrimEnd('\') -and (Split-Path $fixture -Leaf) -match '^tcf-pc-setup-test-[0-9a-f]{32}$' -and (Test-Path -LiteralPath $fixture)) {
        Remove-LocalItem $fixture $fixture
    }
}
