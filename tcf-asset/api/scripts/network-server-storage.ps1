# Fixed, read-only command for an administrator-authorized SSH key.
$ErrorActionPreference = 'Stop'
try {
    $volumes = @(Get-CimInstance Win32_LogicalDisk -Filter 'DriveType=3' | Where-Object { $_.Size -gt 0 } | ForEach-Object {
        @{ name = $_.DeviceID; totalBytes = [long]$_.Size; freeBytes = [long]$_.FreeSpace; usedBytes = [long]($_.Size - $_.FreeSpace) }
    })
    if ($volumes.Count -eq 0) { throw 'No mounted storage' }
    @{ hostname = $env:COMPUTERNAME; volumes = $volumes; vpn = $null } | ConvertTo-Json -Depth 4 -Compress
} catch {
    [Console]::Error.WriteLine('Server readings unavailable')
    exit 1
}
