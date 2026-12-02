# Invoked with UAC only after the Collector's explicit installation approval.
# Configures only the Windows built-in L2TP/IPsec NAT prerequisite.
$ErrorActionPreference='Stop'
try {
    $path='HKLM:\SYSTEM\CurrentControlSet\Services\PolicyAgent'
    $key=Get-Item $path
    if($key.GetValue('AssumeUDPEncapsulationContextOnSendRule') -ne 2){
        New-ItemProperty -Path $path -Name 'AssumeUDPEncapsulationContextOnSendRule' -PropertyType DWord -Value 2 -Force | Out-Null
    }
    exit 0
}catch{exit 1}
