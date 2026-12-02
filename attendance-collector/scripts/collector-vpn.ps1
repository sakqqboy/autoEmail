# Collector-only, interactive consent path authorized 18 November 2026.
# The older desktop/API suspension entry points are not changed or invoked.
[CmdletBinding()]
param([ValidateSet('inspect','connect')][string]$Action='inspect',[string]$SupportRoot)
$ErrorActionPreference='Stop'
$ProgressPreference='SilentlyContinue'
$WarningPreference='SilentlyContinue'

function Read-CollectorNetwork($TrustedNetworks) {
    $adapters=@(Get-NetAdapter -Physical | Where-Object Status -eq 'Up')
    $profiles=@(Get-NetConnectionProfile)
    $defaults=@(Get-NetRoute -AddressFamily IPv4 | Where-Object {$_.DestinationPrefix -eq '0.0.0.0/0' -and $_.NextHop -ne '0.0.0.0'})
    $neighbors=@(Get-NetNeighbor -AddressFamily IPv4 | Where-Object {$_.State -in @('Reachable','Stale','Delay','Probe','Permanent')})
    $parts=@();$office=$false;$online=$false
    foreach($adapter in $adapters) {
        $index=[int]$adapter.ifIndex
        $addresses=@(Get-NetIPAddress -InterfaceIndex $index -AddressFamily IPv4 | Where-Object AddressState -eq 'Preferred')
        foreach($route in @($defaults | Where-Object InterfaceIndex -eq $index)) {
            $neighbor=$neighbors | Where-Object {$_.InterfaceIndex -eq $index -and $_.IPAddress -eq $route.NextHop} | Select-Object -First 1
            $mac=([string]$neighbor.LinkLayerAddress -replace '[:-]','').ToUpperInvariant()
            $profile=$profiles | Where-Object InterfaceIndex -eq $index | Select-Object -First 1
            if($profile.IPv4Connectivity -eq 'Internet'){$online=$true}
            foreach($address in $addresses) {
                $parts+=('{0}|{1}|{2}|{3}|{4}' -f $index,$address.IPAddress,$route.NextHop,$mac,$profile.InstanceID)
                foreach($known in @($TrustedNetworks)) {
                    $prefix=([string]$address.IPAddress -replace '\.\d+$','.0/24')
                    if($address.PrefixLength -eq 24 -and $prefix -eq $known.subnet -and $route.NextHop -eq $known.gatewayIp -and $mac -match '^[0-9A-F]{12}$' -and $mac -eq ([string]$known.gatewayMac -replace '[:-]','').ToUpperInvariant()){$office=$true}
                }
            }
        }
    }
    $hash=[Security.Cryptography.SHA256]::Create()
    try{$key=[Convert]::ToBase64String($hash.ComputeHash([Text.Encoding]::UTF8.GetBytes((($parts | Sort-Object -Unique) -join "`n"))))}finally{$hash.Dispose()}
    return [pscustomobject]@{networkKey=$key;officeLan=$office;online=($online -and $parts.Count -gt 0)}
}

function Find-CollectorProfile {
    $entries=@()
    foreach($all in @($false,$true)) {
        try {
            $argsForProfile=@{Name='TCF VPN';ErrorAction='Stop'};if($all){$argsForProfile.AllUserConnection=$true}
            $profile=Get-VpnConnection @argsForProfile
            if($profile){$entries += [pscustomobject]@{profile=$profile;allUsers=$all}}
        }catch{if($_.CategoryInfo.Category -ne 'ObjectNotFound'){throw}}
    }
    if($entries.Count -gt 1){throw 'TCF VPN exists in both Windows scopes. Ask IT to review the duplicate profiles.'}
    if(!$entries.Count){return $null}
    $entry=$entries[0]
    if($entry.profile.ServerAddress -ine 'tcfbkk.synology.me' -or [string]$entry.profile.TunnelType -ine 'L2tp'){throw 'The existing TCF VPN profile does not match the approved office server.'}
    return $entry
}

function Get-CollectorVpnInspection($InputData) {
    $network=Read-CollectorNetwork $InputData.trustedNetworks
    $entry=Find-CollectorProfile
    return [pscustomobject]@{ok=$true;profile='TCF VPN';available=($null -ne $entry);connected=($entry -and [string]$entry.profile.ConnectionStatus -eq 'Connected');needsUsername=(!$entry -or !$entry.profile.RememberCredential);networkKey=$network.networkKey;officeLan=$network.officeLan;online=$network.online}
}

function Assert-CollectorConsent($InputData) {
    $approval=$InputData.consent
    if($approval.accepted -ne $true -or [long]$InputData.ownerWindow -le 0 -or [string]$approval.id -notmatch '^[0-9a-f-]{36}$'){throw 'Explicit approval in the Collector window is required.'}
    $age=([DateTimeOffset]::UtcNow-[DateTimeOffset]::Parse($approval.issuedAt)).TotalSeconds
    if($age -lt -5 -or $age -gt 300){throw 'VPN approval has expired. Click Refresh now for a new request.'}
    $network=Read-CollectorNetwork $InputData.trustedNetworks
    if(!$network.online -or $network.officeLan -or $network.networkKey -cne $approval.networkKey){throw 'The network changed or is already the office LAN. No VPN connection was started. Click Refresh now.'}
}

function Import-CollectorVpnNative {
    $runtime=[Runtime.InteropServices.RuntimeEnvironment]::GetRuntimeDirectory()
    $compiler=New-Object System.CodeDom.Compiler.CompilerParameters
    $compiler.GenerateInMemory=$true
    foreach($file in @('System.dll','System.Core.dll',(Join-Path $runtime 'System.Runtime.dll'),(Join-Path $runtime 'System.Runtime.InteropServices.WindowsRuntime.dll'),(Join-Path $runtime 'System.Runtime.WindowsRuntime.dll'),"$env:SystemRoot\System32\WinMetadata\Windows.Foundation.winmd","$env:SystemRoot\System32\WinMetadata\Windows.Security.winmd")){[void]$compiler.ReferencedAssemblies.Add($file)}
    if(!('TcfConnect.OfficeVpnNative' -as [type])){Add-Type -Path @((Join-Path $SupportRoot 'office-vpn-auth.cs'),(Join-Path $SupportRoot 'office-vpn-native.cs')) -CompilerParameters $compiler}
}

function Initialize-CollectorVpnMachine {
    $key=Get-Item 'HKLM:\SYSTEM\CurrentControlSet\Services\PolicyAgent'
    if($key.GetValue('AssumeUDPEncapsulationContextOnSendRule') -eq 2){return}
    $machineScript=Join-Path $PSScriptRoot 'collector-vpn-machine.ps1'
    $process=Start-Process -FilePath "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe" -Verb RunAs -WindowStyle Hidden -PassThru -ArgumentList "-NoProfile -NonInteractive -ExecutionPolicy Bypass -File `"$machineScript`""
    if(!$process.WaitForExit(60000)){throw 'Windows setup is still waiting for administrator approval. Finish that prompt, then click Refresh now.'}
    if($process.ExitCode -ne 0){throw 'Windows VPN setup was cancelled or could not complete.'}
}

function Get-CollectorPhonebook($Entry) {
    $folder=if($Entry.allUsers){[Environment]::GetFolderPath('CommonApplicationData')}else{[Environment]::GetFolderPath('ApplicationData')}
    return Join-Path $folder 'Microsoft\Network\Connections\Pbk\rasphone.pbk'
}

function Disable-CollectorRedial($Entry) {
    $file=Get-CollectorPhonebook $Entry
    $reader=[IO.StreamReader]::new($file,[Text.Encoding]::UTF8,$true)
    try{$text=$reader.ReadToEnd();$encoding=$reader.CurrentEncoding}finally{$reader.Dispose()}
    $match=[regex]::Match($text,'(?ms)^\[TCF VPN\]\r?\n.*?(?=^\[|\z)')
    if(!$match.Success){throw 'The new TCF VPN phonebook entry is unavailable.'}
    $section=$match.Value
    foreach($name in @('RedialAttempts','RedialSeconds','RedialOnLinkFailure','AutoTiggerCapable','AlwaysOnCapable')){
        if($section -match "(?m)^$name="){$section=[regex]::Replace($section,"(?m)^$name=[^\r\n]*","$name=0")}
        else{$section=$section.TrimEnd()+"`r`n$name=0`r`n"}
    }
    [IO.File]::WriteAllText($file,$text.Substring(0,$match.Index)+$section+$text.Substring($match.Index+$match.Length),$encoding)
}

function Invoke-CollectorNative($Entry,$InputData) {
    Import-CollectorVpnNative
    $outside=[Func[bool]]{try{Assert-CollectorConsent $InputData;return $true}catch{return $false}}
    $book=Get-CollectorPhonebook $Entry
    if($InputData.username){return [TcfConnect.OfficeVpnNative]::ConnectConfigured($book,$InputData.username,$InputData.provisioning.credential,[IntPtr]::new([long]$InputData.ownerWindow),$outside)}
    return [TcfConnect.OfficeVpnNative]::Connect($book,[IntPtr]::new([long]$InputData.ownerWindow),$outside)
}

function Invoke-CollectorVpn($InputData) {
    Assert-CollectorConsent $InputData
    $entry=Find-CollectorProfile
    if($entry -and [string]$entry.profile.ConnectionStatus -eq 'Connected'){throw 'TCF VPN is already connected. Refresh to check its office route.'}
    if(!$entry -and $InputData.consent.install -ne $true){throw 'TCF VPN is missing. Approve installation in the new prompt first.'}
    if($InputData.username -and ([string]$InputData.username -notmatch '^[\p{L}\p{N}_.@\\-]{1,256}$')){throw 'Invalid VPN username.'}
    if(!$entry -or $InputData.username){
        if(!$InputData.username){throw 'Enter your TCF VPN username.'}
        foreach($value in @($InputData.provisioning.credential,$InputData.provisioning.psk)){
            if($value -isnot [string] -or !$value.Length -or $value.Length -gt 256 -or $value -match '[\r\n\x00]'){throw 'VPN setup credentials are unavailable. Contact IT.'}
        }
    }
    if(!$entry){
        Initialize-CollectorVpnMachine
        Assert-CollectorConsent $InputData
        Add-VpnConnection -Name 'TCF VPN' -ServerAddress 'tcfbkk.synology.me' -TunnelType L2tp -EncryptionLevel Required -AuthenticationMethod MSChapv2 -SplitTunneling -RememberCredential -L2tpPsk $InputData.provisioning.psk -Force | Out-Null
        $entry=Find-CollectorProfile
        Disable-CollectorRedial $entry
    }
    $profile=$entry.profile
    if(@($profile.Routes | Where-Object {$_.DestinationPrefix -in @('0.0.0.0/0','::/0')}).Count){throw 'TCF VPN has a default route. Ask IT to review it before connecting.'}
    $scope=@{};if($entry.allUsers){$scope.AllUserConnection=$true}
    $officeRoutes=@($profile.Routes | Where-Object DestinationPrefix -eq '192.168.1.0/24')
    if(!$profile.SplitTunneling -or $officeRoutes.Count -ne 1 -or $officeRoutes[0].RouteMetric -gt 1){
        Assert-CollectorConsent $InputData
        if($officeRoutes.Count){Remove-VpnConnectionRoute -ConnectionName 'TCF VPN' -DestinationPrefix '192.168.1.0/24' @scope -Confirm:$false}
        Add-VpnConnectionRoute -ConnectionName 'TCF VPN' -DestinationPrefix '192.168.1.0/24' -RouteMetric 1 @scope | Out-Null
        Set-VpnConnection -Name 'TCF VPN' -SplitTunneling $true @scope -Force | Out-Null
    }
    Assert-CollectorConsent $InputData
    $code=Invoke-CollectorNative $entry $InputData
    if($code -ne 0){
        $message=switch($code){
            -2 {'Enter your VPN username in the next approval window; no saved Windows VPN credential is available.'}
            -3 {'Windows verification was cancelled. VPN was not connected.'}
            -4 {'Windows could not verify your identity. VPN was not connected.'}
            -5 {'Windows verification is unavailable. Open the Collector window and retry.'}
            -6 {'Windows Hello could not verify your identity.'}
            -7 {'Windows Hello is busy. Finish the other verification before retrying.'}
            -8 {'The network changed while confirming your identity. VPN was not connected.'}
            -1 {'TCF VPN timed out. No retry was made.'}
            691 {'TCF VPN rejected the account. Check your VPN username.'}
            default {"TCF VPN could not connect (RAS $code). No retry was made."}
        }
        return [pscustomobject]@{ok=$false;profile='TCF VPN';message=$message}
    }
    if($InputData.username){[TcfConnect.OfficeVpnNative]::Remember((Get-CollectorPhonebook $entry),$InputData.username,$InputData.provisioning.credential)}
    return [pscustomobject]@{ok=$true;profile='TCF VPN';message='TCF VPN connected. Checking office collection.'}
}

if($MyInvocation.InvocationName -eq '.'){return}
$mutex=$null;$locked=$false
try{
    [Console]::InputEncoding=[Text.UTF8Encoding]::new($false)
    $inputData=[Console]::In.ReadLine() | ConvertFrom-Json
    if($Action -eq 'inspect'){$result=Get-CollectorVpnInspection $inputData}
    else{
        $mutex=New-Object Threading.Mutex($false,'Local\TCFConnect.OfficeVPN');$locked=$mutex.WaitOne(0)
        if(!$locked){throw 'Another TCF VPN request is running.'}
        $result=Invoke-CollectorVpn $inputData
    }
}catch{
    # Do not print command exceptions: provider credentials can occur in arguments.
    $message=if($_.Exception -is [Management.Automation.RuntimeException] -and $_.CategoryInfo.Category -eq 'OperationStopped'){$_.Exception.Message}else{'Windows could not complete TCF VPN setup or connection. Check Windows VPN settings; no retry was made.'}
    $result=[pscustomobject]@{ok=$false;profile='TCF VPN';message=$message}
}finally{
    $inputData=$null
    if($locked){$mutex.ReleaseMutex()};if($mutex){$mutex.Dispose()}
}
$result | ConvertTo-Json -Compress -Depth 4
if(!$result.ok){exit 1}
