$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'connect-office-vpn.ps1')
Add-Type -Path @((Join-Path $PSScriptRoot 'office-vpn-auth.cs'), (Join-Path $PSScriptRoot 'office-vpn-native.cs'), (Join-Path $PSScriptRoot 'test-office-vpn-native.cs')) -CompilerParameters (Get-OfficeVpnCompilerParameters)
[TcfConnect.OfficeVpnNativeTests]::Run()
