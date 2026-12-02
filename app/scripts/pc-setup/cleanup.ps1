function Assert-FixedPath([string]$path) {
    if ($path -notmatch '^[A-Za-z]:\\' -or $path -match '(?:^|\\)\.\.(?:\\|$)' -or $path.Substring(2).Contains(':')) { throw "Invalid local path: $path" }
    $full = [IO.Path]::GetFullPath($path)
    $root = [IO.Path]::GetPathRoot($full)
    if ([IO.DriveInfo]::new($root).DriveType -ne 'Fixed' -or $full.TrimEnd('\') -eq $root.TrimEnd('\')) { throw "Not an item on a local fixed disk: $path" }
    $parent = [IO.Directory]::GetParent($full)
    while ($parent) {
        if ($parent.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw "Linked parent: $($parent.FullName)" }
        $parent = $parent.Parent
    }
    return $full
}
function Test-InTree([string]$path,[string]$root) {
    $root = $root.TrimEnd('\')
    return ($path -ieq $root -or $path.StartsWith($root+'\',[StringComparison]::OrdinalIgnoreCase))
}
function Stop-FileHolder([int]$id) {
    $proc = Get-Process -Id $id -ErrorAction SilentlyContinue
    if (!$proc) { return }
    if (!$proc.Path -or (Test-InTree $proc.Path $env:SystemRoot) -or $proc.ProcessName -match '^(TCF Connect.*|electron|msiexec|powershell|pwsh)$') { throw "Protected file holder: $($proc.ProcessName) PID $id" }
    foreach ($service in @(Get-CimInstance Win32_Service -Filter "ProcessId=$id")) { Stop-Service -Name $service.Name -Force }
    if (Get-Process -Id $id -ErrorAction SilentlyContinue) { Stop-Process -Id $id -Force }
}
function Remove-LocalItem([string]$root,[string]$target) {
    $safeRoot = Assert-FixedPath $root
    $full = Assert-FixedPath $target
    if (!(Test-InTree $full $safeRoot)) { throw "Outside selected item: $target" }
    foreach ($keep in $script:protected) { if ((Test-InTree $full $keep) -or (Test-InTree $keep $full)) { throw "Protected path: $full" } }
    $item = Get-Item -Force -LiteralPath $full
    if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) {
        if ($item.PSIsContainer) { [IO.Directory]::Delete($full,$false) } else { [IO.File]::Delete($full) }
    } elseif ($item.PSIsContainer) {
        foreach ($child in @(Get-ChildItem -LiteralPath $full -Force)) { Remove-LocalItem $safeRoot $child.FullName }
        [IO.Directory]::Delete($full,$false)
    } else {
        try { Remove-Item -LiteralPath $full -Force -ErrorAction Stop }
        catch {
            foreach ($id in [TcfConnect.PcSetup.WindowsNative]::LockingProcesses($full)) { Stop-FileHolder $id }
            Remove-Item -LiteralPath $full -Force -ErrorAction Stop
        }
    }
}
function Get-ProfileStores($profile) {
    $default = Join-Path $profile.LocalPath 'AppData\Roaming\eM Client'
    if (Test-Path -LiteralPath $default) { $default }
    $hive=$profile.SID
    $loaded = Test-Path -LiteralPath "Registry::HKEY_USERS\$hive"
    if (!$loaded) {
        $ntuser = Join-Path $profile.LocalPath 'NTUSER.DAT'
        if (!(Test-Path -LiteralPath $ntuser -PathType Leaf)) { throw "Cannot inspect settings for $($profile.LocalPath)." }
        $hive = 'TCFPcSetup_' + [guid]::NewGuid().ToString('N')
        & "$env:SystemRoot\System32\reg.exe" load "HKU\$hive" $ntuser | Out-Null
        if ($LASTEXITCODE) { throw "Could not read Windows profile $($profile.LocalPath)." }
    }
    try {
        $key = [Microsoft.Win32.Registry]::Users.OpenSubKey("$hive\Software\eM Client")
        if ($key) { try { $db = $key.GetValue('DBLocation',$null,[Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames) } finally { $key.Dispose() } }
        if ($db) {
            $db = $db.Replace('%USERPROFILE%',$profile.LocalPath).Replace('%APPDATA%',(Join-Path $profile.LocalPath 'AppData\Roaming'))
            if (!(Test-Path -LiteralPath $db -PathType Container)) { throw "Custom eM Client database unavailable: $db" }
            $db
        }
    } finally {
        if (!$loaded) {
            & "$env:SystemRoot\System32\reg.exe" unload "HKU\$hive" | Out-Null
            if ($LASTEXITCODE) { throw "Cannot release $($profile.LocalPath) registry hive." }
        }
    }
}
function Get-StoreTree([string]$root) {
    foreach ($item in @(Get-ChildItem -LiteralPath $root -Force)) {
        if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw "Linked file in mail database: $($item.FullName)" }
        $item
        if ($item.PSIsContainer) { Get-StoreTree $item.FullName }
    }
}
function Backup-MailStores([string[]]$stores,[string]$backupRoot='\\tcf-nas\IT\11. Email backup') {
    $stores = @($stores | Where-Object { $_ } | Sort-Object -Unique)
    if (!$stores.Count) { return }
    $run = Join-Path $backupRoot ($env:COMPUTERNAME+'-'+[guid]::NewGuid().ToString('N'))
    [void][IO.Directory]::CreateDirectory($run)
    $manifest = [Collections.Generic.List[object]]::new()
    $number=0
    foreach ($store in $stores) {
        $source = (Assert-FixedPath $store).TrimEnd('\')
        $info = Get-Item -LiteralPath $source -Force
        if (!$info.PSIsContainer -or ($info.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw "Cannot verify mail directory: $source" }
        $dest = Join-Path $run ('store-'+(++$number))
        [void][IO.Directory]::CreateDirectory($dest)
        $entries = @(Get-StoreTree $source)
        foreach ($entry in $entries) {
            $relative = $entry.FullName.Substring($source.Length+1)
            $copy = Join-Path $dest $relative
            if ($entry.PSIsContainer) { [void][IO.Directory]::CreateDirectory($copy); continue }
            [IO.File]::Copy($entry.FullName,$copy,$false)
            $hash=(Get-FileHash -LiteralPath $entry.FullName).Hash
            if ($hash -ne (Get-FileHash -LiteralPath $copy).Hash) { throw "Backup checksum mismatch: $relative" }
            $manifest.Add([pscustomobject]@{ source=$entry.FullName; backup=$copy; sha256=$hash })
        }
        if (@(Get-StoreTree $source).Count -ne $entries.Count) { throw "Mail database changed during backup: $source" }
    }
    if (Get-Process -Name MailClient -ErrorAction SilentlyContinue) { throw 'eM Client reopened during backup.' }
    foreach ($record in $manifest) { if ((Get-FileHash -LiteralPath $record.source).Hash -ne $record.sha256) { throw "Mail database changed: $($record.source)" } }
    [IO.File]::WriteAllText((Join-Path $run 'verified.json'),(ConvertTo-Json -InputObject $manifest.ToArray() -Depth 3))
    Write-Host "Verified mail backup: $run"
}
