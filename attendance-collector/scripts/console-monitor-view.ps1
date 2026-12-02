param([Parameter(Mandatory=$true)][string]$ProfileRoot,
      [Parameter(Mandatory=$true)][ValidateSet('connectivity','equipment')][string]$ViewerKey)
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'console-view.ps1')
# Read-only process: no worker, SQLite, secret store, network or task control.
$created=$false
$gate=[Threading.Mutex]::new($true,(Get-ConsoleMutexName $ProfileRoot $ViewerKey),[ref]$created)
try {
    $owned=$created
    if (!$owned) {
        try { $owned=$gate.WaitOne(0) } catch [Threading.AbandonedMutexException] { $owned=$true }
    }
    if ($owned) {
        $installRoot=Split-Path $PSScriptRoot -Parent
        $version=(Get-Content -LiteralPath (Join-Path $installRoot 'package.json') -Raw | ConvertFrom-Json).version
        $stream=[IO.File]::OpenRead($PSCommandPath);$sha=[Security.Cryptography.SHA256]::Create()
        try{$hash=([BitConverter]::ToString($sha.ComputeHash($stream))).Replace('-','').ToLowerInvariant()}finally{$stream.Dispose();$sha.Dispose()}
        @{key=$ViewerKey;pid=$PID;version=$version;script=$PSCommandPath;sha256=$hash;startedAt=[DateTimeOffset]::UtcNow.ToString('o')} |
            ConvertTo-Json -Compress | Set-Content -LiteralPath (Join-Path $ProfileRoot ("console-viewer-"+$ViewerKey+".json")) -Encoding UTF8
        if ([Console]::IsOutputRedirected) {Show-ConsoleEvents $ProfileRoot $ViewerKey $version}
        else {$replacement=Show-ConsoleEvents $ProfileRoot $ViewerKey $version}
    }
} finally { if ($owned) { $gate.ReleaseMutex() }; $gate.Dispose() }
if ($replacement) {
    . (Join-Path $replacement 'scripts\console-view.ps1')
    $null=Start-ConsoleViewers $ProfileRoot @($ViewerKey)
}
