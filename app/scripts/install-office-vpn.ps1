# Run as the installing user. Only the hosts and HKLM writes need elevation.
[CmdletBinding()]
param([switch]$MachineOnly)
$ErrorActionPreference = 'Stop'

function Get-MissingOfficeHosts([string]$Text) {
    $required = [ordered]@{'192.168.1.10'='TCFSERVER';'192.168.1.128'='TCF-NAS';'192.168.1.129'='TCF-NAS'}
    $seen = @{}
    foreach ($line in $Text -split '\r?\n') {
        $fields = (($line -split '#', 2)[0].Trim() -split '\s+')
        foreach ($alias in @($fields | Select-Object -Skip 1)) {
            if ($alias -notin $required.Values) { continue }
            if ($required[$fields[0]] -ine $alias) { throw "Conflicting hosts mapping for $alias. Review the hosts file and retry." }
            $seen[$fields[0]] = $true
        }
    }
    foreach ($ip in $required.Keys) {
        if (-not $seen[$ip]) { "$ip`t$($required[$ip])" }
    }
}

function Update-OfficeHosts([string]$Path, [switch]$CheckOnly) {
    # Append ASCII mappings in the original encoding, preserving ACLs, BOM, comments and aliases.
    $access = if ($CheckOnly) { [IO.FileAccess]::Read } else { [IO.FileAccess]::ReadWrite }
    $stream = [IO.File]::Open($Path, 'Open', $access, 'Read')
    try {
        $reader = [IO.StreamReader]::new($stream, [Text.Encoding]::GetEncoding(28591), $true, 4096, $true)
        try { $content = $reader.ReadToEnd(); $encoding = $reader.CurrentEncoding } finally { $reader.Dispose() }
        $missing = @(Get-MissingOfficeHosts $content)
        if ($CheckOnly) { return ($missing.Count -eq 0) }
        if ($missing.Count) {
            $separator = if ($content -and -not $content.EndsWith("`n")) { "`r`n" } else { '' }
            $bytes = $encoding.GetBytes($separator + ($missing -join "`r`n") + "`r`n")
            [void]$stream.Seek(0, 'End')
            $stream.Write($bytes, 0, $bytes.Length)
            $stream.Flush($true)
        }
    } finally { $stream.Dispose() }
}

function Backup-OfficePolicy {
    $backup = Join-Path ([Environment]::GetFolderPath('UserProfile')) 'regbakup.reg'
    if ([IO.File]::Exists($backup)) {
        if (-not (Select-String -LiteralPath $backup -SimpleMatch '[HKEY_LOCAL_MACHINE\SYSTEM\CurrentControlSet\Services\PolicyAgent]' -Quiet)) {
            throw 'regbakup.reg already exists and is not a PolicyAgent export. Move it aside and retry.'
        }
        return
    }
    $temp = "$backup.$([guid]::NewGuid()).tmp"
    try {
        & "$env:SystemRoot\System32\reg.exe" export 'HKLM\SYSTEM\CurrentControlSet\Services\PolicyAgent' $temp | Out-Null
        if ($LASTEXITCODE -ne 0) { throw 'Could not back up PolicyAgent. Windows settings have not been changed.' }
        [IO.File]::Move($temp, $backup)
    } finally { if ([IO.File]::Exists($temp)) { [IO.File]::Delete($temp) } }
}

function Test-OfficePolicy {
    $key = Get-Item 'HKLM:\SYSTEM\CurrentControlSet\Services\PolicyAgent'
    $name = 'AssumeUDPEncapsulationContextOnSendRule'
    return ($key.GetValue($name) -eq 2 -and $key.GetValueKind($name) -eq 'DWord')
}

if ($MyInvocation.InvocationName -eq '.') { return }
try {
    . (Join-Path $PSScriptRoot 'office-vpn-network.ps1')
    if ((Read-OfficeLocation) -ne 'Remote') { throw 'TCF VPN setup requires a verified external network.' }
    $hostsFile = Join-Path $env:SystemRoot 'System32\drivers\etc\hosts'
    if ($MachineOnly) {
        Update-OfficeHosts $hostsFile
        if (-not (Test-OfficePolicy)) {
            & "$env:SystemRoot\System32\reg.exe" add 'HKLM\SYSTEM\CurrentControlSet\Services\PolicyAgent' /f /v AssumeUDPEncapsulationContextOnSendRule /t REG_DWORD /d 2 | Out-Null
            if ($LASTEXITCODE -ne 0 -or -not (Test-OfficePolicy)) { throw 'Windows could not set the PolicyAgent NAT rule.' }
        }
        exit 0
    }
    $hostsReady = Update-OfficeHosts $hostsFile -CheckOnly
    $policyReady = Test-OfficePolicy
    Backup-OfficePolicy
    if (-not $hostsReady -or -not $policyReady) {
        $process = Start-Process "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe" -Verb RunAs -Wait -PassThru -WindowStyle Hidden -ArgumentList "-NoProfile -NonInteractive -ExecutionPolicy Bypass -File `"$PSCommandPath`" -MachineOnly"
        if ($process.ExitCode -ne 0 -or -not (Update-OfficeHosts $hostsFile -CheckOnly) -or -not (Test-OfficePolicy)) {
            throw 'Windows VPN prerequisites could not be set. Run Install.bat again.'
        }
        if (-not $policyReady) { Write-Output 'Restart Windows after setup to activate the IPsec NAT setting.' }
    }
    exit 0
} catch { [Console]::Error.WriteLine($_.Exception.Message); exit 1 }
