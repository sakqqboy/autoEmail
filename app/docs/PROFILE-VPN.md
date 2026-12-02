# TCF VPN on Windows

TCF Connect Local 0.6.62 uses the Windows VPN profile only when a signed-in TCF Connect operation needs the office network. Installation, Windows sign-in, opening Home and switching Wi-Fi do not request VPN. Upgrading removes the 0.6.61 Startup shortcut for this installation.

## When a program needs office access

- Files on TCFSERVER, TCF-NAS or an address in 192.168.1.0/24 can require VPN, including mapped SMB drives. Local files and public mail services can be used directly.
- In Development, the API running on this PC can require its own office route for a TCF terminal sync, an explicit device check, LAN discovery or opening a device management session. IAPF uses its separate site route. Reading cached attendance, viewing monitor status, and requests handled on the public central API do not start a workstation VPN.
- On a verified office LAN the operation continues directly. Off-site it uses the existing Windows TCF VPN profile and saved credentials. Concurrent requests from one app session share the same connection attempt. Offline or indeterminate networks cannot start a connection.
- If the Windows profile is missing, the operation asks for the VPN username. Approve the Windows administrator prompt for any missing machine prerequisites. Setup finishes and the waiting operation continues. A manual disconnect pauses subsequent automatic dials on the same network.

## First-use setup

TCF Connect exports the PolicyAgent registry key to `%USERPROFILE%\\regbakup.reg`, preserves the original backup on retries, appends the missing hosts entries below, and sets `AssumeUDPEncapsulationContextOnSendRule` to DWORD 2. Restart Windows after a change to this setting. The new per-user L2TP/IPsec profile points to `tcfbkk.synology.me`, uses MSCHAPv2 and required encryption, remembers the Windows sign-in, and split-routes the office subnet with metric 1.

```text
192.168.1.10    TCFSERVER
192.168.1.128   TCF-NAS
192.168.1.129   TCF-NAS
```

**Profile → Settings → TCF VPN** remains available to show status. Setup and connection controls require verified external internet. Manual Connect uses Windows Hello or the Windows account-password fallback. The native helper rechecks the network after verification.

From Local 0.6.63, a modal in TCF Connect shows the current installation step and elapsed time. This applies both in Profile Settings and when another operation needs to create a profile. The helper reports Windows prerequisites, profile creation, office routing and credential storage as they happen. Connection progress also shows Windows verification when required and the subsequent server dial. The modal blocks repeat clicks until the operation succeeds or fails.

## API host configuration

API 0.2.27 provides the separate sign-in password and IPsec key only on its authenticated provisioning route. Neither value is bundled in the installer or sent to the renderer. For a Local device request, the API validates the requested route and binds the operation to it. A user-initiated LAN discovery sets the Local worker's mode to the verified route because it runs asynchronously.

To provision an API host, run the following in `tcf-asset/api` as the account that owns its configuration key. The script writes both values atomically as ciphertext beside `CONFIG_SECRET_KEY_FILE`. Existing VPN profiles retain their IPsec key on reinstall, so IT must also update them if it rotates that key.

```powershell
$vpnKey = Read-Host 'IPsec pre-shared key' -AsSecureString
$vpnPassword = Read-Host 'VPN sign-in password' -AsSecureString
try {
    @{
        psk = [Net.NetworkCredential]::new('', $vpnKey).Password
        credential = [Net.NetworkCredential]::new('', $vpnPassword).Password
    } | ConvertTo-Json -Compress | node --env-file-if-exists=.env.local scripts/configure-profile-vpn.ts
} finally { $vpnKey.Dispose(); $vpnPassword.Dispose() }
```
