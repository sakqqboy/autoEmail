# Local automatic connections · Windows 0.6.68 / API 0.2.32

The application restores the signed-in employee and reconnects authorized services. A legacy session can enroll in **Account menu → Automatic sign-in**. A new login can remember the account. Windows encrypts the remembered password for that Windows profile and API address. Sign out removes it. Token expiry still requires successful authentication with the provider. The application never ships shared passwords in its source or installer.

| Catalog programs or feature | Automatic work | Decision that still needs a person |
| --- | --- | --- |
| Home, Attendance Record, Time Attendance, employee profiles | The API reads the two configured terminals independently on startup and schedules the next collection after the last completes. Home reads today’s first matched scan per active employee in Bangkok time. An unreachable terminal can still contribute its genuine scans already collected today. Stale or missing data is marked. | Resolve ambiguous or unassigned scanner identities against the employee directory. |
| Employee Directory | Load shared profiles and catalog automatically. A user with management access can trigger automatic directory sync after six hours without a successful sync. | Correct employee identity or source records. |
| Five department ASSET programs | Open the shared workspace and load the authorized department’s inventory, requests and counts. | Request, approve, issue, receive, adjust, or close inventory. |
| Six department Announcement programs | Load the department’s feed and show relevant announcements on Home. | Choose audience, write and publish. |
| Attendance Mail Sender, Document Mail Sender, Email Template & Signature Builder | Read available directory/templates and shared mail settings. A permitted administrator’s startup verifies configured SMTP without sending mail. | Select content, recipients and approve sending or exporting. |
| Email for New Employee, Reset Email Password, Configuration Reminders | Restore encrypted provider credentials. For eligible mailbox provisioning users, prepare configured providers on sign-in. Load reminders for the current account. | Create a mailbox, reset a password, change credentials or select a recipient. |
| Network Monitor | API monitoring and inventory sync run in the background. The HPE session renews automatically; after enrollment, a rejected refresh grant can trigger one new sign-in with the encrypted server credential. Clear the saved password on explicit rejection; never store MFA codes. | Initial enrollment, required MFA, device registration decisions, network changes and hardware restarts. |
| IT Issue Report, New Employee Computers, PC Setup | Load permitted cases, handovers, settings and the appropriate program when opened; use existing authorized sessions. | Create/resolve cases, select a target workstation, approve a handover, install software or erase data. |
| App control, chat/notifications, leave and approvals | Restore employee access, assigned programs, available messages and notices using the current session. | Change permission grants or approve, publish or send on behalf of a person. |
| TCF VPN and Remote Desktop | Dev Office uses the verified office network. Outside the office only a signed-in TCF Connect operation that needs office access can dial the saved profile. Public API health, unrelated Windows apps and login do not dial. | Initial Windows or remote desktop enrollment, provider verification and choosing a remote control target. |

Shared services and program data retain their original API/native access checks. An outage or absent credential is reported rather than treated as an empty employee list. Administrator service checks never send test business mail, reboot devices or provision employee mailboxes.

Internet infrastructure in Development reads the NAS's bounded measurement snapshot automatically through its existing restricted SSH identity and pinned host key. It verifies the selected office route and binds the read to that Windows source address. Production HTTPS remains an authenticated fallback, so a VPS outage no longer prevents a healthy Local office connection from receiving NAS measurements. The NAS keeps collecting while an upload fails. Missing or stale measurements remain visible as gaps; the laptop never substitutes its own speed measurement. Windows route reads use IP Helper and avoid launching an additional WMI query after a process timeout; the next scheduled read retries automatically.

## Local profile online status — 16 November 2026

The profile light now combines the user's Available/Busy/Offline preference with
a live application session. An old saved preference, TCG directory entry or
finger-scan record alone cannot make a user green. The desktop sends an
authenticated heartbeat every 15 seconds while signed in, including when it is
minimized or running in the tray. Home, portal headers, department member cards
and chat read the effective server status.

Sign-out and normal Quit close that app's session; another open session for the
same user remains online. A crash, sleeping workstation or lost connection
expires the server lease after 45 seconds, then the next status read updates the
light (up to approximately one minute including UI refresh). Closed sessions
reject delayed heartbeats. Server timestamps and caller identity are used;
clients cannot set another user's status or extend a lease with a future clock.
The Local API applies schema 52. This change is not deployed to Production.

