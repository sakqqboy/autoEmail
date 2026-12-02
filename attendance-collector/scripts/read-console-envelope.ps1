param([Parameter(Mandatory=$true)][string]$Archive)
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip=[IO.Compression.ZipFile]::OpenRead($Archive)
try {
    $entries=@($zip.Entries | Where-Object FullName -CEQ 'patch.json')
    if ($entries.Count -ne 1 -or $entries[0].Length -lt 1 -or $entries[0].Length -gt 12582912) {
        throw 'The release must contain one bounded patch.json.'
    }
    $stream=$entries[0].Open()
    try {
        $buffer=New-Object byte[] 65536
        $output=[Console]::OpenStandardOutput()
        $total=0
        while (($count=$stream.Read($buffer,0,$buffer.Length)) -gt 0) {
            $total+=$count
            if ($total -gt $entries[0].Length){throw 'Invalid patch length.'}
            $output.Write($buffer,0,$count)
        }
        if ($total -ne $entries[0].Length){throw 'Incomplete patch.'}
    } finally { $stream.Dispose() }
} finally { $zip.Dispose() }
