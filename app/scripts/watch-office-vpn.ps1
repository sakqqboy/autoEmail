# Migration for the 0.6.61 Startup link, including clients updated in place.
# Old Startup shortcuts may still invoke this file with -Registration.
param([string]$Mode, [string]$Registration)
$ErrorActionPreference = 'Stop'
$link = Join-Path ([Environment]::GetFolderPath('Startup')) 'TCF Office VPN.lnk'
if (Test-Path -LiteralPath $link) {
    $shortcut = (New-Object -ComObject WScript.Shell).CreateShortcut($link)
    if ($shortcut.Arguments.IndexOf('"' + $PSCommandPath + '"', [StringComparison]::OrdinalIgnoreCase) -ge 0) {
        Remove-Item -LiteralPath $link
    }
}
