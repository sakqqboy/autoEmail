[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
$categoryColors=@{
    PRINTER='Cyan'; FINGER_SCANNER='Magenta'; ACCESS_POINT='Blue'; ROUTER='DarkCyan'
    SWITCH='White'; SERVER='DarkMagenta'; HPE='Gray'; INTERNET='DarkGray'
    SYSTEM='Gray'; OTHER='Gray'
}
$script:ConsoleMonitorNames=[ordered]@{
    infrastructure='Internet'; network='Network Devices'
    devices='Finger Scanner & Printer'; attendance='Time Attendance'; servers='Servers'; overview='Overview'
}
$script:ConsoleWindows=[ordered]@{
    connectivity=@{ title='Internet & Network'; sections=@('infrastructure','network') }
    equipment=@{ title='Scanners, Printers & Servers'; sections=@('devices','servers','attendance') }
}
$script:ConsoleViewerEntry=Join-Path $PSScriptRoot 'console-monitor-view.ps1'

function Read-ConsoleSnapshot($profile,$file='console-devices.json') {
    try {
        $snapshot=Get-Content -LiteralPath (Join-Path $profile $file) -Raw -Encoding UTF8 | ConvertFrom-Json
        if ($snapshot.version -eq 1) { return $snapshot }
    } catch {}
    return $null
}

function Get-ConsoleViewerKeys { $script:ConsoleWindows.Keys }

function Get-ConsoleMutexName($profile,$key) {
    $sha=[Security.Cryptography.SHA256]::Create()
    try {
        $identity=[IO.Path]::GetFullPath($profile).TrimEnd('\').ToUpperInvariant()+"`n"+$key
        $hash=([BitConverter]::ToString($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($identity)))).Replace('-','')
        return 'Local\TCFDataViewer-'+$hash
    } finally { $sha.Dispose() }
}

function Test-ConsoleViewerOpen($profile,$key) {
    # Only the window creates this object. A poll must never acquire the
    # mutex while the new viewer is claiming its single-instance slot.
    $gate=$null
    try {
        return [Threading.Mutex]::TryOpenExisting((Get-ConsoleMutexName $profile $key),[Security.AccessControl.MutexRights]::Synchronize,[ref]$gate)
    } finally { if ($gate) { $gate.Dispose() } }
}

function Start-ConsoleViewers($profile,$keys=(Get-ConsoleViewerKeys)) {
    $gate=[Threading.Mutex]::new($false,(Get-ConsoleMutexName $profile '@launch'))
    try {
        try { $owned=$gate.WaitOne(0) } catch [Threading.AbandonedMutexException] { $owned=$true }
        if (!$owned) { return }
        foreach ($key in $keys) {
            if (Test-ConsoleViewerOpen $profile $key) { continue }
            # Safe quoting plus UTF-16 encoding preserves Unicode and spaces.
            $command="& '"+$script:ConsoleViewerEntry.Replace("'","''")+"' -ProfileRoot '"+$profile.Replace("'","''")+"' -ViewerKey '"+$key+"'"
            $encoded=[Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($command))
            $exe=Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
            $child=Start-Process -FilePath $exe -ArgumentList @('-NoLogo','-NoProfile','-ExecutionPolicy','Bypass','-EncodedCommand',$encoded) -WindowStyle Normal -PassThru
            $until=[DateTime]::UtcNow.AddSeconds(30)
            while (!(Test-ConsoleViewerOpen $profile $key) -and !$child.HasExited -and [DateTime]::UtcNow -lt $until) { Start-Sleep -Milliseconds 50 }
            if (!(Test-ConsoleViewerOpen $profile $key)) { $child.Dispose(); throw ('Viewer could not open: '+$key) }
            [pscustomobject]@{id=$key;pid=$child.Id}
            $child.Dispose()
        }
    } finally { if ($owned) { $gate.ReleaseMutex() }; $gate.Dispose() }
}

function Get-ConsoleDeviceGroup($category) {
    switch ($category) {
        {$_ -in @('ACCESS_POINT','ROUTER','SWITCH','HPE')} { return 'network' }
        {$_ -in @('FINGER_SCANNER','PRINTER')} { return 'devices' }
        'INTERNET' { return 'infrastructure' }
        'SERVER' { return 'servers' }
        default { return 'overview' }
    }
}

function Test-ConsoleEventMatches($event,$key) {
    if ($event.type -eq 'ATTENDANCE_RECEIVED') { return ($key -ceq 'attendance') }
    if ($event.type -like 'DEVICE_*') { return ((Get-ConsoleDeviceGroup $event.category) -ceq $key) }
    return ($key -ceq 'overview')
}

function Get-ConsoleDeviceState($device,[DateTimeOffset]$now=[DateTimeOffset]::UtcNow) {
    if (!$device -or !$device.observedAt) { return 'UNAVAILABLE' }
    try { $age=($now-[DateTimeOffset]::Parse($device.observedAt)).TotalSeconds } catch { return 'UNAVAILABLE' }
    if ($age -gt $device.staleAfterSeconds -or $age -lt -30) { return 'STALE' }
    if (!$device.available) { return 'UNAVAILABLE' }
    return ([string]$device.state).ToUpperInvariant()
}

function Test-ConsoleMonitorFresh($monitor,[DateTimeOffset]$now=[DateTimeOffset]::UtcNow) {
    try { $age=($now-[DateTimeOffset]::Parse($monitor.updatedAt)).TotalSeconds; return ($age -ge -30 -and $age -le 35) } catch { return $false }
}

function Get-ConsoleCollectionState($monitor,$key,[DateTimeOffset]$now=[DateTimeOffset]::UtcNow) {
    if (!(Test-ConsoleMonitorFresh $monitor $now)) { return 'UNKNOWN (status stale/unavailable)' }
    if ($monitor.service.state -eq 'stopped') { return 'STOPPED' }
    if ($key -eq 'attendance') {
        if ($monitor.attendance.permission -ne 'allowed') { return ('PAUSED (permission '+$monitor.attendance.permission+')') }
        if ($monitor.attendance.running) { return 'RUNNING' }
    } elseif ($monitor.network.running) { return 'RUNNING' }
    return 'PAUSED'
}

function Get-ConsoleGroupSummary($snapshot,$key,[DateTimeOffset]$now=[DateTimeOffset]::UtcNow) {
    if (!$snapshot) { return 'Register unavailable' }
    $devices=@($snapshot.devices | Where-Object { (Get-ConsoleDeviceGroup $_.category) -eq $key })
    if (!$devices.Count) { return 'No registered sources' }
    $states=@($devices | ForEach-Object { Get-ConsoleDeviceState $_ $now })
    return (($states | Group-Object | Sort-Object { [array]::IndexOf(@('ALERT','STALE','UNAVAILABLE','WATCH','NORMAL'),$_.Name) } | ForEach-Object { $_.Name+': '+$_.Count }) -join ', ')
}

function Get-ConsoleAttendanceHealth($monitor,[DateTimeOffset]$now=[DateTimeOffset]::UtcNow) {
    if (!(Test-ConsoleMonitorFresh $monitor $now) -or $monitor.attendance.permission -ne 'allowed') { return 'UNAVAILABLE' }
    try {
        $age=($now-[DateTimeOffset]::Parse($monitor.attendance.lastReadAt)).TotalSeconds
        if ($age -gt 90 -or $age -lt -30) { return 'STALE' }
        return 'FRESH'
    } catch { return 'UNAVAILABLE' }
}

function Format-ConsoleTime($value) {
    try { return [DateTimeOffset]::Parse($value).ToOffset([TimeSpan]::FromHours(7)).ToString('MM-dd HH:mm:ss') } catch { return 'Never' }
}

function Get-ConsoleOverviewLines($profile,$snapshot,$monitor,[DateTimeOffset]$now=[DateTimeOffset]::UtcNow) {
    $fresh=Test-ConsoleMonitorFresh $monitor $now
    'Collector: '+$(if($fresh){$monitor.service.state.ToUpperInvariant()}else{'UNKNOWN - status stale/unavailable'})+' | Updated: '+(Format-ConsoleTime $monitor.updatedAt)+$(if($monitor.service.notice){' | WATCH: '+$monitor.service.notice})
    foreach ($key in @('infrastructure','network','devices','attendance')) {
        $data=if($key -eq 'attendance') {
            if (!$fresh -or $monitor.attendance.permission -ne 'allowed') { 'Unavailable' }
            elseif ($monitor.attendance.date -ne $now.ToOffset([TimeSpan]::FromHours(7)).ToString('yyyy-MM-dd')) { 'Waiting for current Bangkok day' }
            else { (Get-ConsoleAttendanceHealth $monitor $now)+' | received today: '+$monitor.attendance.total }
        } else { Get-ConsoleGroupSummary $snapshot $key $now }
        $script:ConsoleMonitorNames[$key]+' | Collection: '+(Get-ConsoleCollectionState $monitor $key $now)+' | Data: '+$data
    }
    'Network | Last read: '+$monitor.network.lastReadAt+' | Central ACK: '+$monitor.network.lastSentAt+' | Pending: '+$monitor.network.pending
    'Attendance | Central ACK: '+$monitor.attendance.lastSentAt+' | Pending: '+$monitor.attendance.pending
    if ($monitor.localStore) {
        'Local TCF database | Raw records: '+$monitor.localStore.scanner.total+' | Full read: '+(Format-ConsoleTime $monitor.localStore.scanner.lastReadAt)+' | Latest scan: '+(Format-ConsoleTime $monitor.localStore.scanner.latestScanAt)
        'Local employees | Central records: '+$(if($null -eq $monitor.localStore.employees.total){'Not received'}else{$monitor.localStore.employees.total})+' | Received: '+(Format-ConsoleTime $monitor.localStore.employees.receivedAt)
        foreach($notice in @($monitor.localStore.scanner.error,$monitor.localStore.employees.error)) { if($notice){'Local database notice: '+$notice} }
    }
    foreach ($notice in @($monitor.network.error,$monitor.network.uploadError,$monitor.attendance.error,$monitor.attendance.uploadError)) {
        if ($notice) { 'Notice: '+$notice }
    }
    foreach ($device in $snapshot.devices) {
        if ((Get-ConsoleDeviceGroup $device.category) -eq 'overview') {
            '['+(Get-ConsoleDeviceState $device $now)+'] '+$device.name+' | '+$device.ip+' | '+$device.category+' ['+$device.id+'] | '+$device.detail+' | Last: '+$device.observedAt
        }
    }
}

function Write-ConsoleEvent($event) {
    $time=[DateTimeOffset]::Parse($event.at).ToOffset([TimeSpan]::FromHours(7)).ToString('MM-dd HH:mm:ss')
    $category=$categoryColors[[string]$event.category]; if (!$category) { $category='Gray' }
    Write-Host "$time [$($event.category)] " -ForegroundColor $category -NoNewline
    $status=switch ($event.state) { 'alert' {'Red'} 'watch' {'DarkYellow'} default {'Green'} }
    if ($event.state -eq 'watch' -and $Host.UI.SupportsVirtualTerminal) {
        $escape=[char]27; Write-Host "${escape}[38;2;255;165;0mWATCH${escape}[0m " -NoNewline
    } else { Write-Host ($event.state.ToUpperInvariant()+' ') -ForegroundColor $status -NoNewline }
    $identity=if($event.deviceId){' ['+$event.deviceId+']'}else{''}
    Write-Host ($event.label+$identity+$(if($event.detail){' | '+$event.detail}))
}

function Get-ConsoleAttendanceLines($monitor,[DateTimeOffset]$now=[DateTimeOffset]::UtcNow) {
    $day=$now.ToOffset([TimeSpan]::FromHours(7)).ToString('yyyy-MM-dd')
    if ($monitor.localStore) {
        'Local TCF database: '+$monitor.localStore.scanner.total+' raw records | Full read: '+(Format-ConsoleTime $monitor.localStore.scanner.lastReadAt)
        'Employee database: '+$(if($null -eq $monitor.localStore.employees.total){'Not received'}else{$monitor.localStore.employees.total})+' | Received: '+(Format-ConsoleTime $monitor.localStore.employees.receivedAt)
        foreach($notice in @($monitor.localStore.scanner.error,$monitor.localStore.employees.error)) { if($notice){'Local database notice: '+$notice} }
    }
    'Bangkok date: '+$day+' | Collection: '+(Get-ConsoleCollectionState $monitor 'attendance' $now)
    if (!(Test-ConsoleMonitorFresh $monitor $now) -or $monitor.attendance.permission -ne 'allowed') {
        'Individual scans unavailable: current Time Attendance permission/status is required.'; return
    }
    $attendance=$monitor.attendance
    if ($attendance.date -ne $day) { 'Waiting for the current Bangkok day snapshot.'; return }
    'Source: '+$attendance.source+' | Received today: '+$attendance.total+' | Showing latest: '+@($attendance.rows).Count
    'Input: '+(Get-ConsoleAttendanceHealth $monitor $now)+' | Last successful read: '+$attendance.lastReadAt+' | Latest scan: '+$attendance.lastScan
    if ($attendance.archive) {
        'Saved on this PC | TCF: '+$attendance.archive.tcf+' | IAPF: '+$attendance.archive.iapf
        if ($attendance.archive.iapfState) { 'IAPF archive: '+$attendance.archive.iapfState }
    }
    'Raw scanner records only. Person names and IN/OUT meaning are not available; completeness is not verified.'
    if (!$attendance.rows.Count) { 'No scans received for this day.' }
    foreach ($row in $attendance.rows) {
        $at=[DateTimeOffset]::Parse($row.recordTime).ToOffset([TimeSpan]::FromHours(7))
        if ($at.ToString('yyyy-MM-dd') -ne $day) { continue }
        $at.ToString('HH:mm:ss')+' | Scanner ID: '+$row.deviceUserId+' | Status code: '+$(if($null -eq $row.status){'Unknown'}else{$row.status})+' | Punch code: '+$(if($null -eq $row.punch){'Unknown'}else{$row.punch})
    }
    if ($attendance.error) { 'Notice: '+$attendance.error }
}

function Get-ConsoleTextUnits([string]$text) {
    $text=$text -replace '[\x00-\x1f\x7f-\x9f]',' '
    $iterator=[Globalization.StringInfo]::GetTextElementEnumerator($text)
    while ($iterator.MoveNext()) {
        $unit=$iterator.GetTextElement(); $code=[char]::ConvertToUtf32($unit,0)
        $wide=($code -ge 0x1100 -and ($code -le 0x115f -or $code -ge 0x2329 -and $code -le 0x232a -or $code -ge 0x2e80 -and $code -le 0xa4cf -or $code -ge 0xac00 -and $code -le 0xd7a3 -or $code -ge 0xf900 -and $code -le 0xfaff -or $code -ge 0xfe10 -and $code -le 0xfe6f -or $code -ge 0xff01 -and $code -le 0xff60 -or $code -ge 0x1f300))
        [pscustomobject]@{text=$unit;cells=$(if($wide){2}else{1})}
    }
}

function Fit-ConsoleText([string]$text,[int]$width) {
    if ($width -le 0) { return '' }
    # Fast path for the usual ASCII status text.
    if ($text -notmatch '[^\x20-\x7e]') { return $text.Substring(0,[Math]::Min($text.Length,$width)).PadRight($width) }
    $out=[Text.StringBuilder]::new(); $cells=0
    foreach ($unit in (Get-ConsoleTextUnits $text)) { if($cells+$unit.cells -gt $width){break}; $null=$out.Append($unit.text); $cells+=$unit.cells }
    return $out.ToString()+(' '*($width-$cells))
}

function Wrap-ConsoleText([string]$text,[int]$width) {
    if ($width -lt 1) { return }
    if (!$text) { ''; return }
    if ($text -notmatch '[^\x20-\x7e]') {
        for($start=0;$start -lt $text.Length;$start+=$width){$text.Substring($start,[Math]::Min($width,$text.Length-$start))}; return
    }
    $out=[Text.StringBuilder]::new(); $cells=0
    foreach ($unit in (Get-ConsoleTextUnits $text)) {
        if($cells+$unit.cells -gt $width){$out.ToString();$null=$out.Clear();$cells=0}
        $null=$out.Append($unit.text);$cells+=$unit.cells
    }
    if($out.Length){$out.ToString()}
}

function Get-ConsoleLineColor([string]$text) {
    if ($text -match '\[ALERT\]|ALERT:|\bDOWN\b') { return 'Red' }
    if ($text -match 'WATCH|STALE|UNAVAILABLE|UNKNOWN|PAUSED|Unavailable|unavailable|permission|not verified') { return 'DarkYellow' }
    if ($text -match '\[NORMAL\]|NORMAL:|FRESH') { return 'Green' }
    return 'Gray'
}

function New-ConsoleFrameLine([string]$text,[string]$color='Gray') {
    [pscustomobject]@{text=$text;segments=@([pscustomobject]@{text=$text;color=$color})}
}

function Get-ConsoleSectionLines($snapshot,$monitor,$key,[DateTimeOffset]$now,[bool]$compact=$false) {
    if ($key -eq 'attendance') {
        $day=$now.ToOffset([TimeSpan]::FromHours(7)).ToString('yyyy-MM-dd')
        if (!$compact -or !(Test-ConsoleMonitorFresh $monitor $now) -or $monitor.attendance.permission -ne 'allowed' -or $monitor.attendance.date -ne $day) { Get-ConsoleAttendanceLines $monitor $now; return }
        $attendance=$monitor.attendance
        $day+' | '+(Get-ConsoleAttendanceHealth $monitor $now)+' | Received: '+$attendance.total
        'Raw scanner IDs and codes'
        if (!$attendance.rows.Count) { 'No scans received today.' }
        foreach ($row in $attendance.rows) {
            $at=[DateTimeOffset]::Parse($row.recordTime).ToOffset([TimeSpan]::FromHours(7))
            if ($at.ToString('yyyy-MM-dd') -ne $day) { continue }
            $at.ToString('HH:mm:ss')+' | Scanner ID: '+$row.deviceUserId+' | Status: '+$(if($null -eq $row.status){'?'}else{$row.status})+' | Punch: '+$(if($null -eq $row.punch){'?'}else{$row.punch})
        }
        return
    }
    if ($key -eq 'overview') { Get-ConsoleOverviewLines '' $snapshot $monitor $now; return }
    'Collection: '+(Get-ConsoleCollectionState $monitor $key $now)+' | '+(Get-ConsoleGroupSummary $snapshot $key $now)
    foreach ($device in $snapshot.devices) {
        if ((Get-ConsoleDeviceGroup $device.category) -ne $key) { continue }
        '['+(Get-ConsoleDeviceState $device $now)+'] '+$device.name+' ['+$device.id+']'
        $(if($device.ip){$device.ip+' | '})+$device.detail+' | Last: '+(Format-ConsoleTime $device.observedAt)
    }
}

function Get-ConsolePanel($snapshot,$monitor,$key,[int]$width,[int]$height,[int]$page,[DateTimeOffset]$now,[bool]$compact=$false) {
    $inner=[Math]::Max(1,$width-4);$capacity=[Math]::Max(1,$height-2)
    $content=@(Get-ConsoleSectionLines $snapshot $monitor $key $now $compact | ForEach-Object { Wrap-ConsoleText $_ $inner })
    $pages=[Math]::Max(1,[int][Math]::Ceiling($content.Count/[double]$capacity)); $page=[Math]::Max(0,[Math]::Min($page,$pages-1))
    New-ConsoleFrameLine ('+-'+(Fit-ConsoleText (' '+$script:ConsoleMonitorNames[$key]+' ') ($width-4))+'-+') 'Cyan'
    for($line=0;$line -lt $capacity;$line++) {
        $index=$page*$capacity+$line; $value=if($index -lt $content.Count){$content[$index]}else{''}
        New-ConsoleFrameLine ('| '+(Fit-ConsoleText $value $inner)+' |') (Get-ConsoleLineColor $value)
    }
    $hint=if($pages -gt 1){'Page '+($page+1)+'/'+$pages+' | Select section for PgUp/PgDn'}else{'End'}
    $footer=New-ConsoleFrameLine ('+-'+(Fit-ConsoleText $hint ($width-4))+'-+') 'DarkGray'
    $footer | Add-Member -NotePropertyName page -NotePropertyValue $page
    $footer
}

function Get-ConsoleDashboardFrame($snapshot,$monitor,[int]$width=140,[int]$height=42,
    [string]$selection='all',[int]$page=0,$recent=@(),[DateTimeOffset]$now=[DateTimeOffset]::UtcNow,
    [ValidateSet('connectivity','equipment')][string]$ViewerKey='connectivity') {
    $window=$script:ConsoleWindows[$ViewerKey]
    $sections=$window.sections
    $width=[Math]::Max(1,$width-1)
    $height=[Math]::Max(1,$height-1)
    if ($width -lt 39 -or $height -lt 13) {
        New-ConsoleFrameLine (Fit-ConsoleText 'Resize to 40x14 or larger.' $width) 'DarkYellow'
        return
    }
    $title=$window.title+' | Bangkok '+$now.ToOffset([TimeSpan]::FromHours(7)).ToString('HH:mm:ss')
    New-ConsoleFrameLine (Fit-ConsoleText $title $width) 'Cyan'
    $state=if(Test-ConsoleMonitorFresh $monitor $now){$monitor.service.state.ToUpperInvariant()}else{'UNKNOWN'}
    $service='Collector: '+$state+' | Network ACK: '+(Format-ConsoleTime $monitor.network.lastSentAt)
    if($monitor.network.uploadError -or $monitor.service.notice){$service='WATCH | '+$service}
    New-ConsoleFrameLine (Fit-ConsoleText $service $width) (Get-ConsoleLineColor $service)
    $bodyHeight=$height-4
    if($ViewerKey -eq 'equipment'){
        $attendance='Attendance ACK: '+(Format-ConsoleTime $monitor.attendance.lastSentAt)+' | Pending: '+$monitor.attendance.pending
        if($monitor.attendance.uploadError){$attendance='WATCH | '+$attendance}
        New-ConsoleFrameLine (Fit-ConsoleText $attendance $width) (Get-ConsoleLineColor $attendance)
        $bodyHeight--
    }
    if ($ViewerKey -eq 'equipment' -and $monitor.localStore) {
        $local='Local DB | TCF: '+$monitor.localStore.scanner.total+' | Employees: '+$(if($null -eq $monitor.localStore.employees.total){'Waiting'}else{$monitor.localStore.employees.total})
        if($monitor.localStore.scanner.error -or $monitor.localStore.employees.error){$local+=' | WATCH'}
        New-ConsoleFrameLine (Fit-ConsoleText $local $width) (Get-ConsoleLineColor $local)
        $bodyHeight--
    }
    if ($selection -in $sections) {
        Get-ConsolePanel $snapshot $monitor $selection $width $bodyHeight $page $now
    } else {
        $perSection=[int][Math]::Floor($bodyHeight/$sections.Count)
        $remainder=$bodyHeight % $sections.Count
        for ($i=0;$i -lt $sections.Count;$i++){
            $panelHeight=$perSection+[int]($i -lt $remainder)
            if ($panelHeight -lt 3) {
                New-ConsoleFrameLine (Fit-ConsoleText $script:ConsoleMonitorNames[$sections[$i]] $width) 'Cyan'
                if ($panelHeight -gt 1){New-ConsoleFrameLine (' '*$width)}
            } else {Get-ConsolePanel $snapshot $monitor $sections[$i] $width $panelHeight 0 $now $true}
        }
    }
    $lastEvent=if(@($recent).Count){$recent[-1]}else{'Waiting for events'}
    New-ConsoleFrameLine (Fit-ConsoleText $lastEvent $width) (Get-ConsoleLineColor $lastEvent)
    $help=if($ViewerKey -eq 'connectivity'){'0 All  1 Internet  2 Network'}else{'0 All  1 Devices  2 Servers  3 Scans'}
    New-ConsoleFrameLine (Fit-ConsoleText ($help+'  |  PgUp/PgDn  Q Close') $width) 'Cyan'
}

function Read-ConsoleRecentEvents($profile,$state,$allowed,$sections) {
    $file=Join-Path $profile ('logs\events-'+[DateTime]::UtcNow.ToString('yyyy-MM-dd')+'.jsonl')
    try {
        if(Test-Path -LiteralPath $file) {
            $stream=[IO.File]::Open($file,'Open','Read','ReadWrite')
            try {
                if($file -ne $state.file -or $stream.Length -lt $state.position){$state.position=[Math]::Max(0L,$stream.Length-16384L);$state.partial='';$state.file=$file}
                $null=$stream.Seek($state.position,'Begin');$reader=[IO.StreamReader]::new($stream)
                $content=$reader.ReadToEnd();$state.position=$stream.Position;$reader.Dispose()
                if($content){
                    $lines=($state.partial+$content).Split("`n");$state.partial=$lines[-1]
                    for($index=0;$index -lt $lines.Count-1;$index++){
                        try{$record=$lines[$index] | ConvertFrom-Json;if($record.at){$state.events=@($state.events)+@($record) | Select-Object -Last 24}}catch{}
                    }
                }
            }finally{$stream.Dispose()}
        }
    }catch{}
    foreach($event in $state.events){
        if($event.category -ne 'SYSTEM' -and (Get-ConsoleDeviceGroup $event.category) -notin $sections){continue}
        if($event.type -eq 'ATTENDANCE_RECEIVED' -and !$allowed){continue}
        try{$at=[DateTimeOffset]::Parse($event.at).ToOffset([TimeSpan]::FromHours(7)).ToString('HH:mm:ss')}catch{continue}
        $at+' ['+$event.state.ToUpperInvariant()+'] '+$event.category+' '+$event.label+$(if($event.deviceId){' ['+$event.deviceId+']'})+' | '+$event.detail
    }
}

function Show-ConsoleEvents($profile,[string]$ViewerKey,[string]$version) {
    $Host.UI.RawUI.WindowTitle='TCF Data Service | '+$script:ConsoleWindows[$ViewerKey].title
    $interactive=![Console]::IsOutputRedirected
    $selection='all';$page=0;$previous=@();$size='';$log=@{file='';position=0L;partial='';events=@()}
    try {
        if($interactive){[Console]::CursorVisible=$false}
        while($true){
            # One shared read per snapshot per frame, independent of device I/O.
            $snapshot=Read-ConsoleSnapshot $profile
            $monitor=Read-ConsoleSnapshot $profile 'console-monitors.json'
            if($version -and $monitor.service.state -eq 'running' -and $monitor.service.version -ne $version -and (Test-ConsoleMonitorFresh $monitor)){
                $installed=Join-Path $env:LOCALAPPDATA 'Programs\TCF Connect Data Service Console'
                $runtime=Join-Path $installed 'runtime\node.exe'
                $hostScript=Join-Path $installed 'src\console-update-host.mjs'
                if((Test-Path -LiteralPath $hostScript) -and $profile -ieq (Join-Path $env:APPDATA 'TCF Attendance Collector')){
                    $active=& $runtime --no-warnings $hostScript --viewer-root
                    if($LASTEXITCODE -eq 0 -and $active -and (Join-Path $active 'scripts\console-monitor-view.ps1') -ine $script:ConsoleViewerEntry){
                        return $active
                    }
                }
            }
            $allowed=(Test-ConsoleMonitorFresh $monitor) -and $monitor.attendance.permission -eq 'allowed'
            $sections=$script:ConsoleWindows[$ViewerKey].sections
            $recent=@(Read-ConsoleRecentEvents $profile $log $allowed $sections)
            $width=if($interactive){[Console]::WindowWidth}else{120};$height=if($interactive){[Console]::WindowHeight}else{42}
            $frame=@(Get-ConsoleDashboardFrame $snapshot $monitor $width $height $selection $page $recent -ViewerKey $ViewerKey)
            if($selection -ne 'all'){$pageRow=$frame | Where-Object {$null -ne $_.page} | Select-Object -First 1;if($pageRow){$page=$pageRow.page}}
            if(!$interactive){$frame | ForEach-Object {$_.text.TrimEnd()};return}
            try {
                $currentSize="$width,$height"
                if($currentSize -ne $size){[Console]::Clear();$previous=@();$size=$currentSize}
                for($row=0;$row -lt $frame.Count;$row++){
                    $signature=$frame[$row] | ConvertTo-Json -Compress -Depth 4
                    if($row -ge $previous.Count -or $signature -cne $previous[$row]){
                        [Console]::SetCursorPosition([Console]::WindowLeft,[Console]::WindowTop+$row)
                        foreach($segment in $frame[$row].segments){[Console]::ForegroundColor=$segment.color;[Console]::Write($segment.text)}
                    }
                }
                $previous=@($frame | ForEach-Object {$_ | ConvertTo-Json -Compress -Depth 4})
            }catch{ $previous=@();$size='' } # A resize during drawing retries next frame.
            if(![Console]::IsInputRedirected){
                while([Console]::KeyAvailable){
                    $key=[Console]::ReadKey($true)
                    if($key.Key -eq 'Q'){return}
                    if($key.KeyChar -eq '0'){$selection='all';$page=0}
                    elseif([string]$key.KeyChar -match '^[1-3]$'){
                        $index=[int]::Parse([string]$key.KeyChar)-1
                        if($index -lt $sections.Count){$selection=$sections[$index];$page=0}
                    }
                    elseif($selection -ne 'all' -and $key.Key -eq 'PageDown'){$page++}
                    elseif($selection -ne 'all' -and $key.Key -eq 'PageUp'){$page=[Math]::Max(0,$page-1)}
                }
            }
            Start-Sleep -Milliseconds 1000
        }
    }finally{if($interactive){[Console]::ResetColor();[Console]::CursorVisible=$true}}
}

