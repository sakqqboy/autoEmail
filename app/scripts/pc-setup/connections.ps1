function Wait-WindowsAsync($operation,[Type]$resultType) {
    $method = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
        $_.Name -eq 'AsTask' -and $_.IsGenericMethod -and $_.GetGenericArguments().Count -eq 1 -and
        $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation' + [char]96 + '1'
    } | Select-Object -First 1
    $task = $method.MakeGenericMethod($resultType).Invoke($null,@($operation))
    if (!$task.Wait(30000)) { throw 'Windows device pairing operation timed out.' }
    return ,$task.Result
}
function Clear-BluetoothPairs {
    Add-Type -AssemblyName System.Runtime.WindowsRuntime
    $null=[Windows.Devices.Enumeration.DeviceInformation,Windows.Devices.Enumeration,ContentType=WindowsRuntime]
    $collection=[Windows.Devices.Enumeration.DeviceInformationCollection,Windows.Devices.Enumeration,ContentType=WindowsRuntime]
    $resultType=[Windows.Devices.Enumeration.DeviceUnpairingResult,Windows.Devices.Enumeration,ContentType=WindowsRuntime]
    $null=[Windows.Devices.Bluetooth.BluetoothDevice,Windows.Devices.Bluetooth,ContentType=WindowsRuntime]
    $null=[Windows.Devices.Bluetooth.BluetoothLEDevice,Windows.Devices.Bluetooth,ContentType=WindowsRuntime]
    foreach ($selector in @([Windows.Devices.Bluetooth.BluetoothDevice]::GetDeviceSelectorFromPairingState($true),[Windows.Devices.Bluetooth.BluetoothLEDevice]::GetDeviceSelectorFromPairingState($true))) {
        $devices=Wait-WindowsAsync ([Windows.Devices.Enumeration.DeviceInformation]::FindAllAsync($selector)) $collection
        foreach ($device in $devices) {
            $result=Wait-WindowsAsync ($device.Pairing.UnpairAsync()) $resultType
            if ($result.Status -notin 'Unpaired','AlreadyUnpaired') { throw "Could not unpair $($device.Name): $($result.Status)" }
        }
    }
}
function Clear-WebCredentials {
    $null=[Windows.Security.Credentials.PasswordVault,Windows.Security.Credentials,ContentType=WindowsRuntime]
    $vault=[Windows.Security.Credentials.PasswordVault]::new()
    try {
        foreach ($entry in @($vault.RetrieveAll())) { $vault.Remove($entry) }
        if (@($vault.RetrieveAll()).Count) { throw 'Web credentials remain in Credential Manager.' }
    } catch {
        $reason=$_.Exception
        while ($reason.InnerException) { $reason=$reason.InnerException }
        if ($reason.HResult -ne -2147023728) { throw }
    }
}
function Clear-OldConnections {
    Clear-BluetoothPairs
    foreach ($mapping in @(Get-SmbMapping)) {
        Remove-SmbMapping -RemotePath $mapping.RemotePath -UpdateProfile -Force
    }
    foreach ($all in @($false,$true)) {
        foreach ($vpn in @(Get-VpnConnection -AllUserConnection:$all)) {
            if ($vpn.ConnectionStatus -ne 'Disconnected') {
                & "$env:SystemRoot\System32\rasdial.exe" $vpn.Name /disconnect | Out-Null
                if ($LASTEXITCODE) { throw "Disconnect failed: $($vpn.Name)" }
            }
            Remove-VpnConnection -Name $vpn.Name -AllUserConnection:$all -Force
        }
    }
    [TcfConnect.PcSetup.WindowsNative]::ClearWifiProfiles()
    [TcfConnect.PcSetup.WindowsNative]::ClearCredentials()
    Clear-WebCredentials
    $internet='HKCU:\Software\Microsoft\Windows\CurrentVersion\Internet Settings'
    Set-ItemProperty -LiteralPath $internet -Name ProxyEnable -Value 0
    foreach ($name in 'ProxyServer','ProxyOverride','AutoConfigURL') {
        if ((Get-Item -LiteralPath $internet).GetValueNames() -contains $name) { Remove-ItemProperty -LiteralPath $internet -Name $name }
    }
    & "$env:SystemRoot\System32\netsh.exe" winhttp reset proxy | Out-Null
    if ($LASTEXITCODE) { throw 'WinHTTP proxy reset failed.' }
    foreach ($key in 'Profiles','Signatures\Managed','Signatures\Unmanaged') {
        $base='HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\NetworkList\'+$key
        if (Test-Path $base) { foreach($entry in @(Get-ChildItem -LiteralPath $base)){ Remove-Item -LiteralPath $entry.PSPath -Recurse -Force } }
    }
}
