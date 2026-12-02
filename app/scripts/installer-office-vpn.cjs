// VPN provisioning is deferred to the signed-in operation that needs it.
function installOfficeVpn() {
  return [
    'powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%TARGET%\\resources\\watch-office-vpn.ps1" -Mode Unregister',
    'if errorlevel 1 goto :vpnfailed'
  ].join('\n')
}
const uninstallOfficeVpn = 'if exist "%TARGET%\\resources\\watch-office-vpn.ps1" powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%TARGET%\\resources\\watch-office-vpn.ps1" -Mode Unregister'
const vpnFailed = ':vpnfailed\necho TCF VPN setup is incomplete. Review the error above and run Install.bat again.\nif /I not "%~1"=="/silent" pause\nexit /b 1'
module.exports = { installOfficeVpn, uninstallOfficeVpn, vpnFailed }
