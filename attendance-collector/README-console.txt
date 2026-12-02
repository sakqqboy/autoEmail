TCF Connect Data Service Console 1.8.21

Current policy (supersedes all historical SSH reader instructions below):
SSH and VPN connections are prohibited. Existing SSH reader settings are not used.
The installed service uses the physical office LAN, without a fixed host IP/name.
Registered server connectivity uses ICMP instead of obsolete SSH ports.
Storage readings use the existing Windows shares tcfserver/EasyPayroll and tcf-nas/IT.
Reads use the registered IP directly; no local hostname resolution is required.
Reported capacity is the
share capacity available to the service account, not a full physical-disk inventory.
Windows CIM/DCOM remains optional for the internal Windows server only.
The 192.168.1.253 management reader still needs a known non-SSH read-only interface;
connectivity alone does not prove that server details were collected.
Central employee/history mirroring and uploads remain HTTPS with installation keys.

Install at the dedicated Windows office computer
1. Choose one edition. Extract the complete zip. Use the same Windows account
   as the existing Data Service to keep access to its encrypted profile.
2. If the graphical Data Service is still running, quit it from its tray menu.
   A prior console can drain itself through the installer's update handoff.
3. Right-click Install Console.cmd and choose Run as administrator. Use the
   same Windows account you want Task Scheduler to run as. The installer
   checks its file manifest and the bundled OpenJS Node executable.
4. For a new profile, enter its TCG Workspace username and masked password.
   The account is used for initial enrollment and interactive control only.
   Time Attendance is not used by the designated machine data channel. Enter the separate
   restart password in both fields and choose Use password. Any nonempty length is
   accepted. On TCF-ITSERVER (192.168.1.40), you can also choose Generate a password
   for me. Save the generated password when the dialog opens.
   The running worker uses it after successful setup. Set up HPE with the
   optional prompt, or press Enter to keep its existing settings or skip it.
5. If the startup task is missing, enter the current Windows account's
   password in the installer's masked Task Scheduler prompt. The existing
   verified task is reused when present. Task Scheduler requires the account
   password instead of a Windows Hello PIN.
   Production can also prompt for the IAPF scanner communication key.
   Enter the key only in the masked installer prompt. Press Enter to keep
   the current setting or leave IAPF pending.
6. Keep the computer connected to the physical office LAN. A task starts Data
   Service at computer boot before desktop sign-in. It automatically signs in
   using the saved TCG credentials, remembers the first supported office LAN,
   and starts collection. No start or remember-office command is needed.
   The installer starts the task and verifies that a new worker reports the
   installed version. An upgrade waits for the previous worker's safe exit.

Choose the edition
- DEV links to the Local API. On the configured development host it uses
  loopback. From a separate office computer it uses the pinned DEV HTTPS LAN
  gateway. Remote DEV requires the Local API and the updated LAN gateway.
  Run the updated scripts/dev-gateway.mjs on its configured host over LAN.
- Production uploads to https://kpconnext.com/api/v1 and reuses the
  TCF Attendance Collector profile. It requires API 0.2.43/schema 59 for
  remote restart. No Production API or TCF Connect upgrade is included.
- The editions use distinct profile and queue directories. Scheduled startup
  supports one edition per Windows machine. No VPN or SSH is used.

Status and logs
- Open the Data Service Console shortcut (or Start Data Service.cmd) once.
  It opens two independent windows. Internet & Network shows the office
  Internet measurement, access points, switches and routers. Scanners,
  Printers & Servers shows the device register, servers and time attendance.
  Keys 1-3 select a section when available, 0 returns to all sections,
  PgUp/PgDn page through details and Q closes the current window.
  Running the shortcut again opens only missing windows. Both windows
  display the existing worker's measurements and Bangkok timestamps.
- The viewer reads each shared snapshot once per display cycle (one second).
  It does not poll devices or change collection/upload intervals. Stable IDs
  keep duplicate device names separate inside each group. Bound HPE devices
  use the registered ID and do not appear twice.
- Devices without readings show UNAVAILABLE. Old measurements show STALE
  after 180 seconds (20 seconds for Internet). Disabled or removed devices
  disappear from the current register. Unknown or
  unsupported measurements do not become healthy readings.
- The designated machine reads attendance with its pinned service identity
  and a current status snapshot. It shows the latest 200 received scans for
  today and the total stored for that day, with original scanner IDs/codes.
  The collector has no verified person-name mapping or IN/OUT interpretation;
  no names, attendance decisions or completeness claims are inferred. This
  daily list uses the existing TCF queue. The archive totals below it count
  raw records stored on this PC, across all days.

Local scanner archive (Production)
- %APPDATA%\TCF Attendance Collector\attendance-archive.sqlite stores raw
  attendance records and distinguishes TCF and IAPF. Existing TCF rows,
  including accepted uploads, are imported at startup. New reads append
  records with terminal-specific duplicate detection.
- TCF continues to feed the existing Production attendance upload. IAPF uses
  its HIP attendance reader and keeps those records in the local archive.
- IAPF requires its configured scanner communication key and a remembered physical IAPF LAN. Configure it from
  that LAN when initially entering the key, or use Install Console.ps1
  -ConfigureIapf as the installation account. The console reports missing
  settings, missing LAN and failed reads. A count of zero does not establish
  that the scanner was successfully read.
- Overview distinguishes RUNNING/PAUSED/STOPPED collection from stale or
  unavailable data. Closing a viewer is not a service
  outage. A worker status older than 35 seconds is shown as UNKNOWN.
- The viewer reads console-devices.json, console-monitors.json and daily logs.
  Each window writes a separate lifecycle marker for update verification.
  They do not start collectors, poll devices, change collection intervals,
  access credentials or write to SQLite. Collection still uses one boot task.
  The dashboard opens before the first device register arrives and
  explains that data/status is unavailable. System/ACK is part of Overview.
- Device categories have separate colors. Green means normal. Orange means
  watch (amber in older consoles). Red ALERT text marks
  measured faults or disconnects; the dashboard does not flash. For Internet quality, the
  first weak reading raises a watch and the next consecutive weak reading
  raises an alert. Weak means latency at least 250 ms or measured download
  below 10 Mbps. Two healthy readings clear an Internet alert.
- Central database confirmed upload means the API accepted and acknowledged
  the batch. Device input and verified upload are separate events.
- Daily JSON Lines logs are under logs in the edition's Windows profile.
  They include device reads, abnormal states, recoveries, accepted uploads,
  program startup/shutdown, restart, expired sessions and rejected control
  inputs visible to the worker. Calls the API denies before delivery appear
  in the API's request logs.
- Production uses %APPDATA%\TCF Attendance Collector.
- DEV through the gateway uses %APPDATA%\TCF Connect Data Service DEV.
- DEV through loopback uses %APPDATA%\TCF Attendance Collector Live Local.

TCF Connect Network Monitor > Data Service
- Restart alone restarts the installed files; it does not download a patch.
  Console 1.8.3 is also available as a separate signed offline source patch.
  Run its Apply Console Patch.cmd as the existing Windows installation account.
  It verifies the signature, target, runtime and exact approved base files,
  asks the worker to drain, closes only its read-only viewer, replaces program
  files, and restarts components that were running. The worker version and new
  viewer script are checked. Failed startup rolls back to the previous program;
  an unconfirmed drain refuses replacement, retaining the original files.
  Existing profile/queues/credentials and boot task configuration are preserved.
  Windows process inspection checks exit state, executable and account using
  query-only rights, without requesting terminate or synchronize rights.
  Denied or mismatched queries stop the update; they never imply an exited worker.
  A completed handoff request is removed before starting a replacement worker.
  Errors save console-patch-diagnostic.json beside the patch, including the
  native Windows error and inspection stage without credentials or queue data.
  Older consoles bootstrap signing-key trust from the verified offline ZIP;
  compare its SHA-256 with the IT handoff before running it. The DEV Electron
  ASAR patch is a separate format and must not be used for this console.
- IT Full operators enter the Data Service restart password for each control
  command. Restart pauses collection briefly and keeps pending batches.
- Change Data Service sign-in requires TCF Connect 0.6.82, API 0.2.44/schema
  60 and an online Data Service 1.8.0 with valid current access. Enter the new
  TCG account credentials and the separate restart password. The worker
  verifies the new account's access and saves the replacement using Windows
  account protected encryption. Rotate before disabling the current login.
- To add or update HPE settings later, use the same installer with the
  Install Console.ps1 -ConfigureHpe option as the installation account.
- The installer preserves existing protected credentials, SQLite data, and
  the queue destination. If upgrading a console, the previous program stays
  in a timestamped backup. Compare the ZIP's SHA-256 with the release hash
  supplied by IT.

Production automatic patches (1.8.7 onward)
- The original limited-permission Windows boot task checks the TCF Connect
  HTTPS release directory after startup and every 15 minutes. The publisher
  hosts each sequential patch as tcf-data-service-X.Y.Z-production-console.zip.
  For example, a 1.8.7 installation checks for 1.8.8. Keep intermediate
  releases available for machines returning after a longer outage.
- Only patch.json is read from the ZIP. The installed public key verifies
  the signature, edition, base files and runtime before staging. The worker
  drains its queues before activation. A failed startup restores the prior
  worker. Open windows follow the verified release. The active release
  marker is committed only after the new worker reports ready.
- The result is in console-auto-update.json in the Production profile.
- The manual Production updater confirms both control windows and the
  registered receiver before reporting success. A failure report is saved
  in %APPDATA%\TCF Attendance Collector\console-patch-diagnostic.json.

Machine data channel (1.8.12, Dev source; publish only on explicit deploy)
- TCF-ITSERVER 192.168.1.40 is the producer. 192.168.1.10 is a monitored
  internal server, not the Data Service host. .128/.129 are one NAS, and .253
  is the VPN server being monitored; Data Service never connects a VPN.
- Pin DATA_SERVICE_COLLECTOR_ID on the central API to the existing .40
  network.sqlite collectorId/enrollment. API scripts/data-service-identity.ts
  selects the single existing TCF-ITSERVER enrollment without exporting keys.
- Collection uses /data-service, the machine ID and the existing protected
  control key. Human TCG tokens and program grants do not authorize or pause
  collection. Interactive restart/credential controls retain their own checks.
- employees.sqlite stores the complete central employee snapshot, including
  inactive employees and historical rows. attendance-archive.sqlite stores
  all central TCF/IAPF raw scans with a transactional resume cursor, plus LAN
  scans. Only original LAN scans enter the outbound attendance queue.
- The existing queue and lost-ACK batches are preserved. Old scanner records
  are uploaded too; no installation-day cutoff applies to machine collection.
- The monitor reads the local archive. It never calls devices or opens SQLite.
- .10 supports explicitly configured read-only CIM/DCOM under the service
  Windows account or the existing restricted SSH reader. NAS/VPN details use the existing fixed tcf-server-readings-v1 command with
  a restricted SSH key and pinned host identity on .40. No keyscan, password
  prompts, alternate-address retries, VPN setup, or arbitrary remote commands.
- Configure approved key paths through scripts/configure-server-readers.mjs
  after draining the worker, as its existing Windows account. The configuration
  is DPAPI protected. Missing credentials are reported, never fabricated data.
- Existing installations receive a signed automatic patch, not a reinstall.
  Publish API plus machine pin before publishing the .40 patch. Keep the
  previous Production files and profile for rollback. Never copy a Dev DB.

Automatic machine configuration and evidence (1.8.13)
- The pinned .40 machine downloads its approved three-server reader settings
  over HTTPS. The central configuration is encrypted in the existing vault.
  Reader files are restricted to the Data Service Windows account and SYSTEM;
  their paths and revision are stored in the existing DPAPI-protected profile.
- No remote desktop, inbound listener, installer rerun or arbitrary command
  channel is needed. TCF Connect and the central API do not read office devices.
- Every 30 seconds the machine reports persisted local employee/archive counts,
  history cursor, scanner checkpoint, queue ACK times and configuration errors.
  This report contains no employee records, passwords or private keys.

Automatic patch interval (1.8.14)
- Check for the next signed Production patch every 60 seconds. Negative cache
  keys also change each minute. First check after receiver startup is 30 seconds.
- A signed active worker safely drains the older receiver and launches the
  verified active receiver under the same Windows account. Queues, credentials,
  installed bootstrap files and the existing startup task remain in place.
- The same automatic handoff applies when the existing startup task launches
  the older bootstrap after a reboot. No user reinstall or remote login is needed.
