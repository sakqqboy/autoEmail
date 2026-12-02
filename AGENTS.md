# TCF Connect — หลักการของเจ้าของโครงการ 27 พฤศจิกายน 2026 (ใช้แทนคำสั่งเดิมที่ขัดกัน)
คำสั่งยืนยันล่าสุด 27 พฤศจิกายน 2026: เจ้าของอนุญาต SSH/SFTP เฉพาะช่องทาง deploy เดิมไปเซิร์ฟเวอร์กลาง ห้าม Data Service หรือ TCF Connect ใช้ SSH/VPN ติดต่ออุปกรณ์ภายใน ให้ Data Service อ่านผ่าน LAN และส่งข้อมูลขึ้นกลางด้วย HTTPS การตีความก่อนหน้านี้ว่าห้าม maintenance deploy ด้วยถูกแก้ไขแล้ว ต้องตรวจข้อมูลจริงจากเครื่องที่ติดตั้งก่อนยืนยันว่าสำเร็จ ไม่ใช้ ping/TCP UP แทนหลักฐานการอ่านรายละเอียด
1. TCF Connect อ่านข้อมูลจากเซิร์ฟเวอร์กลางเท่านั้น ไม่มีการรับส่งข้อมูลตรงภายในออฟฟิศหรือเชื่อม VPN ในโปรแกรม เมื่อผู้ใช้อยู่นอกเครือข่ายและฟังก์ชันนั้นต้องใช้ VPN ให้แจ้งและรอผู้ใช้ตัดสินใจ ผู้ใช้เป็นผู้เชื่อมผ่าน VPN ที่ติดตั้งไว้ในเครื่อง
2. เครื่อง Data Service เครื่องเดียวคือ TCF-ITSERVER (192.168.1.40) เปิด 24 ชั่วโมง รับข้อมูลจากอุปกรณ์ในออฟฟิศแล้วส่งให้เซิร์ฟเวอร์กลาง ใช้แทน .150
3. เมื่อรับคำสั่ง ให้ระบบทำทุกขั้นตอนที่ทำได้เองโดยอัตโนมัติ ถามเฉพาะเมื่อจำเป็นต้องให้ผู้ใช้ตัดสินใจ
4. Deploy เฉพาะเมื่อเจ้าของสั่ง deploy และกลับ Dev เฉพาะเมื่อสั่ง dev
5. แยกโค้ดและ configuration ของ Dev และ Production ให้ชัดเจน เมื่อ deploy ให้สร้างหรืออัปเดตเฉพาะส่วนส่งขึ้น Production โดยคงโค้ด Dev ไว้
6. แก้ข้อผิดพลาดก่อน build ห้ามแก้โค้ดระหว่าง build หรือ deploy
7. สิ่งที่ส่งมอบจาก Dev ต้องพร้อม build และ deploy เมื่อได้รับคำสั่ง
8. คำสั่ง dev คือสลับกลับมาทำงาน Local ทันที แก้เฉพาะโค้ด Dev และคงส่วน deploy ไว้
9. ทดสอบเฉพาะส่วนที่แก้ ผลกระทบ และเหตุการณ์ที่เกิดขึ้นได้จริง เซิร์ฟเวอร์รับเฉพาะข้อมูลจาก Data Service หรือแหล่งที่ระบุ และปฏิเสธแหล่งอื่นทันที ไม่ค้นหาแหล่งอื่น
10. หลังติดตั้ง TCF Connect หรือ TCF Connect Data Service สำเร็จครั้งแรก ให้ส่งการเปลี่ยนแปลงของแต่ละโปรแกรมผ่านช่องทางแพตช์อัตโนมัติเท่านั้น ตัวติดตั้งเต็มมีไว้สำหรับการติดตั้งครั้งแรก งานที่ยังไม่ได้รับคำสั่ง deploy ให้อยู่ใน Dev เมื่อเจ้าของสั่ง deploy จึงเผยแพร่แพตช์ Production เพื่อให้เครื่องที่ติดตั้งแล้วรับเอง

Windows connection suspension, 12 November 2026, 17:31 Bangkok: The owner explicitly requested disabling TCF Connect VPN/SSH automation on Windows and forbids real connection tests or enabling VPN until a new instruction. On SURASAK-IT, source and both installed Windows clients are 0.6.72. Desktop office-demand, profile setup/connect/status, and native helper entry points now stop before connection/provisioning/authentication; the PowerShell network helper returns Unknown before TCP probes or ssh-keyscan. Disconnect remains available but was not invoked. Local API Windows guards disable monitoring/readers/on-demand even if old env flags return, reject SSH transport and NAS host-key scanning, and prevent office route probing. Local reader registry is quarantined, .env.local monitoring/readers/on-demand are off, and the TCF ASSET server Startup shortcut is disabled. TCF VPN phonebook RedialAttempts/RedialSeconds/RedialOnLinkFailure/AutoTiggerCapable are 0; AlwaysOnCapable remains 0. Credentials are preserved. Built the Local package; desktop/API type checks and 44 mocked tests passed. Installed files/hash/compiled guards were inspected offline; Production client version.txt matches 0.6.72. No app launch, reboot, VPN/SSH test, VPS connection, or central update publication occurred. At final check VPN was Disconnected, no SSH connection/helper process, and no TCF VPN RasClient events occurred during the observation window. Leave apps closed for this incident; this supersedes older reopen-after-build and automatic/on-demand VPN instructions. Do not restore startup/readers, remove suspension guards, reinstall an older VPN-enabled package, or enable/test VPN without new explicit owner authorization. Scope is this workstation; other employee clients were not updated. Evidence: output/production-incident-20261112/windows-lockdown-20261112T102141Z/VERIFICATION.md. Local API0.2.34 remains undeployed/withdrawn; Production API0.2.33 and its persistent firewall remain unchanged.

Production persistent connection prohibition, 12 November 2026, 17:11 Bangkok: The owner requires no outgoing TCF VPN or SSH from Production, including after reboot or reopening TCF Connect, with no connection tests. A dedicated inet nftables table now blocks L2TP/IPsec UDP500/4500/1701, ESP/AH, and original-direction outbound TCP22/2200 while preserving inbound maintenance replies and existing UFW/IAPF rules. Enabled tcf-outbound-lockdown.service loads before network-pre.target and the API. The API Requires this guard, verifies policy/configuration hashes before every start, loads a final root-owned environment file forcing production/monitoring=false/readers empty/on-demand=false, and cannot execute SSH/IPsec/L2TP/PPP programs or write guard files in its namespace. VPN units and ipsec alias remain inactive/masked. One API restart applied these protections; API0.2.33 is unchanged. Boot unit verification, namespace permission checks, and a 60-second passive observation passed with zero blocked packets/no connection processes; HTTPS200/database up at 17:11:07. Maintenance SSH closed at 17:11:08. No actual reboot, desktop relaunch, VPN dial, outbound SSH test, or credential retry was performed. Do not remove/alter guards, restore readers, enable monitoring, unmask/start/test VPN, or deploy the withdrawn on-demand hotfix until a new explicit owner instruction. The scope is the Production VPS; employee Windows VPN profiles were not modified. Evidence: output/production-incident-20261112/boot-lockdown-20261112T100507Z/VERIFICATION.md; root-only backup /var/backups/tcf-connect/boot-lockdown-20261112T100749Z. This supersedes all earlier Production automatic/on-demand VPN instructions. Preserve the immediate-stop-on-transport-failure rule.

Production incident containment completed, 12 November 2026, 17:01 Bangkok: The owner explicitly ordered removal of TCF VPN connection jobs and recurring office SSH, and requires a new instruction before any VPN work resumes. One resumed pinned SSH session with the existing saved credential stopped/removed the active TCF VPN scripts, IPsec/PPP/L2TP profile and NAS SSH reader registry; tcf-office-vpn, strongswan-starter and xl2tpd are inactive/masked, with no VPN daemon/interface/route or outbound SSH process. Production API 0.2.33 has NETWORK_MONITOR_ENABLED=false, empty NETWORK_SERVER_READERS_FILE and NETWORK_OFFICE_VPN_ON_DEMAND=false. Passive outbound capture: 90 seconds with zero VPN/SSH22 packets, then 60 seconds including SSH2200 with zero packets. Public website/API returned HTTP200 and database up; default route/DNS unchanged. Maintenance SSH closed at 17:01:38. Network Monitor collection is paused and office data requiring the tunnel cannot refresh. Do not restore readers, reenable monitoring, unmask/start/test VPN, or deploy the withdrawn API0.2.34 on-demand bundle without a new explicit owner instruction. Root-only backup: /var/backups/tcf-connect/incident-lockdown-20261112T095106Z. Evidence: output/production-incident-20261112/live-recovery-20261112T095058Z/VERIFICATION.md. This supersedes older automatic/on-demand Production VPN instructions. Continue to stop immediately on transport timeout/disconnection, without retry or alternate transport until the owner resumes.
Production release, 11 November 2026: Windows 0.6.71 / API 0.2.33 / PostgreSQL schema 50 published with explicit authorization. Includes PC Setup asset review/history and English UI, identical Back coordinates/Home left gutter, and company Calendar 2026/2027. Windows799/API1107 tests, installed UI geometry/calendar checks, all182 deployed API files, full signed HTTPS archive and actual Production automatic update0.6.68→0.6.71 passed. HPE remembered password and fresh error-free three-device sync verified before and after publication; existing vault, VPN and PC Setup provisioning retained. Complete installer: Desktop/TCF Connect 0.6.71/Windows/Install.bat. Verified backups: 20261111T102756Z and20261111T105246Z. Evidence: output/production-0.6.71/DEPLOYMENT.md at workspace root. Source app/Launch Local.cmd is the final open development app. Further edits stay Local until a new deploy instruction; stop immediately on deployment transport timeout/disconnection without retries or alternate transports until the user resumes.

#
Production HPE follow-up, 11 November 2026: The .68 deployment omitted the approved shared HPE password that had been enrolled in Local; both Production backups contained only older access/refresh tokens and the post-deploy snapshot reported an expired grant. Production was reconnected at 14:43:44 Bangkok through client .68. Current vault inspection confirms a remembered password and fresh automatic three-device syncs with no error. No code/API restart was needed. Future deploys must run output/production-0.6.68/verify-hpe-ready.sh before publication, verifying a decryptable remembered password plus an error-free sync within two minutes. Promote an already-approved matching shared service credential through encrypted provisioning when missing; do not silently omit it or ask for redundant entry. Preserve personal TCG credentials in their Windows profile and required MFA. Evidence: output/hpe-reconnect-20261111/VERIFICATION.md.
Production release, 11 November 2026: Windows 0.6.68 / API 0.2.32 / PostgreSQL schema 49 published after renewed explicit authorization. Pinned SSH and sequential HTTPS transfers completed without transport loss. All 180 API files match tested source; signed full public archive, actual installed Production automatic upgrade 0.6.66 to 0.6.68, startup/login rendering and verified before/after backups passed. Production Network Monitor is online with 14 enabled devices Up, fresh NAS .253 samples and automatic TCF scanner reads. Existing HPE tokens were preserved; its three-device snapshot is dated 9 November and was not freshly verified in this deploy. VPN and PC Setup provisioning are encrypted with the Production vault; no Local DB or personal sign-in/HPE credentials were imported. The complete installer is Desktop/TCF Connect 0.6.68/Windows/Install.bat. See output/production-0.6.68/DEPLOYMENT.md and server-evidence.json. Return to source app/Launch Local.cmd for further development; future Production changes require a new deploy instruction. For any deployment connection loss or transport timeout, stop immediately without retries or alternate transports until the user instructs resumption.
Local Development, 11 November 2026: Windows 0.6.68 / API 0.2.32 / schema 49. Internet infrastructure reads a bounded real NAS .253 snapshot through the existing pinned restricted SSH reader and verified Windows source route; Production HTTPS is a fallback. The NAS keeps measuring during upload outages. Windows IP Helper reads retry without extra WMI work after a timeout. Eight consecutive authenticated Local readings had NAS/worker online and route ready. Desktop installer and verified full ZIP are in Desktop/TCF Connect 0.6.68; signed update/API artifacts are prepared. Desktop 791 tests and API 1,098 cases passed across full run plus targeted retries. Deployment was explicitly authorized but NOT performed: original pinned VPS SSH timed out before authentication and public health returned HTTP 522. Production last verified baseline remains 0.6.65 / 0.2.29 / schema 48. See output/production-0.6.68/STATUS.md and RUNBOOK.md; verify the live baseline and backup before deployment once reachable. Keep using source app/Launch Local.cmd.
Local Development, 10 November 2026: Windows 0.6.67 / API 0.2.31 / schema 49. The API collects both enabled attendance terminals without an open desktop page. Home serves confirmed Bangkok-day arrivals while readers refresh and marks missing coverage. Eligible services reconnect on sign-in; remember personal TCG credentials only in the matching Windows profile and HPE credentials in the API vault. Operator-required MFA, program permissions, on-demand VPN and business decisions remain in place. See app/docs/AUTOMATIC-CONNECTIONS.md and output/automatic-connections-0.6.67/VERIFICATION.md. Keep this release Local until a new deploy instruction.
Local Development, 9 November 2026: Windows 0.6.66 / API 0.2.30 / schema 49 adds the IT-only PC Setup workstation handover program. See app/docs/PC-SETUP.md (docs/PC-SETUP.md from app). Keep destructive testing on a designated target PC. Production baseline remains the release below.
Production release, 9 November 2026: Windows 0.6.65 / API 0.2.29 / PostgreSQL schema 48 published. Remote Desktop setup is optional and per Windows user. The signed automatic upgrade from 0.6.43 and the public relay checks passed. See output/production-0.6.65/DEPLOYMENT.md at the workspace root and app/docs/REMOTE-DESKTOP.md. Build future changes locally until another explicit deployment request.

Current Local on-demand VPN, 8 November 2026: Windows 0.6.62 / API 0.2.27. Only signed-in TCF Connect office I/O triggers Windows VPN. External programs, login and shared API status do not trigger it. See app/docs/PROFILE-VPN.md.
Current Local VPN installation, 8 November 2026: Windows 0.6.61 / API 0.2.26. Install provisions a missing TCF VPN with the user-entered username. Off-office automatic dialing uses remembered Windows credentials as explicitly selected. Manual connections still require Windows verification. See app/docs/PROFILE-VPN.md.
Current Local Windows Hello VPN, 7 November 2026: Windows 0.6.60 / API 0.2.25. Profile Settings and Dev Remote use the Windows Hello verifier attached to the TCF Connect window, including PIN. Only Verified may dial. Keep the password fallback for systems without Hello. See app/docs/PROFILE-VPN.md.

Current Local profile VPN, 7 November 2026: Windows 0.6.59 / API 0.2.25, PostgreSQL 47 / SQLite 9. Profile Settings > TCF VPN creates the fixed per-user profile if absent and saves the signed-in employee's VPN username. New dials require the current Windows account password in Windows Security. VPN provisioning is encrypted on the API host and passed through a private helper pipe. See app/docs/PROFILE-VPN.md. Build/install Local only and leave the source Launch Local.cmd open.

Local-only saved VPN credentials fix, 7 November 2026: Windows 0.6.58; API 0.2.24/PostgreSQL 47/SQLite 9 unchanged. Dev Remote uses the fixed-profile PowerShell helper plus bundled office-vpn-native.cs. Read the explicit scope phonebook with RasGetCredentialsW and pass its saved username/domain/password handle to RasDialW; never expose credentials through argv/logs/renderer or read/change PSK. Missing credentials uses the existing Windows prompt. Keep bounded dialing and cleanup only the failed attempt's handle. Actual installed UI selection from Disconnected established a new connection with the saved VPN account, RAS event 20225, and verified office routes. Build/install Local and reopen source app/Launch Local.cmd; Production unchanged.

Local-only Dev Remote follow-up, 6 November 2026: Windows 0.6.57; API 0.2.24/PostgreSQL 47/SQLite 9 unchanged. Explicitly selecting Dev Remote saves the mode then automatically connects TCF VPN once through the existing guarded IPC/helper. Show Connecting, prevent repeated selection, preserve Windows credential prompting and report connection failures with manual retry. Polling/page visits never dial; Dev Office never auto-disconnects. This user instruction supersedes the older mode-selection-only behavior. Keep builds Local and reopen source app/Launch Local.cmd. Production unchanged.

Local-only App control redesign, 6 November 2026: Windows 0.6.56 / API 0.2.24 / PostgreSQL 47 / SQLite 9. Program groups lists all 23 actual programs, including Email for New Employee; IT selects department-only ownership or public scope. Assign public programs grants explicit per-department View/Full access. Public alone grants nobody new access; private reclassification atomically clears other departments' grants. Preserve legacy grants when migrating. Assigned public programs appear on the receiving department page; App control remains IT-only. New matte blue/white/gold entrance icon. See app/docs/DEPARTMENT-PROGRAM-ACCESS.md and app/build/app-control-art-prompt.md. Build/install Local and leave source app/Launch Local.cmd open. Production unchanged.

Local-only IT category follow-up, 6 November 2026: Windows 0.6.55; API/database unchanged. Network & System icon is only a router and Wi-Fi symbol with the same flat/matte royal-blue/white/gold palette. Categories are exclusive: selecting another hides the previous programs, selecting the same closes it, and initial/search state is collapsed. Preserve order and policy filtering. Build/install Local and leave source app/Launch Local.cmd open. See app/docs/IT-PROGRAM-CATEGORIES.md.

Local-only IT category follow-up, 6 November 2026: Windows 0.6.54; API/database unchanged. Order: Network & System, Email & Documents, IT Support & Equipment, Program Permission, People and Announcement. All start collapsed; category clicks toggle their programs independently, Hide programs returns focus, and search changes reset disclosures. Five flat/matte transparent images keep the original royal blue/white/gold colors; Network and Support are redesigned. Preserve existing policy filtering, Requests and department boundaries. See app/docs/IT-PROGRAM-CATEGORIES.md. Build/install Local and leave source app/Launch Local.cmd open.

Local-only IT categories, 6 November 2026: Windows 0.6.53; API 0.2.23/PostgreSQL 46/SQLite 9 unchanged. IT has five in-page category entrances with generated transparent blue/white/gold images, English/Thai task search and eleven program links. Requests stay above the categories; New Employee Computers is also discoverable in Support. Group only policy-filtered programs; do not grant access or move HR mailbox creation. See app/docs/IT-PROGRAM-CATEGORIES.md and app/build/it-category-art-prompts.md. Build/install Local only and leave source Launch Local.cmd open; Production remains unchanged.

Local-only Audit department, 6 November 2026: Windows 0.6.52 / API 0.2.23 / PostgreSQL 46 / SQLite 9. Audit is the sixth portal and IT permission department, mapped to the existing AUDIT / Financial Audit row and exact aliases. Its existing request-only stock status and user roles are preserved; it has an Announcement program and no invented store. IT can grant View only or Full access to any configured program. Existing department grants and revisions are preserved. Keep builds Local and leave source app/Launch Local.cmd open. Production remains 0.6.43/API 0.2.16/schema42.
 TCF Connect

Local-only department access, 6 November 2026: Windows 0.6.51 / API 0.2.22 / PostgreSQL 45 / SQLite 9. IT App control assigns No access, View only or Full access per functional department and program. Only the latter two are granted levels. Fresh API policy and native-operation guards supersede employee-5002/SYS_ADMIN program bypasses; App control stays IT-only. Existing ownership and approval workflows remain. Concurrent edits use revisions; permission writes are audited. Verified: desktop 746 tests, final API recheck 132 tests, installed-bundle UI smoke and actual Local API startup; see output/program-access-0.6.51/VERIFICATION.md. See app/docs/DEPARTMENT-PROGRAM-ACCESS.md (from app: docs/DEPARTMENT-PROGRAM-ACCESS.md). Build/install Local only and leave source Launch Local.cmd open. Production remains 0.6.43/API 0.2.16/schema 42 until explicit deployment.

Local-only scanner-card presentation, 6 November 2026: Windows 0.6.50; API 0.2.21 / PostgreSQL 44 / SQLite 9 unchanged. Finger scanner compact cards now show saved IP and location with the existing AP/printer markup. User-supplied photo 1 (A0181365OK_BIG_2.avif) belongs to TCF 192.168.1.163; photo 2 (finger2.jpg) belongs to IAPF 192.168.10.10. Built-in imagegen transparent cutouts are bundled per endpoint; all scanner photos now use the common contain/frame style. Preserve saved names/locations and independent connectivity/Checking behavior. See output/scanner-cards-0.6.50/ and app/src/renderer/src/assets/network-devices/README.md. Build/install Local only and leave source Launch Local.cmd open; Production is unchanged.

Local-only device check follow-up, 6 November 2026: Windows 0.6.49 / API 0.2.21 / PostgreSQL 44 / SQLite 9. TCF and IAPF are entirely separate sites and scanner populations; acquire each independently, then match employees in the shared directory within its company. IAPF must never depend on TCF LAN/VPN readiness. Check now awaits a measured result per device and shows Checking, success/failure or an unavailable check. Grouped NAS checks both addresses. IAPF monitoring permits only Finger scanner TCP 192.168.10.10:5005; TCF uses TCP 192.168.1.163:4370. No public fallback or wider subnet discovery. See app/docs/NETWORK-MONITOR.md and output/network-check-0.6.49/. Build/install Local and leave source Launch Local.cmd open; Production remains 0.6.43/API 0.2.16/schema 42.

Local-only IAPF follow-up, 6 November 2026: Windows 0.6.48 / API 0.2.20 / PostgreSQL 44 / SQLite 9. User approved HIP IAPF private 192.168.10.10:5005, machine 1, and the genuine latest log on 16 October 2026. Use the isolated Windows FK623 reader and DPAPI-protected Local communication key; no public fallback, no ZKTeco transport for IAPF. Time Attendance selects both offices and separates latest scan from last successful read. Decode HIP padded string IDs without losing leading zeros; preserve blank IDs as unassigned. TCF reader and 192.168.1.163:4370 stay unchanged. Production remains 0.6.43/API 0.2.16/schema 42; Linux HIP transport is not verified. See app/docs/HIP-ATTENDANCE.md (from app: docs/HIP-ATTENDANCE.md) and output/iapf-integration-0.6.48/. Build/install Local only and leave source Launch Local.cmd open.

Current Local follow-up, 4 November 2026: Windows 0.6.47 / API 0.2.19, PostgreSQL 42 / SQLite 9. Network Monitor uses four tabs (Internet infrastructure default, Internet devices, Printers & office devices, Servers), charcoal device fills, a blue reachable label and matching Dev selector. Server presets: .10, NAS .128/.129 grouped once with per-IP connectivity, VPN .253. Cached API-side read-only SSH aggregates, restricted keys and pinned host identities; no renderer credentials. The .253 VPN reader is installed and verified in Dev Office. Actual .10/.128 storage setup remains pending user administrator sign-in; never claim their storage readings verified. See app/docs/NETWORK-MONITOR.md (from app: docs/NETWORK-MONITOR.md) and output/server-monitor-0.6.47/. Build/install Local only and reopen source app/Launch Local.cmd. Production stays 0.6.43/API 0.2.16 until explicitly deployed. Final verification: both installed smoke workflows passed; installed Local 0.6.47 is open at Servers against the Development API. Automatic approval review blocked the source Launch Local.cmd command without a detailed reason, so native app launch of the installed Local executable was used. Source hot reload can be opened manually; no launch-policy workaround was attempted.

Local-only Network Monitor presentation follow-up, 4 November 2026: Source/Local Windows 0.6.46; API 0.2.18/schema 42/SQLite 9 unchanged. Development connection shares the Internet panel's turquoise border and black-to-transparent background; the Internet status tag uses the same fill. Five user-supplied device photos replace AP/printer/switch/router/server artwork with transparent cutouts in border-tinted glass frames. AP and printer compact cards now expose IP and location, preserving three columns, equal compact heights, full-detail expansion and previous warning rules. Photo provenance: app/src/renderer/src/assets/network-devices/README.md. Build/install Local and leave source app/Launch Local.cmd open; Production remains 0.6.43/API 0.2.16 until explicit deployment.

Local-only Network Monitor follow-up, 4 November 2026: Source/Local are Windows 0.6.45 / API 0.2.18; PostgreSQL schema 42 and SQLite 9 unchanged. The graph uses a dark turquoise border, black-to-transparent background and green trace; normal cards share a blue-cyan border and fit three columns from 980px. Fresh printer toner <=1% and HPE wireless uplink fair/poor blink amber; failed connectivity, printer FAULT or every configured A4 tray empty blink red with priority over amber. Missing/stale telemetry never implies empty paper or weak signal. Wired APs may not report wireless uplink signal; do not infer client RSSI from utilization or client counts. Existing connection modes and continuous animation remain. Build/install Local only and leave source app/Launch Local.cmd open. Production remains 0.6.43/API 0.2.16 until explicit deployment. See app/docs/NETWORK-MONITOR.md.

Local-only connection modes, 4 November 2026: Source and Local package are Windows 0.6.44 / API 0.2.17 / PostgreSQL schema 42 / SQLite 9. Production remains Windows 0.6.43 / API 0.2.16 / schema 42. Both Development modes retain the Local API/database/profile: Dev Office uses the verified physical office LAN without VPN; Dev Remote uses Windows TCF VPN with only the office split route. Changing mode never silently connects VPN. Office identity uses the configured trusted NAS SSH host-key fingerprint; credentials are not copied from Production. NAS 192.168.1.253 readings are obtained read-only through the existing authenticated central live endpoint, with explicit stale states and no laptop measurement fallback. HPE remains separately connected in each environment. Actual hotspot/VPN UI verified nine devices, three HPE APs, printer management and 41,031 original TCF scanner records. Evidence and final physical-LAN verification status: output/local-network-modes-0.6.44/. Continue using source app/Launch Local.cmd and leave Production unchanged until an explicit deploy request.

Current mode after the 4 November 2026 release: the user returned to Development. Use source `app/Launch Local.cmd`, live code updates, local API `http://127.0.0.1:9060/api/v1`, development PostgreSQL and the isolated `tcf-connect-local` profile. Subsequent changes/builds stay Local until another explicit deploy request. Production baseline remains Windows 0.6.43 / API 0.2.16 / schema 42.

Production completion, 4 November 2026 (explicit user authorization): Windows 0.6.43 / API 0.2.16 / PostgreSQL schema 42 / SQLite 9 are published; 150 deployed API/package/SDK patch files match tested source. The signed public archive (171781019 bytes), actual automatic upgrade 0.6.42 to 0.6.43, and installed Production package/startup/rendering/HTTPS checks passed. Desktop 710/API 1021 tests, eight targeted raw/regression tests after the summary fix (seven raw tests and one summary regression) and three installed TEST smoke workflows passed. Local is also 0.6.43; source API 0.2.16/schema 42 and the dictionary has 79 tables. Before/after backups 20261104T041139Z and 20261104T050000Z passed SHA256SUMS/pg_restore inventory. Production data and existing server credentials were preserved; no Local DB or token import. Report: output/production-0.6.43/DEPLOYMENT.md. Future edits/builds return to Local/source app/Launch Local.cmd unless another explicit deploy request.

Current central operation supersedes the historical desktop agent/VPN notes below: Network Monitor checks office 192.168.1.0/24 from the VPS through auto-connected tcfvpn0; eight office devices are Up. The user changed the Internet source to NAS 192.168.1.253, superseding .10; its enabled service sends readings every five seconds and estimates speed with a 1 MB HTTPS download each minute. Three AP22s are connected through central HPE. The live raw HPE account audit at 12:13 Bangkok found one site and three managed devices, all access points, with three accepted/zero rejected and matching provider totals/no pagination loss; all three APs reference switch .2 as an uplink without its managed-device binding. This proves current account inventory/binding only, not an absolute switch management mode. TCF scanner .163 central raw history has 41027 persisted records (snapshot 11:48 Bangkok: today 53 scans/44 people). The user explicitly skips the IAPF scanner this round; retain existing TCGWorkspace use, with no inferred fallback. SMTP verify, DirectAdmin connection and actual THAI DATA credential renewal passed without OTP. VPS ICMP permission was fixed for server GID 988 only, without API source/unit changes. Printer forced front-panel interruption remains unsupported; Cisco router .1 was not recognized in the current HPE snapshot of three APs and ports 80/443 are closed from NAS/VPS; its cloud restart is unverified. Switch 1930 .2 appears as an uplink without a managed-device binding in the current HPE account data; its local HTTP login page is available, but cloud restart is unverified. No real hardware restart, business mail send or mailbox creation was tested. Authenticated installed Production UI passed at 12:05 Bangkok: nine compact cards, eight Up/one paused, zero fault borders, source server-vpn, NAS .253/TCFNAS online and three HPE devices with a permitted/enabled Restart button (not clicked). Native Manage opened real Apeos C4570 .50 through an isolated localhost Chrome origin; actual DOM/screenshot showed IP/status/toner/trays/login button, without admin login or mutation; the test tab was closed. Evidence: output/production-completion-2026-11-04/production-network-ui-verification.json. Speed is the latest measured estimate and may wait for a fresh reading after 90 seconds; never describe a snapshot speed as a fixed current value. Normal Production 0.6.43 was reopened and left ready for the user: PID 5368, title TCF Connect, no debugger. Evidence: output/production-0.6.43/final-open-program.json.

VPS VPN update, 4 November 2026: User explicitly requested connecting only what is necessary. L2TP/IPsec to tcfbkk.synology.me is established on tcfvpn0 (192.168.2.1) with office route192.168.1.0/24, preserved default route/DNS and healthy public API. VPS TCP reachability to .50/.101:80 and .163:4370 passed, replacing the earlier TCF network-timeout condition; native attendance records were not reread and IAPF remains outside this route. No app code/build/deploy changed. Network Monitor remains a desktop probe agent; moving its checks to VPS is separate work. VPN is up but not configured to auto-connect after reboot; root saved-profile commands and evidence are in output/vpn-check-2026-11-04/CONNECTION.md. Credentials exist only in root0600 VPN files; never copy them to source/chat/logs. Continue Development mode.

Current mode, 4 November 2026: User requested a return to Development. Use app/Launch Local.cmd for live source updates against http://127.0.0.1:9060/api/v1 and development PostgreSQL, with tcf-connect-local profile. Production baseline is Windows 0.6.42 / API 0.2.15 / schema 38. Further changes and packaging remain Local until another explicit deploy request; keep Production data and its HTTPS launcher separate.

Production handoff, 4 November 2026: Current public health/manifest match the deployed 0.6.42 / API 0.2.15 / schema 38. Authenticated installed Production Network Monitor UI/native discovery passed after user sign-in. Current Wi-Fi is 10.116.24.2/24 and discovery registered its single gateway; office printer HTTP endpoints .50/.101 time out from this network. Office presets require a 192.168.1.x desktop connection and Scan LAN; Production HPE needs its own initial connection. Do not claim office supplies/scanner/HPE inventory were verified by this Wi-Fi test. No new source/build/deploy/hardware restart; report output/production-0.6.42/deployment-report.json. Production reopened normally for testing; further work remains Local until another deploy request.

Production release, 3 November 2026: User explicitly requested build/deploy. Windows 0.6.42 / API 0.2.15 / PostgreSQL schema 38 / SQLite 9 are now Production; migrations 31–38 applied and all 134 API source/package/SDK-patch files match verified Local. Windows 648 and API 980 tests passed, along with signed full-archive/public-download/bootstrap checks, actual automatic upgrade 0.6.30→0.6.42, and installed Production startup/rendering/HTTPS. Verified before/after backups: /var/backups/tcf-connect/20261103T103546Z and /var/backups/tcf-connect/20261103T104143Z. Known operational limit: VPS native scanner reads time out for both offices, so central Attendance is unavailable until network routing/NAT/VPN is fixed; no TCG fallback. Production keeps its 201 profiles; Local snapshots, Network Monitor records and encrypted HPE sessions were not copied. No real hardware reboot/email/mailbox operation was tested. Evidence output/production-0.6.42/. Further changes stay Local until another deploy instruction; retain ProgramData localhost and explicit HTTPS Production launcher.

Local-only neon follow-up, 3 November 2026: Windows 0.6.42 replaces Network Monitor summary cards with small All devices / green Online / red Offline text below the graph. Totals remain inventory-wide under filters and count confirmed faults as Offline. Network-only tokens brighten the blue surfaces and cyan/violet/type lighting while preserving red-only-fault device borders, compact expansion and the continuous graph. API 0.2.15/schema 38/SQLite 9 remain unchanged. Build/install Local only and reopen source Launch Local.cmd after verification.

Local-only compact cards, 3 November 2026: Windows 0.6.41 initially shows only each Network Monitor device's photo, type, name and top-right status. One native-button click expands only that device to show its full configuration and actions; clicking again collapses it. Bell links expand the target, while ordinary subsequent visits reset to compact. The latest user instruction replaces the older requirement to grow all cards to the expanded card's height. No API/schema changes; preserve the continuous graph and use source Local after verification.

Local-only graph follow-up, 3 November 2026: Windows 0.6.40 makes the Network Monitor trace scroll continuously on an animation clock, with real samples buffered ten seconds, a fixed five-minute window and truthful outage gaps. Snapshot identity sharing, pre-paint card measurement and stable scroll anchoring avoid repeated page layout on new signal samples. Honour reduced motion/visibility. API remains 0.2.15/schema 38; SQLite 9. Keep packaging Local only and reopen source Local after verification.

Local-only HPE follow-up, 3 November 2026: 0.6.39 / API 0.2.15 / schema 38 / SQLite 9 adds HPE device import/details and confirmed restart with trusted IT access, current provider permissions, identity/IP/version checks, audit and cooldown. Real native/installed reads confirm three AP22 devices, and the real Local IT profile restores encrypted HPE tokens. No hardware reboot was sent; mutation testing uses an isolated provider transport. Switch uplink .2 is outside this account's managed inventory; printer immediate front-panel interruption is still unverified. See app/docs/NETWORK-MONITOR.md. Build/install Local only and reopen source Launch Local.cmd; do not deploy Production.

Local-only follow-up, 3 November 2026: Windows 0.6.37 makes Network Monitor cards equal height, moves status chips to the top right, applies Home-style colour lighting and reserves red borders for Offline devices. A transparent blue/white/gold PNG replaces the line-art entrance to match sibling programs. API remains 0.2.13 / schema 36; SQLite 9; Production remains 0.6.30 / API 0.2.8. See app/docs/NETWORK-MONITOR.md and app/build/portal-art-prompts.md.

Latest user workflow instruction, 3 November 2026: If the target application is still running and blocks finishing a build, installation, update or verification, close that target app without asking again. Prefer Quit and preserve work where possible; if it cannot quit or still holds files, stop only that target app's processes. After finishing verification, reopen the latest application and leave it running for the user to test. In development use app/Launch Local.cmd. This supersedes the historical no-force-close rule only for a target application blocking this work; unrelated Production work and the explicit-deploy requirement remain protected.

Local-only follow-up, 3 November 2026: Windows 0.6.36 adds Bangkok Mon–Fri 08:30–17:30 Network Monitor alerts, red entrance/Offline border pulses, notification-to-device navigation and compact photo cards with distinct type colours. Reference photos/credits are bundled locally. API remains 0.2.13 / schema 36 and SQLite 9; Production remains 0.6.30 / API 0.2.8. See app/docs/NETWORK-MONITOR.md.

Local-only follow-up, 3 November 2026: Windows 0.6.35 / API 0.2.13 / schema 36 adds IT-only Network Monitor with private IPv4 inventory, configuration notes, opt-in desktop Ping/TCP monitoring, shared leased results, incident follow-up and stale-state warnings. Only verified IT can access it, without administrator/5002 bypass. SQLite remains 9; Production remains 0.6.30 / API 0.2.8. See app/docs/NETWORK-MONITOR.md.

Local-only follow-up, 27 October 2026: Windows 0.6.33 / API 0.2.11 automatically connects saved terminal/provider/SMTP settings. Time Attendance starts native polling on open and retries network failures; Workspace directory sync remains manual. Attendance Record, profile attendance, mail PDFs, Home arrivals and member clock-in status use finger scanners directly, with shared API reads and server-side visibility. Legacy WORKFORCE_SOURCE=tcg no longer selects TCG clock-ins. Leave approvals and authentication still use Workspace. Production remains Windows 0.6.30 / API 0.2.8. See app/docs/TIME-ATTENDANCE.md.

Local-only follow-up (26 Oct 2026): Windows 0.6.32 / API 0.2.10 adds the HR
Time Attendance module with native ZK terminal reads, raw-scan deduplication,
automatic polling, date/ID filtering and full filtered CSV export. The default
terminal is 192.168.1.163:4370; Comm Keys are kept in memory. Desktop SQLite
advances to migration 8; API schema stays 30. App control recognises
time-attendance. API_VERSION in tcf-asset/api/src/config.ts must match the API
package version. The Local installer is updated; Production stays Windows
0.6.30 / API 0.2.8. Use app/Launch Local.cmd for live source updates. See
app/docs/TIME-ATTENDANCE.md for the integration and validation details.

Local-only follow-up (25 Oct 2026): Windows 0.6.31 / API 0.2.9 clears THAI DATA's
must-change-password flag after a random or manual email password reset, so
@tokyoconsultingfirmthailand.com employees can keep using the replacement password.
Policy-clear failures retain the successful password handover with an explicit
warning. New-mailbox creation keeps its existing first-sign-in policy. Schema
remains 30; Production remains Windows 0.6.30 / API 0.2.8 until an explicit deploy.

Current user instruction (25 Oct 2026, after the 0.6.30 deployment): Back in development mode. Use app/Launch Local.cmd for live source updates against http://127.0.0.1:9060/api/v1, the development PostgreSQL database and the isolated tcf-connect-local profile. Subsequent changes and packaging stay local until another explicit deploy request. Preserve any open Production work.

Production update (25 Oct 2026): TCF Connect 0.6.30 is published as a signed automatic Windows update at https://kpconnext.com/api/v1/client-updates/. API 0.2.8/schema 30 remains unchanged: all 117 deployed source/package files match the tested local API, so no API restart or migration was needed. Desktop tests (595), API tests (929), type checks, full ZIP CRC/hash, signature, full public HTTPS download, manual bootstrap hashes, and the installed Production app's startup gate/rendering/HTTPS health passed. Production was installed on this workstation while the app was closed. Backups: `/var/backups/tcf-connect/20261025T064044Z` before and `/var/backups/tcf-connect/20261025T064423Z` after. Evidence is under `output/production-0.6.30/`. Further changes stay local until a new explicit deploy instruction; retain this workstation's localhost ProgramData configuration.

Extraction (25 Oct 2026, now deployed as TCF Connect 0.6.30): TCF Connect no longer includes My Sign in, its browser bridge, IPC, prompts, or extension resources. ByPass 1.0.0 is an independent project at C:/Users/sakna/Desktop/ByPass, installed separately with profile `%APPDATA%/bypass` and bridge port 39419. ByPass can import old encrypted vaults on the same Windows account after verifying the old PIN and re-encrypting with a new PIN; original data and historical TCF database migrations are retained. The original changed source is backed up under output/bypass-extraction-backup-20261025. This deploy publishes only TCF Connect; ByPass remains a separate local installation.

Production hotfix (22 Oct 2026): Windows 0.6.29 is published as a signed automatic update. API remains 0.2.8/schema 30. Public HTTPS signature, complete ZIP SHA-256, My Sign in CRX and API health passed. The pre-publish and post-publish backups are `/var/backups/tcf-connect/20261022T102921Z` and `/var/backups/tcf-connect/20261022T103151Z`. The installed Production app on the release workstation remained open at publish time and must update after its user exits and restarts it. AD-joined Chrome/Edge consent installation still needs a real pilot.

Local hotfix (22 Oct 2026): Windows 0.6.29 detects whether this Windows computer is joined to Active Directory before offering the self-hosted My Sign in CRX installation. Workgroup machines no longer show the automatic consent prompt or raw PowerShell error; the My Sign in page explains Load unpacked and lets users copy the bundled extension path. Domain joined Windows computers retain the consented automatic Chrome/Edge policy flow. This hotfix was subsequently published as Production 0.6.29.

Production update (22 Oct 2026): Windows 0.6.28 / API 0.2.8 / schema 30 are deployed. The signed automatic manifest, complete Windows ZIP, and My Sign in 0.3.0 CRX/update XML are public at `https://kpconnext.com/api/v1/`. The manifest signature, full public ZIP hash, CRX hash, API health/version, and installed Production package were verified. Pre-deployment and post-deployment backups are `/var/backups/tcf-connect/20261022T095016Z` and `/var/backups/tcf-connect/20261022T095400Z`. Automatic Chrome/Edge extension installation after user consent still needs a real AD-joined pilot; this development workstation is WORKGROUP.

Local-only follow-up (22 Oct 2026): Windows 0.6.28 moves My Sign in from department and program lists to the signed-in profile menu, directly above Sign out on Home and other pages. The Reset email password artwork is the supplied transparent PNG. Production remains Windows 0.6.22 / API 0.2.6 / schema 30.

Local-only follow-up (22 Oct 2026): Windows 0.6.27 removes Completed computer handover from Email Template & Signature Builder. The Employee Directory email selector is now a searchable dropdown that lists only email addresses and fills Your details after selection. A missing directory mobile remains blank for manual entry. Production remains Windows 0.6.22 / API 0.2.6 / schema 30.

Local-only follow-up (22 Oct 2026): Windows 0.6.26 / API 0.2.8 adds an
Employee Directory email selector above Your details in Email Template &
Signature Builder. Selecting a person fills name, email, department, job
title and available phone. The API sync now retains the TCG directory phone
in the existing source payload; no schema migration is needed. Production remains Windows 0.6.22 / API 0.2.6 / schema 30.

Local-only follow-up (22 Oct 2026): Windows 0.6.25 changes My Sign in
extension rollout to explicit per-Windows-user consent after the client patch.
The app writes Chrome and Edge HKCU policies only after acceptance and offers
installation later from My Sign in. The old organisation-wide auto-install
policy artifact has been removed. Production remains Windows 0.6.22 / API
0.2.6; an AD-joined pilot and public API/CRX deployment are still required.

Local-only follow-up (22 Oct 2026): Windows 0.6.24 / API 0.2.7 prepares
AD-managed automatic Chrome installation of My Sign in. A signed CRX3 and
Chrome ExtensionSettings policy are prepared locally, and the API exposes only
the public update XML and CRX under `/api/v1/browser-extensions/my-sign-in/`.
The new enterprise extension ID is accepted by the desktop bridge. The
development machine is WORKGROUP; Production remains Windows 0.6.22 / API
0.2.6. No Production deploy or Chrome policy change has been made.

Local-only follow-up (22 Oct 2026): Windows 0.6.23 moves each department's
ASSET and Announcement cards into its internal programs while keeping
cross-department asset requests in the Requests panel and announcements in
recipients' home feeds. My Sign in now shows Chrome/Edge extension installation
status per browser profile and the one-time Load unpacked path. The extension
still reconnects automatically after installation. API remains 0.2.6/schema
30; Production remains Windows 0.6.22. Only the Local installer is built.

Development mode (22 Oct 2026): Keep all subsequent code changes and packaging local until the user explicitly requests another deploy. `npm run package` builds only the Local installer. Do not build the production/server installer, server archive, or automatic update bundle as part of a local change. Test the actual Local app against the local API and development database, with the same API contract, schema, resources, and relevant behavior as Production. Report any remaining environment or data differences. ProgramData `server.json` now defaults to `http://127.0.0.1:9060/api/v1`; the Production launcher explicitly selects HTTPS and uses its separate profile. Never force-close a user app with unsaved work.

Production baseline (22 Oct 2026): Windows 0.6.22, API 0.2.6 and schema 30 are deployed. The signed automatic manifest and complete ZIP are live at `https://kpconnext.com/api/v1/client-updates/`. Home's At office count shows verifiable TCG arrivals with a stale warning when the shared directory has employees absent from TCG's attendance roster, while preserving stored scores. Pre-deployment and post-deployment backups are `/var/backups/tcf-connect/20261022T013744Z` and `/var/backups/tcf-connect/20261022T014229Z`.

Local-only follow-up (21 Oct 2026): development 0.6.22 / API 0.2.6 restyles
the IT Asset hero after the supplied reference and removes the upper-right
line icons from its metric cards. Home's ticker now shows real department
announcements plus a welcome notice only for successfully created mailboxes
whose recorded start date is today in Bangkok. A once-per-user-per-day welcome
dialog shows the directory photo when available and opens chat through Say
hello when that employee has an active TCF account. API schema remains 30;
production remains Windows 0.6.9 / API 0.2.4.

Local-only follow-up (21 Oct 2026): development 0.6.21 makes the IT Asset
hero, metric, category and collection borders 1px like Home and replaces the
old monitor/orbit drawing with a crisp transparent technology command-core
illustration. API remains 0.2.5/schema 30; production remains 0.6.9.

Local-only follow-up (21 Oct 2026): development 0.6.20 sharpens IT Asset's
green/blue/cyan/gold surfaces, removes outside glow and soft text effects,
and increases numeric and label contrast. New Employee Computers shows the
encrypted HR-created initial email password with Show/Copy controls. For an
older or post-creation request without a saved password, IT can verify the
mailbox and deliberately reset it from that request card; the replacement is
shown only for that screen session. No provider password is recovered from
history or logged. API remains 0.2.5/schema 30; production remains 0.6.9.

Local-only follow-up (21 Oct 2026): development 0.6.19 / API 0.2.5 makes
New Employee Computers and Email for New Employee read computer capacity from
IT Asset: IT-owned COMPUTER assets in `IN_STOCK`, minus active request
reservations. The old manual stock editor is removed and its API write now
returns a conflict. IT Asset uses Home's navy glass with green, blue, cyan and
gold glows. IT records the specific assigned asset during handover; the
request workflow does not link a serial number automatically. The Local
installer is prepared and installed separately from the running production
0.6.9 app. No production deploy or update package was created.

Local-only follow-up (21 Oct 2026): development release 0.6.18 asks each
account whether to enable My Sign in after its first explicit TCF Connect
sign-in. The Chrome/Edge extension 0.2.0 pairs and reconnects automatically
after it is installed, without a pairing code. Ordinary unmanaged browsers
on this WORKGROUP development machine cannot silently install an unpacked
extension; load it once through the browser's extensions page. The Local
installer uses localhost API port 9060 and browser bridge port 39418. The
installed Local app may still be 0.6.17 while running; install 0.6.18 only
after quitting it. Production and its installed app remain 0.6.9. Do not
create a production/server installer, update package, or deploy until the
user explicitly requests deployment.

Local-only follow-up (20 Oct 2026): development release 0.6.13 adds Password
Helper, a per-user local AES-256-GCM vault derived from a separate master
password, with a manually installed Chrome/Edge extension for consent-based
HTTPS login detection, save and fill. The native TCF Connect login also offers
consent-based save and fill. Generic other-Windows-app autofill is not
implemented; those credentials can be stored and copied manually.
New vaults require a four-digit PIN with at most three identical digits; a
Windows-protected device secret strengthens the encryption key. Existing long
masters remain readable and can be changed to the new PIN without losing data.
The desktop installer and signed update artifacts are prepared locally. They
have not been deployed or installed over the production 0.6.9 release.

Local-only follow-up (20 Oct 2026): development release 0.6.10 changes the
visible "General details" wording in Email for New Employee to "Detail" and
restyles IT Asset with Home's navy glass, cyan/gold edges and lighting.
The installed production release and signed public manifest remain 0.6.9;
the API remains 0.2.4/schema 30. The development workstation still points
ProgramData to localhost. The 0.6.10 installer and update ZIP are local
artifacts only until the user explicitly requests another deploy.

Production update (20 Oct 2026): Windows release 0.6.9 and API 0.2.4/schema 30
are deployed. The signed automatic manifest and complete ZIP are live at
`https://kpconnext.com/api/v1/client-updates/`; public HTTPS download,
signature, SHA-256, health and version were verified. This release includes the
IT Asset redesign (schema 29) and post-creation general details for mailboxes
without Employee Directory records (schema 30). The pre-deployment and
post-deployment backups are `/var/backups/tcf-connect/20261020T075751Z` and
`/var/backups/tcf-connect/20261020T080653Z`. Older local-only/production-version
notes below are historical. Keep the development machine's ProgramData server
setting on localhost; do not copy it to other workstations. Further source
changes again require an explicit deploy instruction.

Windows desktop shell for Tokyo Consulting Firm (Thailand). It opens onto the departments — Accounting, HR, IT, Legal, M & A — and each department holds the tools that department needs.

Password handover update (19 Oct 2026): the user requested HR-created email
passwords in New Employee Computers. Successful creation now retains the initial
password encrypted only for associated IT computer requests, readable by IT and
SYS_ADMIN through their existing guarded endpoints. Historical passwords cannot
be backfilled. This supersedes the blanket no-password-storage statements below;
general HR reads, logs and audit still exclude passwords, and mailbox creation
without a computer request continues to discard the password after handover.

Local-only follow-up (19 Oct 2026, still 0.6.8): New Employee Computers opens
on Waiting, places email/password above phone/birth date, and has no Refresh
button. The authenticated `/email-provisioning/computers/updates` long poll
wakes after committed writes and reconciles other workers every second. The
global signed-in feed updates cards and picker names, and notifies IT members
of new requests with text and their configured Requests sound. Its payload and
desktop notifications exclude passwords and personal contact details. Reconnects
preserve the cursor; each account's first snapshot is a silent baseline.
Closing the main window now hides it to the system tray, preserving feeds,
sounds and unsaved work. Reopening focuses that same window. `Quit TCF Connect`
in the tray menu exits, retaining the existing unsaved-report warning. No
Windows login autostart is added; notifications need a running app, valid
signed-in session and network. Manual installers/update instructions now tell
users to Quit from the tray first. These changes and packages remain local;
production and the previously distributed 0.6.7 desktop package are unchanged.

The IT department's New Employee Computers entry now lives inside Requests →
From Other department, alongside the existing Asset requests queue, instead of
Programs & Services. The request buttons are labelled `From Other department`
and `My request` across department pages and use the two original PNG icons
supplied on 19 Oct 2026 (building folder first, person folder second). The IT
outer badges count request types with at least one request, not individual
requests. For example, ten active computer requests make the incoming badge
`1` and the New Employee Computers badge `10`. My request follows the same
type-count rule. Inner queue badges show their individual request totals;
computer totals continue to come from the existing live feed.
The underlying module permissions and App control settings still apply.

Local-only pickup workflow (19 Oct 2026, schema 28): IT now progresses from
Waiting → In progress → Ready for pickup → Completed. The `/ready` action is
available to the picking IT employee or senior IT, records ready_by/ready_at,
and retains the stock reservation. `/fulfill` requires READY and deducts stock
once, after collection. Unable/cancellation can also release READY reservations.
The same authenticated live feed now permits HR, returning only READY pickup
names, email addresses, departments and IT owners; password, phone and birth
date remain excluded. All signed-in HR subscribers receive an English pickup
notification with their configured Requests sound and desktop notification
when hidden. Pending pickups remain visible after reconnect or first login;
per-user seen IDs avoid duplicate alerts. HR opens a read-only pickup dialog;
only IT closes requests. Production remains schema 27 / Windows 0.6.7.

Local notification badges (19 Oct 2026): both home and program headers show
the chat feed's unread message total (not unread sender count) exclusively on
the chat icon. The bell counts unread service updates plus outstanding sender
tasks/configuration reminders. Computer requests/pickups, asset request updates,
announcements and workday reminders are listed in its shared notification panel.
Acknowledging service updates never marks chats read. Acknowledgement IDs are
stored per account on this computer; notification details come from authorized
feeds. Sound muting does not stop visual updates. Live computer feeds remove
resolved items; reconnects preserve acknowledgement. Still local-only 0.6.8.

Local IT Asset redesign (19 Oct 2026, schema 29): `asset-it` is now ready by
default (explicit App control choices still win). Its owner dashboard is a
modern physical asset register with editable Computers/IT equipment categories,
asset attributes, employee custody dates/history and repair history/costs.
Registration, assignment, return and repairs use the existing stock ledger and
asset_units in atomic transactions. IT staff may manage it; auditors read only.
Existing bulk stock, request, report and approved write-off workflows remain.
Read `tcf-asset/docs/IT-ASSETS.md` before changing these flows. Production stays
schema 27 / Windows 0.6.7; all new schema and UI changes remain Local 0.6.8.

Every department's programs fall in two buckets, which is the `audience` field in the catalogue: **internal**, what the department uses for its own work, and **service**, what it opens to requests from the other departments. The department page shows them under those two headings, and a guest sees only the services.

Two programs are generated per department from `DEPARTMENTS`: **<Department> ASSET** and **<Department> Announcement**. Since 22 Oct 2026 both appear with the programs used within that department. Cross-department asset requests remain available through the Requests panel; announcements addressed to other teams remain in their home feed. The generated programs stay pinned and outside user-defined categories.

&lt;Department&gt; Announcement posts from one department to the departments it chooses, and **only Assistant Senior and above may post**. That is a rank in the TCG directory, not a role in this system, and the server is what enforces it. It lives on the TCF ASSET server beside the stores — read [`tcf-asset/docs/ANNOUNCEMENTS.md`](tcf-asset/docs/ANNOUNCEMENTS.md) before touching it. The ladder is written down three times on purpose and `app/tests/announcements.test.ts` is what stops the copies drifting.

&lt;Department&gt; ASSET is its own store, behind the TCF ASSET API in [`tcf-asset/`](tcf-asset/). Phases 5 to 10 are done — the server, sign-in, frame, Settings, stock and its ledger, cross-department requisitions, monthly counts through adjustment and period lock, and six reports with Excel/CSV/PDF export. Read [`tcf-asset/docs/REPORTS.md`](tcf-asset/docs/REPORTS.md), [`tcf-asset/docs/COUNTS.md`](tcf-asset/docs/COUNTS.md), [`tcf-asset/docs/REQUISITIONS.md`](tcf-asset/docs/REQUISITIONS.md) and [`tcf-asset/docs/STOCK.md`](tcf-asset/docs/STOCK.md) before touching it.

**The server starts itself.** Since 24 Sep 2026 a shortcut in the user's Startup folder runs `tcf-asset/Start TCF ASSET server.bat` minimized at login — the local PostgreSQL first, then the API on `127.0.0.1:9060`. Announcements, the home screen's chat list and the stores all go dark without it, which is why it is no longer something to remember. Removing it is deleting `shell:startup\TCF ASSET server.lnk`; **TCF ASSET server** on the Desktop still starts it by hand. After pulling new migrations, run `npm run db:migrate` in `tcf-asset/api` — the server will not serve a schema it has not applied.

The rest of the catalogue, as the customer set it out on 22 Sep 2026. Every department also has the two generated programs, so this is what each one has **on top of** its own Announcement and its own ASSET. `tests/departments.test.ts` asserts the whole thing — it is the one test there that checks a decision rather than a shape.

| | Internal, beyond <Department> Announcement and ASSET | Service |
| --- | --- | --- |
| **HR** | Attendance Mail Sender, Document Mail Sender, Employee Directory, Email for New Employee | nothing |
| **IT** | Document Mail Sender, Employee Directory, Email Template & Signature Builder, Configuration Reminders, New Employee Computers, Reset email password, App control | IT Issue Case Report |
| **Accounting, Legal, M & A** | nothing | nothing |

Announcements are read where they land: the home screen's Announcements strip is `GET /announcements/for-me`, and a department page shows items posted there that the reader may access. The API enforces the selected audience and display window.

HR owns the three tools IT also lists; they reach IT's page through `alsoIn: ['it']`. IT Issue Case Report is listed and not built.

**Email for New Employee** checks all domain credentials on entry, renews expired THAI DATA tokens server-side, and blocks workflow actions until all providers are ready. It is built, and it lives on the TCF ASSET server beside the announcements. It is an HR-only internal program: HR enters a new joiner, checks the address, creates the mailbox on either `@tokyoconsultingfirmthailand.com` (THAI DATA) or `@iapf-auditfirm.com` (DirectAdmin), and hands over the result. Both providers use encrypted server-side configuration maintained by IT; HR never enters or receives either credential. SYS_ADMIN is the break-glass exception. **No mailbox password is stored anywhere**: it is generated, handed over once in the answer to the run, and forgotten. Read [`tcf-asset/docs/EMAIL-PROVISIONING.md`](tcf-asset/docs/EMAIL-PROVISIONING.md) before touching it.

HR's two senders are the working tools. Both read an employee list, match each person to a file, and email it to them **one message at a time**:

- **Attendance Mail Sender** — the original, and until 0.4.0 the whole program. Matches on the **employee ID at the start of the file name**.
- **Document Mail Sender** — sends whatever is in a folder. Matches on the **person's name anywhere in the file name**, and refuses whenever two people could fit. Its list does **not** need an employee ID column. The operator types one sentence saying what is being sent.

Local development version: **0.6.8** (not deployed). New Employee Computers uses a two-column card layout, stock summaries, search/status filters, and DD-MM-YYYY birth dates. Production remains **0.6.7**. Production deployed on 19 Oct 2026: API 0.2.2, schema 27, signed mandatory startup updates. Existing clients need the one-time Update.bat bootstrap; see `tcf-asset/docs/AUTOMATIC-UPDATES.md`. Installed builds default to https://kpconnext.com/api/v1, initialize the shared directory and mail settings after sign-in, and use IT-managed encrypted central SMTP. No separate server setup script is required on a new PC. The home screen shows today's Leave count from TCG Workspace below At office; All has a blue border and matching number. Department Members uses the shared profile presence for avatar lights and today's TCG Workspace attendance below Chat (At office, Leave, No record). Read [`docs/สรุปเวอร์ชัน-0.3.0.md`](docs/สรุปเวอร์ชัน-0.3.0.md) before starting new work — it covers what Attendance Mail Sender does, what it deliberately does not do, and why. It predates the rename, so read "Attendance Mail Sender" in it as "the HR tool of that name"; everything else in it still holds.

### Adding to the shell

A department is an entry in `app/src/shared/departments.ts` and a badge in `app/src/renderer/src/assets/portal/`, mapped by `assets/departments/index.ts`. A tool is an entry in `MODULES` in the same file plus a screen in `App.tsx`. Nothing else hard-codes either list, and `tests/departments.test.ts` checks the catalogue is coherent.

A tool appears on a second department's page through `alsoIn` — `department` stays whoever owns it, and `alsoIn` is for a program two departments genuinely do their own work in. It used to be a rule rather than a judgement: every tool carried `alsoIn: ['it']` because **IT listed every program in the building**, and the test enforced it. The 22 Sep 2026 catalogue ended that — IT has its own announcement, so HR's is not on its page, and no other department's store is either. A new tool now carries `alsoIn` only if it is asked for.

A tool listed without a screen in `App.tsx` falls through to `PlannedProgramScreen`, which says plainly that it is not built and takes its words from `MODULES`. Building it is a case in that switch and `status: 'ready'` in the catalogue. Its card picture is an entry in `PROGRAM_ARTWORK` in `assets/departments/index.ts`, and a tool without one falls back to the line art `DepartmentScreen` draws. These pictures arrive as renders on a black ground: cut the ground out before saving the PNG, or the card shows a black tile. A new department also needs its ASSET artwork: drop the 4K PNG in `app/build/portal/asset-<id>.png` and run `make-portal-art.py`; the program itself is generated.

**Every page is laid out in one column: `--page-width` in `tokens.css`, which is the home screen's.** The top bar, the daily home, a department page, a program page and the employee directory all sit on it, so the left edge never moves as you walk between them. Do not give a screen its own width or percentage gutter — that is what produced four different left edges before 24 Sep 2026. A page of mostly words narrows its *content* with `--read-width` and leaves the column alone. `.page` reserves the scrollbar with `scrollbar-gutter: stable` so a page does not shift sideways when its content grows past the fold.

The home screen has no navigation menu — the brand is Home, the daily home's own link is Departments, My Requests is a panel on it — and it must fit one window with no scrolling in either direction. `tests` cannot check that; measure it in the running application.

The portal's artwork — the five badges and the globe behind the home screen — is encoded by `app/scripts/make-portal-art.py`. Replace the file in `app/build/portal/` and run that again rather than putting a PNG straight into `assets/`; the prompts each picture was generated from are in `app/build/portal-art-prompts.md` beside it.

The user writes Thai. **Reply in Thai.**

---

## Commands

### Deployment boundary (8 Oct 2026)

During development, use the local central-server simulation at `http://127.0.0.1:9060/api/v1`, with the development PostgreSQL database. Start it with `tcf-asset/Start development server.ps1`; it watches API source changes. After completing deployment on 19 Oct 2026, the user explicitly returned to LOCAL-ONLY work. This workstation's ProgramData configuration again points to http://127.0.0.1:9060/api/v1; use the Local launcher and isolated development profile. Do not deploy or modify production again without a new explicit deployment instruction. App control choices belong in that API's database, not in a client-side fallback file. Only an explicit deploy instruction moves accumulated changes to the production server. See `tcf-asset/docs/DEVELOPMENT-SERVER.md`.

The current production baseline is API 0.2.2/schema 27 with Windows release 0.6.7, deployed on 19 Oct 2026. Existing users still need to install the one-time bootstrap; publishing the release does not prove every workstation has updated. Work requested after that deployment stays in development until the user explicitly says to **deploy**. Local testing and development builds do not authorize a central-server upload or distribution to users. On a deploy instruction, include all accumulated changes, update the central server, and prepare the patch and automatic update path for the applications installed on each user's PC. Do not treat a local package or installer as a new deployed version.

All commands run from `app/`, not the repository root.

| | |
| --- | --- |
| `npm test` | The Vitest suite (447 at the time of writing). Run before any build. |
| `npm run typecheck` | Both tsconfigs. `npm run build` runs it first. |
| `npm run dev` | Live app for development. |
| `npm run package` | Full build → distributable folder **and** update package. |
| `npm run icon` | Rebuild `build/icon.ico` from `build/icon-source.png`. |

Install what `npm run package` produced:

```
release/TCF Connect/Install.bat  /silent
```

`/silent` skips the "press any key" pause — use it from a tool call, never leave a build waiting on a keypress.

---

## Rules that are not negotiable

These came from the customer and were reaffirmed during the build. They are **decisions, not unfinished work**. Do not "improve" any of them away; ask first.

- **The employee directory now uses a local SQLite database.** It is synchronized read-only from TCG Workspace; API-controlled assignments and HR-managed assignments remain separate so a sync cannot erase manual organization work. Sending history still lives in memory until its own migration is deliberately designed.
- **No automatic retry, and no "Retry All".** A failure is logged and the run moves on. Resending is one deliberate click per person.
- **TCF Workspace authentication gates the application.** Employees sign in with employee ID and password through the production `/api/auth/login` endpoint. The password is never persisted, and the JWT remains only in main-process memory until sign-out, expiry, or app exit.
- **Source PDFs are read-only.** Never rename, move, edit, delete, or copy them.
- **One email at a time.** Never parallelise the send loop. It lives in `core/email/send.ts` and is generic over the row type — both tools use that one loop, and a second copy of it is how the rule gets broken.
- **Who has been sent is per tool.** `runner.ts` keys it by `ToolId`. Somebody who has had their attendance report has not had their payslip; one shared set would silently skip them.
- **A row is identified by `employeeKey()`, never by `employeeId`.** The ID is optional — Document Mail Sender's lists often have none. `runRows`, the record of who has been sent, and every React key go through that function; a dozen rows sharing the key `''` is a dozen people sharing one outcome.
- **The email template's header and footer are off limits.** Only the body between the `▼▼▼` / `▲▲▲` markers is generated. The signature block and the navy HR bar come from the real eM Client template and must arrive untouched.
- **A new employee's mailbox password is shown once and stored nowhere.** Email for New Employee generates it, sends it to the selected provider, and hands it back in the answer to the run that created the mailbox — that is the only copy there will ever be. THAI DATA forces a change at first sign-in; DirectAdmin does not expose that flag, so its handover says to change the initial password immediately. There is no password column, no password in the audit log, and no later answer that carries one; somebody who loses it resets the mailbox. Provider credentials are different: IT manages both the expiring THAI DATA token and the permanent restricted DirectAdmin Login Key in Configuration Reminders. PostgreSQL stores only AES-256-GCM ciphertext, the server key stays in `.local/config-secrets.key`, and the API never returns or logs either secret. These rules are tested in `tcf-asset/api/test/integration/provisioning-api.test.ts`, `configuration-reminder-api.test.ts`, and `app/tests/provisioning.test.ts`.
- **Never handle the mail-server password.** It is typed into the app's Settings screen and encrypted with Windows DPAPI via Electron `safeStorage`. It must never appear in chat, a script, a test fixture, or a log.
- **Every word on screen is English.** Headings, buttons, labels, empty states, error messages, export column headers — all of them, in the shell, the HR tools and TCF ASSET alike. Thai belongs in four places only: the **emails** the tools send, the **documentation** in `docs/`, the **search aliases** in `DailyHome.tsx` (keywords nobody sees, so typing Thai still finds the program), and **data people typed themselves** — an employee's Thai name, an item's `nameTh`, a requisition's purpose. This was asked for at the start and re-stated on 21 Sep 2026, after a department page shipped with Thai headings.

---

## Layout

```
app/src/core/       Pure logic. Imports NOTHING from Electron. All of it is unit-tested.
                    matching/ + pdf/    Attendance Mail Sender's rules.
                    documents/          Document Mail Sender's rules.
                    email/ template/ report/   Shared by both tools.
app/src/shared/     Types both processes need. Thai month names and all email wording.
app/src/main/       Files, network, secrets. Everything privileged happens here.
                    database/ owns SQLite migrations and employee sync.
                    api/ owns the authenticated TCG Workspace client.
app/src/preload/    The only bridge. contextIsolation on, sandbox on.
app/src/renderer/   Screens. No file or network access at all.
                    App.tsx routes the shell; AttendanceApp.tsx routes the HR tool.
                    assets/portal/       the badges and the globe, encoded by a script.
app/templates/      The three senders' eM Client templates, profiles.json, logo PNG.
app/scripts/        Build and smoke scripts (.cjs, run under Electron or node).
docs/               Thai user documentation.
```

Aliases: `@core`, `@shared`, `@renderer`.

**Every colour comes from `theme/tokens.css`.** No CSS elsewhere holds a hex value. Two traps the dark theme set, both of which shipped broken once and were caught in a screenshot:

- `--white` is literal white, for text on navy. A card's fill is `--surface`. They were the same token on the light theme and are now opposite ends of the scale.
- **A raised thing must be lighter than what it sits on.** Primary buttons and progress fills were the *darkest* value on the light theme; carrying them over unchanged made every primary action look disabled and every progress bar read backwards.
- **A tool's surfaces are scoped, not global.** `.shell` and `.directory-page` re-point `--surface`, `--surface-2`, `--hairline` and `--border` at the portal's deeper navy and lit edge, so a tool looks like the department pages it was opened from. Anything that was `--navy-800` to mean "selected" or "raised" had to move with them — on the new card that value is no longer lighter than its ground.

**Keep `core/` free of Electron imports.** It is why the test suite runs in seconds and why the matching logic could be rewritten with confidence. If something needs `app`, `dialog`, or `safeStorage`, it belongs in `main/`.

---

## Where the reasoning already lives

Before changing any of these, read the comment at the top of the file. Each records the evidence that produced the current design, specifically so nobody retries an approach that already failed:

| File | Records |
| --- | --- |
| `app/src/core/pdf/filename.ts` | Why filenames are not parsed into fields — the field-based version failed on 100% of real files. |
| `app/src/core/documents/match.ts` | Why matching on a *name* checks both directions, and the bug that proved it — `Surasak Nakngam` took `Surasakul_Nakngam.pdf` until it did. |
| `app/src/shared/types.ts` (`employeeKey`) | Why identity falls back to the email address, and what breaks when it does not. |
| `app/src/core/employees/columns.ts` | Why `English name` outranks `Thai name`, and what the wrong order does silently. |
| `app/src/core/template/compose.ts` | Why the email uses an off-white plus a tiled pixel: eM Client's dark theme repaints what it reads as white. |
| `app/scripts/make-installer.cjs` | The Smart App Control test results, and why the stock `electron.exe` ships renamed. |
| `app/scripts/make-update.cjs` | Why the updater refuses to run unless the installed Electron version matches. |
| `app/src/shared/thai.ts` | Why the reporting month is the period's **end** date — the brief said the opposite and was overruled. |
| `app/src/main/config/store.ts` | Why the 0.4.0 rename migration copies `Local State` as well as `settings.json`, and why it runs before `whenReady`. |
| `app/src/renderer/src/state/navigation.ts` | Why leaving a tool needs no confirmation, and why the route is not in the session store. The rule itself is `openedFromDepartment` in `shared/departments.ts`: **a tool goes back to the page it was opened from, not to the department that owns it.** The route used to record the owner, and the three programs listed on two pages all sent the operator to the wrong one. |
| `app/src/shared/announcements.ts` | Why the rank ladder is written down three times, why a job title may never stand in for a rank, and why the client decides nothing. |
| `app/src/shared/provisioning.ts` | Why the address rules are written down on both sides, and the one field that shape may never grow — a password. |
| `tcf-asset/api/src/modules/provisioning/token.ts` | Where the mail provider's token comes from, and why IT's explicit encrypted-account renewal remains separate from the token used by provisioning. |
| `tcf-asset/api/src/auth/rank.ts` | Why `tcg_role` is a rank and not a role, and why an unrecognised rank is refused rather than given the benefit of the doubt. |
| `app/src/renderer/src/state/departmentTransition.ts` | Why the badge handoff is neither a store nor cleared when read, and what `<StrictMode>` does to the alternative. |
| `app/scripts/make-portal-art.py` | Why the artwork is WebP and not the PNGs it arrives as, and why the sign-in photograph is deliberately left out of it. |
| `app/src/shared/asset.ts` | Why the stores contract is a copy rather than an import, and which test stops the copy drifting. |
| `app/src/main/api/tcf-asset.ts` | Why the token stays in the main process, why the screens name a path instead of getting a method each, and what the allowlist is for. |
| `app/src/shared/homeData.ts` | Why the daily home's storage sits in `shared/` and is handed its storage rather than reaching for `localStorage` — the alternative broke the build. |
| `app/src/renderer/src/screens/DailyHome.tsx` | Why the home globe video is keyed by an SVG filter instead of `mix-blend-mode: screen`, and what to re-measure when the video is replaced. |
| `app/src/renderer/src/theme/tokens.css` (`--page-width`) | The one column every page is laid out in, and the four different left edges it replaced. A page that sets its own width is re-introducing them; narrow prose with `--read-width` instead. |
| `app/src/renderer/src/components/ChatDock.tsx` | Why the chat panel is moved off screen rather than unmounted, why `inert` is not optional, and what the dock deliberately cannot do (start a conversation — that is the department page's person list). |
| `tcf-asset/api/src/db/migrations/013_chat_reads.sql` | Why reading is a high-water mark per conversation rather than a flag per message, and why these rows are the one thing in the schema that may be UPDATEd. |
| `app/src/renderer/src/screens/HomeScreen.tsx` | Why opening a department sweeps the screen by walking out from the card rather than by a list of markers, and which layout broke the markers. |
| `app/src/renderer/src/theme/tokens.css` | Why the interface is dark, what `--white` does and does not mean now, which values are alpha rather than solid, and why the `--signin-*` block has a brighter gold that must not escape that one screen. |
| `app/src/renderer/src/screens/LoginScreen.tsx` | Which three controls in the customer's sign-in mock-up were left out, and what each would have had to lie about. |
| `app/templates/TCF-IT_Surasak.xml` | Why one sender's template is IT-branded rather than HR, how the eM Client export's frame and signature were put back together around the body markers, and what its `<accent>` element does. The original export is `template/TCF_IT_Surasak_Nakngam.xml`. |
| `app/scripts/render-logo.cjs` | Why the logo ships once per link-card colour, and why the output size is stated rather than taken from the capture. |
| `app/src/renderer/src/components/BackButton.tsx` | Why the customer's neon plate is a nine-slice rather than a background picture, and why the arrow is drawn by the app instead of cut from the labelled plate. **The button is the arrow alone — no word on it since 23 Sep 2026** — so `label` is the `aria-label` and the tooltip, not text; a control with no text still has to say where it goes. Its numbers — the slice and the cap width — are explained in `BackButton.css` and must move together. |
| `app/src/shared/sample.ts` | The worked example the dashboard shows and the downloadable workbook is written from — and why `tests/sample.test.ts` runs every example through the real matcher. |

---

## Environment gotchas

**Heredocs eat backslashes.** A quoted Bash heredoc here collapses `\\` to `\`, which has silently broken a regex (`\b` arrived as a 0x08 byte) and a generated batch file (`%LOCALAPPDATA%Programs`). Write files containing backslashes with Python byte edits or the Write tool. When generating Windows batch text from JavaScript, build the backslash as `String.fromCharCode(92)`. Verify with `cat -A` afterwards — the corruption is invisible in normal output.

**`ELECTRON_RUN_AS_NODE=1` is set in both shells.** Electron launched with it runs headless and exits. Clear it for the launch: `env -u ELECTRON_RUN_AS_NODE` in Bash, `$env:ELECTRON_RUN_AS_NODE=$null` in PowerShell. It is not persistent, so a user double-clicking the program is unaffected.

**`safeStorage` is not plain DPAPI.** It encrypts with a random AES key kept in `Local State` in the userData folder; DPAPI protects that key, not the secret. So a secret is readable only beside the `Local State` it was written next to — moving or renaming a profile without it strands every stored password. This bit once, during the 0.4.0 rename.

**The release folder gets locked by the app you just installed.** `Start-Process` without `-WorkingDirectory` leaves the running app holding `release/TCF Connect`, and the next `npm run package` fails with `EBUSY: rmdir`. Close the app first.

**Smart App Control is ENFORCED on this machine.** It blocks unsigned executables whose contents have been modified — including the icon-patched one electron-builder produces. It judges contents, not filenames, which is why the stock runtime renamed works. **Do not** suggest buying a certificate, and **do not** disable Smart App Control.

---

## Testing

Unit tests are the floor, not the ceiling. Anything user-visible gets checked against the **installed** application.

Launch it with `--remote-debugging-port=9222` and drive it over the Chrome DevTools Protocol. `window.api.importEmployees(path)` and `window.api.runMatch(folder, employees)` take paths directly, so a real match can be run end to end without touching a file dialog.

Two habits worth keeping:

- **Smoke scripts must isolate their config.** Call `app.setPath('userData', …)` — an early script wrote into the real `%APPDATA%` settings and polluted them.
- **Test the claim, don't reason about it.** Every wrong turn in this project came from concluding what Windows or a mail client would do instead of running a command and reading the output.

# Local follow-up — 3 November 2026

Network Monitor 0.6.38 / API 0.2.14 / schema 37 / SQLite 9: two sections, automatic IT monitoring, bounded first-use LAN discovery, Internet time series/download estimate, actual FUJIFILM status/CMYK/paper readings and stronger Offline red glow. HPE inventory/restart is still blocked by rejected HPE credentials; printer immediate front-panel stop has no verified supported operation yet. See app/docs/NETWORK-MONITOR.md. Keep subsequent work Local; do not claim these two action integrations are complete and do not run hardware reboot/stop as a development test.

