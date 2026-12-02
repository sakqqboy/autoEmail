$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot '../scripts/collector-vpn.ps1')
function Assert($Condition,$Label){if(!$Condition){throw "FAILED: $Label"}}
function Rejected([scriptblock]$Work,$Pattern){try{& $Work;throw 'Expected rejection'}catch{if($_.Exception.Message -notmatch $Pattern){throw}}}
$script:network=[pscustomobject]@{online=$true;officeLan=$false;networkKey='fixture-network'}
function Read-CollectorNetwork($Known){return $script:network}
$script:entry=$null;$script:dials=0;$script:installs=0;$script:code=0
function New-Entry {return [pscustomobject]@{allUsers=$false;profile=[pscustomobject]@{ConnectionStatus='Disconnected';RememberCredential=$true;SplitTunneling=$true;Routes=@([pscustomobject]@{DestinationPrefix='192.168.1.0/24';RouteMetric=1})}}}
function Find-CollectorProfile{return $script:entry}
function Initialize-CollectorVpnMachine{$script:installs++}
function Add-VpnConnection{$script:entry=New-Entry}
function Disable-CollectorRedial($Entry){}
function Invoke-CollectorNative($Entry,$Data){$script:dials++;return $script:code}
# Test installation without actually persisting credentials: a failed mocked
# dial follows the same creation path and stops before native Remember.
function Request($Install=$false){return [pscustomobject]@{ownerWindow=1;trustedNetworks=@();consent=[pscustomobject]@{id='123e4567-e89b-42d3-a456-426614174000';accepted=$true;issuedAt=[DateTimeOffset]::UtcNow.ToString('o');networkKey='fixture-network';install=$Install}}}
$r=Request;$r.consent.accepted=$false
Rejected {Invoke-CollectorVpn $r} 'approval';Assert ($script:dials -eq 0) 'refusal must not dial'
$r=Request;$r.consent.issuedAt=[DateTimeOffset]::UtcNow.AddMinutes(-6).ToString('o')
Rejected {Invoke-CollectorVpn $r} 'expired'
$r=Request;$script:network.officeLan=$true
Rejected {Invoke-CollectorVpn $r} 'network changed';$script:network.officeLan=$false
$script:network.networkKey='changed';Rejected {Invoke-CollectorVpn (Request)} 'network changed';$script:network.networkKey='fixture-network'
Rejected {Invoke-CollectorVpn (Request)} 'Approve installation'
$script:entry=New-Entry;$result=Invoke-CollectorVpn (Request)
Assert ($result.ok -and $script:dials -eq 1) 'one approved existing-profile dial'
$script:entry.profile.Routes=@([pscustomobject]@{DestinationPrefix='0.0.0.0/0';RouteMetric=1})
Rejected {Invoke-CollectorVpn (Request)} 'default route';Assert ($script:dials -eq 1) 'default route refused'
$script:entry=$null;$r=Request $true
Rejected {Invoke-CollectorVpn $r} 'username'
$r | Add-Member NoteProperty username 'fixture-user';$r | Add-Member NoteProperty provisioning ([pscustomobject]@{credential='fixture-secret';psk='fixture-psk'})
$script:code=-1;$result=Invoke-CollectorVpn $r
Assert (!$result.ok -and $result.message -match 'No retry' -and $script:installs -eq 1 -and $script:dials -eq 2) 'approved install then one bounded dial'
'Passed: 9 mocked native-helper consent, network, installation and no-retry checks. No VPN or machine settings were changed.'
