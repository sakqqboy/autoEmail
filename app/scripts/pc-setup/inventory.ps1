$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
$warnings = [System.Collections.Generic.List[string]]::new()
function Read-Cim($class) {
  try { @(Get-CimInstance -ClassName $class -OperationTimeoutSec 5 -ErrorAction Stop) }
  catch { $warnings.Add("Windows could not read $class. Review the missing fields manually."); @() }
}
$system = @(Read-Cim 'Win32_ComputerSystem') | Select-Object -First 1
$bios = @(Read-Cim 'Win32_BIOS') | Select-Object -First 1
$product = @(Read-Cim 'Win32_ComputerSystemProduct') | Select-Object -First 1
$cpu = @(Read-Cim 'Win32_Processor')
$memory = @(Read-Cim 'Win32_PhysicalMemory')
$disks = @(Read-Cim 'Win32_DiskDrive') | Where-Object { $_.InterfaceType -ne 'USB' -and $_.MediaType -notmatch 'Removable' }
$os = @(Read-Cim 'Win32_OperatingSystem') | Select-Object -First 1
$net = @(Read-Cim 'Win32_NetworkAdapterConfiguration') | Where-Object { $_.IPEnabled -and $_.MACAddress -and $_.Description -notmatch 'VPN|Virtual|Hyper-V|TAP|TUN|Bluetooth|Loopback' } | Sort-Object @{Expression={if ($_.DefaultIPGateway) {0} else {1}}},InterfaceIndex | Select-Object -First 1
$ip = @($net.IPAddress) | Where-Object { $_ -match '^\d+\.\d+\.\d+\.\d+$' -and $_ -notmatch '^169\.254\.' } | Select-Object -First 1
$ram = if ($memory.Count) { '{0:0.##} GB' -f (($memory | Measure-Object Capacity -Sum).Sum / 1GB) } elseif ($system.TotalPhysicalMemory) { '{0:0.##} GB' -f ($system.TotalPhysicalMemory / 1GB) } else { '' }
@{
  machine=$env:COMPUTERNAME; scannedAt=[DateTime]::UtcNow.ToString('o'); serialNo=[string]$bios.SerialNumber
  attributes=@{
    brand=[string]$system.Manufacturer; model=[string]$system.Model; hardwareUuid=[string]$product.UUID
    cpu=(($cpu | ForEach-Object { $_.Name.Trim() }) -join ' / '); ram=$ram
    storage=(($disks | ForEach-Object { '{0} ({1:0.##} GB)' -f $_.Model,($_.Size / 1GB) }) -join ' / ')
    os=(@($os.Caption,$os.OSArchitecture,$os.Version) | Where-Object { $_ }) -join ' / '
    hostname=$env:COMPUTERNAME; ipAddress=[string]$ip; macAddress=[string]$net.MACAddress
  }; warnings=@($warnings)
} | ConvertTo-Json -Depth 5 -Compress
