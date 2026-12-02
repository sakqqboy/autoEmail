# Run in the employee's interactive logon. Elevate only the machine work.
$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
function Step([string]$message) { [Console]::WriteLine("STEP $message") }
function Set-CompanyWifi($password) {
    $safe = [Security.SecurityElement]::Escape($password)
    $xml = "<WLANProfile xmlns='http://www.microsoft.com/networking/WLAN/profile/v1'><name>TCF5G</name><SSIDConfig><SSID><name>TCF5G</name></SSID></SSIDConfig><connectionType>ESS</connectionType><connectionMode>auto</connectionMode><MSM><security><authEncryption><authentication>WPA2PSK</authentication><encryption>AES</encryption><useOneX>false</useOneX></authEncryption><sharedKey><keyType>passPhrase</keyType><protected>false</protected><keyMaterial>$safe</keyMaterial></sharedKey></security></MSM></WLANProfile>"
    [TcfConnect.PcSetup.WindowsNative]::SetWifiProfile($xml)
    & "$env:SystemRoot\System32\netsh.exe" wlan connect name=TCF5G ssid=TCF5G | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'Could not connect to TCF5G.' }
    for ($i=0;$i -lt 20;$i++) {
        if ((& "$env:SystemRoot\System32\netsh.exe" wlan show interfaces) -match '^\s*SSID\s*:\s*TCF5G\s*$') { return }
        Start-Sleep -Seconds 1
    }
    throw 'TCF5G did not connect. Check the office Wi-Fi signal.'
}
function Set-EmployeeDrives($job) {
    foreach ($hostName in 'tcfserver','tcf-nas') {
        $isNas = $hostName -eq 'tcf-nas'
        $user = if ($isNas) { $job.nasUser } else { $job.serverUser }
        $password = if ($isNas) { $job.nasPassword } else { $job.serverPassword }
        $ipc = "\\$hostName\IPC$"
        [TcfConnect.PcSetup.WindowsNative]::Map($null,$ipc,$user,$password)
        [TcfConnect.PcSetup.WindowsNative]::SaveNetworkLogin($hostName,$user,$password)
        foreach ($item in @($job.shares | Where-Object host -eq $hostName)) {
            $letter = $item.letter + ':'
            $unc = "\\$hostName\" + $item.folder
            $existing = Get-SmbMapping -LocalPath $letter -ErrorAction SilentlyContinue
            if ($existing -and $existing.RemotePath -ine $unc) { throw "$letter is assigned to a different share." }
            if (!$existing) {
                if (Get-PSDrive -Name $item.letter -ErrorAction SilentlyContinue) { throw "$letter is already in use." }
                [TcfConnect.PcSetup.WindowsNative]::Map($letter,$unc,$user,$password)
            }
            if (!(Test-Path -LiteralPath "$letter\")) { throw "Cannot access $letter ($unc). Check this NAS account's permissions." }
        }
    }
    if ($job.department -in 'Manager','Accounting') {
        $target = '\\tcfserver\ExpressA\ExpressA.exe'
        if (!(Test-Path -LiteralPath $target -PathType Leaf)) { throw 'ExpressA.exe is unavailable.' }
        $link = (New-Object -ComObject WScript.Shell).CreateShortcut((Join-Path ([Environment]::GetFolderPath('Desktop')) 'ExpressA.lnk'))
        $link.TargetPath = $target
        $link.WorkingDirectory = '\\tcfserver\ExpressA'
        $link.Save()
    }
    Step ("Network drives ready with NAS account " + $job.nasUser)
}
function Set-EmployeeVpn($job) {
    $options = @{ Name='TCF VPN';ServerAddress='tcfbkk.synology.me';TunnelType='L2tp';L2tpPsk=$job.vpn.psk;AuthenticationMethod=@('Chap','MSChapv2');SplitTunneling=$true;RememberCredential=$true;EncryptionLevel='Required';Force=$true }
    if (Get-VpnConnection -Name 'TCF VPN' -AllUserConnection -ErrorAction SilentlyContinue) { throw 'An all-users TCF VPN already exists. Clean the old profile before setup.' }
    $existing = Get-VpnConnection -Name 'TCF VPN' -ErrorAction SilentlyContinue
    if ($existing -and $existing.ConnectionStatus -eq 'Connected') { throw 'Disconnect TCF VPN before updating it.' }
    if ($existing) { Set-VpnConnection @options } else { Add-VpnConnection @options }
    Step 'Review CHAP and MS-CHAP v2 in VPN Properties, then close the dialog'
    $properties=Start-Process "$env:SystemRoot\System32\rasphone.exe" -ArgumentList '-e "TCF VPN"' -PassThru -WindowStyle Normal
    Add-Type -AssemblyName UIAutomationClient
    for ($i=0;$i -lt 40 -and !$properties.HasExited;$i++) {
        $properties.Refresh()
        if ($properties.MainWindowHandle -ne [IntPtr]::Zero) {
            $window=[System.Windows.Automation.AutomationElement]::FromHandle($properties.MainWindowHandle)
            $items=$window.FindAll([System.Windows.Automation.TreeScope]::Descendants,[System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::ControlTypeProperty,[System.Windows.Automation.ControlType]::TabItem))
            $security=$items | Where-Object {$_.Current.Name -match 'Security|ความปลอดภัย'} | Select-Object -First 1
            if ($security) { $security.GetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern).Select(); break }
        }
        Start-Sleep -Milliseconds 200
    }
    $properties.WaitForExit()
    $entry = Get-VpnConnection -Name 'TCF VPN'
    if ($entry.AuthenticationMethod -notcontains 'Chap' -or $entry.AuthenticationMethod -notcontains 'MSChapv2' -or !$entry.RememberCredential) { throw 'TCF VPN authentication settings were not saved.' }
    if ('192.168.1.0/24' -notin @($entry.Routes.DestinationPrefix)) { Add-VpnConnectionRoute -ConnectionName 'TCF VPN' -DestinationPrefix '192.168.1.0/24' -RouteMetric 1 }
    Add-Type -Path (Join-Path (Split-Path $PSScriptRoot) 'office-vpn-native.cs')
    [TcfConnect.OfficeVpnNative]::Remember((Join-Path $env:APPDATA 'Microsoft\Network\Connections\Pbk\rasphone.pbk'),$job.username,$job.vpn.credential)
}
try {
    $job = [Console]::In.ReadToEnd() | ConvertFrom-Json
    if ($job.action -notin 'setup','clean') { throw 'Unknown action.' }
    $mutex = New-Object Threading.Mutex($false,'Global\TCF-PC-Setup-Workstation')
    try { $owned = $mutex.WaitOne(0) } catch [Threading.AbandonedMutexException] { $owned = $true }
    if (!$owned) { throw 'Another PC Setup job is running on this computer.' }
    Add-Type -Path (Join-Path $PSScriptRoot 'WindowsNative.cs')
    if ($job.action -eq 'setup') {
        Step 'Connecting to TCF5G'
        Set-CompanyWifi $job.wifi
        . (Join-Path (Split-Path $PSScriptRoot) 'install-office-vpn.ps1')
        Backup-OfficePolicy
    }
    $selection = @(@($job.apps) | Where-Object { $_ }) -join '-'
    if (!$selection) { $selection = 'none' }
    if ($selection -notmatch '^(none|(chrome|foxit|emclient)(-(chrome|foxit|emclient)){0,2})$') { throw 'Unknown installer.' }
    $sid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
    $machine = Join-Path $PSScriptRoot 'machine.ps1'
    Step 'Waiting for Windows administrator approval and machine tasks'
    $arguments = '-NoProfile -STA -ExecutionPolicy Bypass -File "{0}" -Action {1} -OwnerSid {2} -Selection {3}' -f $machine,$job.action,$sid,$selection
    $process = Start-Process "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe" -Verb RunAs -ArgumentList $arguments -PassThru -Wait -WindowStyle Normal
    if ($process.ExitCode -ne 0) { throw 'Machine tasks did not finish. See the Windows dialog for the failed step.' }
    if ($job.action -eq 'clean') {
        foreach ($mapping in @(Get-SmbMapping)) { Remove-SmbMapping -RemotePath $mapping.RemotePath -UpdateProfile -Force }
        [TcfConnect.PcSetup.WindowsNative]::ClearCredentials()
        . (Join-Path $PSScriptRoot 'connections.ps1')
        Clear-WebCredentials
    }
    if ($job.action -eq 'setup') {
        Step 'Setting employee languages and drive mappings'
        $languages = New-WinUserLanguageList 'en-US'
        $languages.Add('th-TH')
        Set-WinUserLanguageList $languages -Force
        if (@((Get-WinUserLanguageList).LanguageTag | Where-Object {$_ -notin 'th-TH','en-US'}).Count) { throw 'Windows language list was not updated.' }
        Set-EmployeeDrives $job
        Step 'Saving TCF VPN in the employee Windows profile'
        Set-EmployeeVpn $job
    }
    exit 0
} catch {
    $message = $_.Exception.Message
    foreach ($secret in @($job.wifi,$job.serverPassword,$job.nasPassword,$job.vpn.credential,$job.vpn.psk)) { if ($secret) { $message = $message.Replace($secret,'[redacted]') } }
    [Console]::WriteLine("FAIL $message")
    exit 1
} finally {
    if ($owned) { $mutex.ReleaseMutex() }
    if ($mutex) { $mutex.Dispose() }
}
