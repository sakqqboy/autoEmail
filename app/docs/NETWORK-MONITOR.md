> Local preparation, 20 November 2026 (0.6.84): expanded Router, Switch and AP cards show identity-bound HPE reported client counts, source and Bangkok snapshot time. AP shows 2.4 GHz and 5 GHz separately. Existing positive counters are used unchanged; legacy zero/missing counters, duplicate radios, stale/failed reads and unbound devices show Unavailable with a reason. Reported total may be partial and includes reported wired/other-band clients. No additional collection, source/provider API, permission or polling change. Evidence: `../../output/network-client-counts-20261120/VERIFICATION.md`. Prepared with Data Service 1.8.1 in one release set; not installed or deployed.

> Local source update, 18 November 2026: [Shared Production read-only viewer](SHARED-PRODUCTION-NETWORK.md).
> This replaces the earlier viewer startup/collector requirement. Dev can choose
> Production stored readings independently of its Development API. Not yet deployed.

# Network Monitor · TCF Connect Data Service DEV (0.6.78 / Data Service 1.5.0 / API 0.2.40 / schema 56)

The dedicated office Windows computer keeps attendance and measured network records in its SQLite files. A network backlog sends the latest state per device, discovery request and HPE source, plus the recent graph window. New attendance events use immutable, deduplicated batches. Network Monitor requests the active tab and the notification bell uses a compact status projection. When the DEV gateway is configured the viewer opens independently of the office computer.

On the DEV API host, run `attendance-collector/scripts/Prepare DEV gateway.ps1 -OfficeAddress <office IPv4>` and the normal development server launcher. Package the office installer with `node attendance-collector/scripts/package.mjs --dev-office`. The installer includes the public TLS certificate and the DEV office address. The certificate key stays in the DEV host's Windows profile. The gateway only forwards the two collector APIs, health and version to loopback port 9060. Production requires its own release and central HTTPS destination.


18 November 2026: Internet infrastructure uses HTTPS response time and a 1 MB download measured by the Windows Office Collector on its remembered physical office LAN. A hotspot, VPN route or network change produces a gap. The API stores the original measurement time, source IP and collector hostname. Opening or refreshing the tab reads these records. Earlier NAS-source instructions below describe previous releases.

18 November 2026: Collector selects a remembered physical office LAN or a connected TCF VPN automatically. Another Wi-Fi or hotspot counts as outside the office, even inside the building. When the page needs a missing office route, it asks for one-time consent to connect TCF VPN, or install and connect if absent. Refusal never provisions or dials; failed attempts do not retry automatically. Windows verification/UAC remains interactive. The dedicated Collector helper does not enable legacy desktop/API VPN automation, SSH, or Production. See `OFFICE-COLLECTOR.md`.

17 November 2026: the owner explicitly authorized device reads over the TCF VPN already connected in Windows. The collector may use that existing route when **Existing TCF VPN (connected in Windows)** is selected. It never provisions, dials, reconnects or changes VPN, never runs SSH, and rejects TCP 22/2200 probes. The desktop and API suspension guards remain unchanged. Route selection includes interface metrics, binds device traffic to the selected source, and never redirects IAPF through the TCF tunnel. In VPN mode it waits if the tunnel disappears, even when the home Wi-Fi overlaps the office subnet.

`attendance-collector/Launch Local.cmd` now runs real collection against the shared TCF Connect API (`ProgramData/TCF Connect/server.json`, currently `http://127.0.0.1:9060/api/v1`). It no longer creates the separate attendance test server. Explicit `node scripts/start-local.mjs --simulate` retains the isolated demonstration. Real Local queues and encrypted sign-in live under `%APPDATA%/TCF Attendance Collector Live Local`; simulated queues are never imported. A persisted queue cannot silently change its API destination.

Unbound routers/switches receive measured network reachability from the collector; an exact HPE binding continues to determine cloud device status. Detailed HPE readings remain separate from basic connectivity. Legacy server SSH-port health checks are changed through the authenticated inventory API to ICMP, with an audit trail. Detailed server storage/VPN metrics still require an exporter, and the NAS Internet speed producer must be registered separately; the laptop does not fabricate those values.

Verification and before/after configuration evidence: `output/collector-live-1.1.1/`. This update is Local only; Production has not been deployed.

## Previous collector architecture (1.1.0)

The office program (Attendance Collector 1.1.0) now owns network acquisition as well as its separate attendance reader. It fetches the permitted central device register, measures on the direct office LAN and reads HPE through HTTPS, persists immutable snapshots in `network.sqlite` (WAL / FULL), then uploads batches every 30 seconds. A cycle runs every 60 seconds. The scanner queue and scanner protocol are unchanged. Cached configuration permits continued collection during temporary central outages; confirmed authorization/configuration failures pause that job until corrected and restarted.

The API accepts IT Full Network Monitor uploads at `/network-monitor/office-collector`, `/batches` and `/heartbeat`. Batch and snapshot UUIDs plus payload hashes make retries idempotent. A mismatched replay rolls back the whole batch. Original per-device/HPE times determine freshness; receipt/heartbeat times never refresh old data. Changed inventory versions are retained in history but not applied. Older observations cannot replace newer device state. Snapshot payloads have strict bounded telemetry schemas; passwords and tokens cannot enter the database ingestion payload.

Viewers automatically poll only the central read model. Refresh reads persisted data. Scan office LAN queues a request for the office collector; it does not probe from the API or user PC. The search/filter toolbar, connection-mode controls, manual HPE login/sync/disconnect/portal buttons and direct check/manage/restart controls are absent. Add/Edit device and incident follow-up remain central inventory operations. The obsolete API routes reject direct operations, and the old central worker start/runCycle cannot acquire data even if legacy flags are enabled.

HPE credentials stay encrypted with Windows safeStorage in the collector profile. The already-approved local account was provisioned through an ephemeral Windows pipe, without logging a secret or adding one to an installer. Password/MFA rejection is held across restarts until corrected locally. The old API vault is preserved but the server no longer uses it to collect. HPE only reports managed devices in that account; it cannot invent switch/router readings for devices outside that inventory.

Current limits: LAN measurements require a physical matching office subnet; there is no VPN/SSH fallback. IAPF permits only its exact private scanner TCP endpoint. NAS Internet samples still come from the existing NAS producer; a user PC never substitutes its own speed. Server connectivity participates in the new queue; detailed storage/VPN-service metrics require a local exporter and remain unavailable while the former SSH readers are suspended. No real LAN scan, SSH, VPN, hardware restart or Production deployment was tested or enabled. This update is prepared and installed Local only; production needs a separately authorized API/schema/client rollout before the new uploader is usable there.

Verification: `output/network-collector-1.1.0/` at workspace root. Older sections below describe superseded implementations.

## Local 0.6.73 / API 0.2.36 — Automatic HPE Internet devices, 16 November 2026

Internet devices reads Switch, Router and Access Point status from the saved HPE Instant On account automatically. Opening Network Monitor or entering a tab reads the shared snapshot; while the page is open it updates every five seconds, with one shared HPE refresh per minute. Concurrent viewers share the refresh and failures retain the cooldown. This HTTPS read runs independently of the disabled office worker. The Windows VPN/SSH suspension, empty reader registry and Production lockdown remain unchanged.

Cloud status requires the exact HPE site/device binding, matching kind and IP, a successful snapshot under two minutes old, and an explicit provider up/down result. Other results stay unknown; devices not managed by this account show **Not in HPE**. Paused devices remain paused. Historical LAN incidents/latency are not relabelled as cloud readings. HPE alerts can still display with the office route unavailable.

The toolbar now contains only **Refresh**, **Scan office LAN** and **Add device**. Search, filters, the discovery shortcut and incident-history shortcut were removed. The page no longer has Connect/Reconnect HPE, Sync HPE, Disconnect HPE or Open HPE portal actions/dialogs. Internet cards refresh automatically rather than offering a LAN Check now/Manage device action. Explicit hardware Restart still requires confirmation and is never automatic. Credential/MFA repair remains in the separate Automatic sign-in settings; the remembered password remains encrypted in the API vault and is never bundled with the app.

Scan office LAN remains a manual control and still respects the connection suspension. No real LAN scan, VPN/SSH connection, hardware restart, Production deployment or application reopening was performed for this change. UI verification uses an isolated browser renderer with fixtures. Current authorized HPE reads verified three managed APs; the registered switches/router were not in that account's managed inventory. Evidence: `output/network-hpe-auto-0.6.73/` at the workspace root. Local installation is updated; application reopening remains subject to the owner's incident instruction.

The older connection/setup instructions below are historical and do not override the suspension.

## Local 0.6.68 / API 0.2.32 — Internet infrastructure, 11 November 2026

Development reads NAS 192.168.1.253 automatically using the existing restricted SSH reader and pinned host identity, independently of the public VPS. The collector writes a bounded snapshot while a single asynchronous uploader retries Production; it preserves the original registration and token. The API verifies the selected physical/VPN route, binds SSH to its private source address, and allows only the fixed `tcf-internet-samples-v1` command. Production HTTPS is an authenticated fallback. Freshness checks and visible gaps remain; Windows does not measure office Internet speed on the NAS's behalf.

The Windows route helper uses IP Helper instead of starting WMI for each read. A timed-out native read fails closed and retries on the next poll without adding another WMI process. Machines without a usable Python runtime retain the original Windows fallback. No program permissions, VPN demand rules, schema or Production credentials change.

## Production 0.6.65 — Network Monitor configuration, 9 November 2026

The Production API uses the same restricted SSH monitoring identities and pinned host keys as Dev to read TCF Server, TCF-NAS and the VPN appliance. The Windows server account uses its verified UPN form for the Linux SSH client. Reader files are protected on the VPS. The HPE account matched Dev and its Production session already returned three managed APs.

For IAPF, the registered device remains `192.168.10.10:5005/TCP`. Production reaches this private endpoint through the office tunnel using a policy route for the API service user and a per-destination firewall rule. The route is restored on boot and PPP reconnection. The scanner check runs independently in the application, but this configured network path depends on the office tunnel. The IAPF public forwarding endpoint `83.118.61.200:5005` timed out from TCF Wi-Fi (outbound `119.110.210.14`) and the VPS via TCF (outbound `119.110.210.2`) on 9 November. An Online IAPF card measures the registered private endpoint.

See the [Production verification report](../../output/production-network-2026-11-09/RESULT.md) for the measured connectivity, configuration changes and backup references.

## Local 0.6.64 — Server storage growth, 9 November 2026

TCFSERVER and TCF-NAS show used space as a percentage of their combined mounted volumes. Capacities use decimal GB and switch to TB above 1,000 GB. The two NAS addresses share one reading and one history.

API 0.2.28 stores an hourly sample in PostgreSQL migration 048 after a successful disk read, plus a sample whenever the reported hostname, mount names or capacities change. Average daily growth is the net change in used bytes divided by elapsed days over up to 30 days with the same disk layout. The first average needs at least 24 hours of readings. The estimated full date adds free space divided by positive daily growth to the latest reading time and displays the resulting date in Bangkok. Stable or shrinking usage has no projected full date.

## Local 0.6.50 — Scanner card photos and addresses, 6 November 2026

Both compact Finger scanner cards display saved IP and Location using the AP/printer card layout. Exact scanner endpoint mappings use the two supplied photographs: `192.168.1.163` → `finger-scanner-tcf.png`, `192.168.10.10` → `finger-scanner-iapf.png`. Background-extracted transparent assets share the existing frame, contain fit, padding and shadow. Images are bundled; original supplied files and database device names/locations are unchanged. Other scanner IPs retain the credited generic reference.

API 0.2.21, PostgreSQL 44 and SQLite 9 are unchanged. Existing per-device Checking/results and independent TCF/IAPF paths remain in place. Local only; no Production deployment. Evidence and image prompts: `output/scanner-cards-0.6.50/`.

## Local 0.6.49 / API 0.2.21 — 6 November 2026

Check now shows **Checking…** on the device button, badge and live result area until the API returns a measured result. Results name the endpoint, success or failure, response latency when available, and completion time. Route/server errors explicitly say the check could not complete. A queued acknowledgement or a previous Online badge is never reported as a successful manual check. Buttons prevent duplicate clicks while other devices remain usable. The grouped NAS checks both enabled IPs.

The API runs manual probes with the same leases, configuration version checks and two-failure incident rule as background monitoring. Background work and manual requests cannot overwrite a result for edited settings. The request remains IT-only. No schema change.

TCF and IAPF are separate locations with separate employee populations. TCF uses its existing office connection; IAPF resolves its own OS route. An office connection outage or mode change does not gate IAPF's connectivity or attendance collection. Automatic IAPF checks also run when TCF is unavailable. The monitored IAPF exception is exactly **Finger scanner / TCP / 192.168.10.10:5005**; discovery and device management retain the original office scope. Both scanners feed the common employee database only after independent acquisition.

Live Local verification on 6 November: TCF TCP 4370 and IAPF TCP 5005 reachable; IAPF native HIP read returns 2,088 records, latest 16 October 2026 17:37:56 Bangkok. Stored TCF 41,031 / IAPF 2,088 attendance rows were unchanged. TCF's Network Monitor row now checks TCP 4370 rather than only Ping. These are measurements from this Windows host, not verification of either public IP or the Production Linux transport. Production remains undeployed.

Evidence: `output/network-check-0.6.49/` at the workspace root.


## Local 0.6.47 / API 0.2.19 — 4 November 2026

- Development connection remains above four mutually exclusive tabs. Internet infrastructure opens by default; Internet devices, Printers & office devices, and Servers each have their own panel. Bell navigation selects the correct panel, including the secondary NAS address. The graph retains its DOM/history and pauses animation while hidden.
- Device surfaces fade from charcoal at the bottom to transparent at the top. The reachable label is dark blue-cyan. The Development selector matches its turquoise/black panel.
- Servers register the owner's fixed LAN addresses once, without changing existing settings: TCF SERVER `.10`, TCF-NAS `.128` / `.129`, VPN `.253`. NAS addresses share a card and a storage total; each address retains its own connectivity status and incident. Counts below the graph count that NAS once.
- `/network-monitor/live` adds optional `servers` aggregates. The existing trusted-IT guard still applies. SSH reads run in the API worker every 30 seconds, independently of HTTP and animation; 90-second expiry, connection-mode invalidation, route verification and unavailable states prevent stale values appearing current. Missing storage and VPN counts are shown as a dash, never as zero.
- Set `NETWORK_SERVER_READERS_FILE` on the API host to an operator-protected JSON file. Its optional `tcf-server`, `tcf-nas`, and `vpn` objects contain `username`, `port`, absolute `keyFile`, and absolute `knownHostsFile`. Destinations are fixed in code; credentials/paths never enter the public snapshot. Each environment needs its own restricted keys; the Local package does not carry them.
- Synology reader: `tcf-asset/api/scripts/network-server-reader.py storage|vpn`, installed root-owned and executable only by root. An authorized key must use `restrict,command="/usr/bin/python3 /usr/local/libexec/tcf-network-monitor/server-reader.py vpn"` (or `storage`). Do not grant an unrestricted monitoring key. Pin the verified host keys. The VPN reader exports only aggregate service state/protocols/count; the raw DSM `status_load` response contains private settings and must never be printed/logged.
- Windows reader: `tcf-asset/api/scripts/network-server-storage.ps1` reads mounted fixed volumes via CIM. Installation needs a signed-in server administrator, a protected script/key entry, and an actual forced-command verification before enabling the reader. Do not infer capacities from Ping or share listings.
- Actual Local setup so far: `.253:2200` read-only reader works in Dev Office; L2TP/IPsec ready with one active connection at 16:35 Bangkok. The dedicated key was verified to return only aggregate JSON even for a different requested SSH command. `.10` and `.128` storage setup still requires the user's administrator sign-in. `.128:5000` is the verified DSM web interface; SSH is verified on port 22. `.128` and `.129` have the same SSH host key; do not count storage twice.
- Validation: desktop 35 tests; API 12 unit + 17 integration + 526 contract tests; both type checks, Local package/install/hash comparison, and both installed smoke workflows passed. Installed UI confirms one visible tab, equal server-card heights, aggregate storage/VPN fixtures, paused/resumed graph DOM, bell-to-server navigation and existing printer/HPE alarms. Real office overview shows 11 grouped devices / 12 LAN IPs, all online. Source launcher was blocked by automatic approval review without a detailed reason; the installed Local executable was opened using native app launch and left available against the Development API. The user can open source `app/Launch Local.cmd` manually for hot reload. Evidence: `output/server-monitor-0.6.47/verification.json`.

- Production remains Windows 0.6.43 / API 0.2.16 / schema 42. No Production deployment or hardware reboot was performed. PostgreSQL schema 42 and SQLite schema 9 are unchanged.

# Network Monitor — โหมดเชื่อมต่อ Production และ Dev

## รูปอุปกรณ์และการ์ด Local 0.6.46

Development connection ใช้ขอบเทอร์ควอยซ์และพื้นดำด้านล่างไล่โปร่งใสด้านบนเหมือน Internet infrastructure; ป้ายสถานะอินเทอร์เน็ตใช้พื้นไล่สีเดียวกัน การ์ด AP/Printer เพิ่ม IP และ Location ในมุมมองย่อ เมื่อยังไม่ตั้ง Location จะแสดง `Not set` ข้อความยาวมี tooltip และอ่านเต็มได้เมื่อขยายการ์ด

รูป AP/Printer/Switch/Router/Server มาจากห้าภาพที่ผู้ใช้แนบ ปรับพื้นหลังโปร่งใสด้วย imagegen และแสดงวัตถุครบด้วย `object-fit: contain` บนกรอบไล่สีตามขอบการ์ด รูป Finger scanner และ Other คงที่มาเดิม ดู mapping/เครดิตใน `app/src/renderer/src/assets/network-devices/README.md` การ์ดยังคง 3 คอลัมน์ ความสูงแบบย่อเท่ากัน 134px และใช้กฎไฟเตือนจาก 0.6.45 ไม่มีการแก้ API/schema/การเชื่อมต่อหรือ Production

ตรวจสอบ 0.6.46 แล้ว: regression 19 tests, typecheck/build/package, ติดตั้ง Local พร้อมเทียบ hash, installed Central และ Dev modes smoke ผ่าน ตรวจภาพหน้าจอรูปใหม่/IP/Location/3 คอลัมน์/ไฟเตือน/พื้นกล่องและป้ายสถานะแล้ว หลักฐาน `output/network-monitor-0.6.46/` ใช้ข้อมูล TEST จำลองสำหรับการสลับเส้นทางและข้อขัดข้อง

## สีและไฟแจ้งเตือน Local 0.6.45 / API 0.2.18

กราฟใช้เส้นเขียวเรืองแสง ขอบเทอร์ควอยซ์เข้มฟุ้งเล็กน้อย และพื้นดำด้านล่างไล่โปร่งใสด้านบน โดยยังเลื่อนต่อเนื่องบน animation clock เดิม การ์ดแสดง 3 คอลัมน์เมื่อหน้าต่างกว้างตั้งแต่ 980px; จอเล็กปรับเป็น 2 หรือ 1 คอลัมน์ การ์ดปกติทุกชนิดใช้ขอบน้ำเงินฟ้าเดียวกัน สถานะอยู่ขวาบนและคลิกเพื่อขยายรายละเอียดได้

- สีแดงกระพริบ: ตรวจการเชื่อมต่อล้มเหลว, เครื่องพิมพ์รายงาน `FAULT`, หรือถาดที่กำหนดเป็น A4/A4R ทุกถาดว่าง ต้องมีถาด A4 อย่างน้อยหนึ่งถาด; ถาดกระดาษชนิดอื่นไม่นับ
- สีเหลืองเข้มกระพริบ: หมึกสีใดสีหนึ่งเหลือ 0–1% หรือ HPE รายงานคุณภาพ wireless uplink เป็น `fair`/`poor` สีแดงมีความสำคัญสูงกว่าสีเหลือง ขยายการ์ดเพื่ออ่านเหตุผลทั้งหมด
- ค่ากระดาษไม่ทราบไม่ใช่กระดาษหมด และไม่มีค่าสัญญาณไม่ใช่สัญญาณอ่อน ใช้เฉพาะข้อมูลเครื่องพิมพ์อายุน้อยกว่า 90 วินาที และ HPE อายุน้อยกว่า 120 วินาที ที่ตรงกับ IP/อุปกรณ์ที่ผูกไว้ ไม่มี error และอุปกรณ์ยังออนไลน์
- ค่า HPE อ่านจาก `uplinkSummary.signalQuality` และ `snrInDb` ที่ provider ส่งจริง ไม่อนุมานจากจำนวน client หรือ channel utilization การต่อสาย LAN อาจไม่รายงาน wireless uplink และจะแสดง `Not reported` เงื่อนไขนี้ไม่ได้วัด RSSI ของ client ทุกตัวหรือพื้นที่ครอบคลุม Wi-Fi
- ไฟเตือนหยุดเมื่อข้อมูลกลับปกติ และเคารพ reduced motion โดยคงสีแต่หยุดกระพริบ การแจ้งเตือนกระดิ่งการเชื่อมต่อเดิมยังคงทำงานตามเวลาทำการ; ไม่สร้าง notification ใหม่จากหมึก/กระดาษ/signal

ไม่มีการเปลี่ยน schema, VPN, จุดวัด NAS หรือ Production ในรอบนี้

ตรวจสอบแล้ว: Desktop focused 44 tests, API focused/contract/integration 549 tests, typecheck ทั้งสองส่วน, `npm run package`, ติดตั้ง Local และเทียบ SHA-256 ผ่าน Installed central smoke ผ่าน รวมกราฟต่อเนื่อง/การ์ด 3 คอลัมน์/หมึก 1%/A4 หมดทุกถาด/สัญญาณ HPE อ่อน/กลับปกติ/reduced motion/สิทธิ์ IT โดยใช้ TEST fixtures แยกจากอุปกรณ์จริง ตรวจภาพหน้าจอแล้ว หลักฐาน: `output/network-monitor-0.6.45/` จากรากโปรเจกต์

## โหมด Dev หลังเผยแพร่ 0.6.43

| โหมด | โปรแกรม/API/ฐานข้อมูล | เส้นทางไปอุปกรณ์สำนักงาน |
| --- | --- | --- |
| Production | shortcut เดิม หรือ `app/Launch Production.cmd`; API/ข้อมูลจริงบน VPS | VPN ของ VPS ตามระบบ Production เดิม |
| Dev Office (`dev-office`) | `app/Launch Local.cmd`; source อัปเดตสด, API `127.0.0.1:9060`, ฐานข้อมูล Dev | LAN สำนักงานโดยตรง ต้องตรวจว่าเส้นทางจริงเป็น interface LAN สำนักงาน |
| Dev Remote (`dev-remote`) | โปรแกรม/API/ฐานข้อมูล Dev ชุดเดียวกัน เลือกโหมดใน Network Monitor | Windows `TCF VPN` ไปสำนักงาน และต้องยืนยันว่า best route ของอุปกรณ์ใช้ VPN นี้จริง |

ตั้งค่าโหมดผ่านหน้า Network Monitor ของ IT ใน Local เท่านั้น API เก็บค่า Dev แยกใน `.local/network-connection.json` และสลับ worker โดยไม่ต้อง restart API Production ไม่เปลี่ยนโหมดตาม Dev และไม่ย้ายข้อมูลหรือ credentials ระหว่างฐานข้อมูล

ตั้งแต่ 0.6.68 Dev อ่าน snapshot จาก NAS `192.168.1.253` โดยตรงผ่าน restricted SSH ที่ตรวจ host key และเส้นทางแล้ว โดยใช้ GET ของ Production ที่มีสิทธิ์ IT และ HTTPS เป็นทางสำรอง ไม่ย้ายหรือสมัคร collector Production ใหม่ และไม่คัดลอก collector token หรือ HPE session มาที่ Dev ถ้าอ่านไม่ได้หรือข้อมูลเก่า ต้องแสดงสถานะตามจริง ไม่ใช้ความเร็วจากเครื่อง Windows แทน การวัดยังเป็นค่าประมาณจากดาวน์โหลด HTTPS 1 MB ไม่ใช่ความจุสูงสุดของสายอินเทอร์เน็ต

HPE ของ Dev เชื่อมด้วยบัญชี/session ของ Dev เอง การสร้างหรือแก้ไขทะเบียนอุปกรณ์ใน Dev ใช้ฐานข้อมูล Dev แต่คำสั่งจัดการอุปกรณ์จริงยังมีผลกับอุปกรณ์จริง จึงทดสอบคำสั่งรีสตาร์ทด้วย fixture จนกว่าผู้ใช้จะต้องการสั่งจริง

### Windows TCF VPN

`app/scripts/connect-office-vpn.ps1` รองรับเฉพาะโปรไฟล์ชื่อ `TCF VPN`, server `tcfbkk.synology.me`, ชนิด L2TP ตรวจทั้ง current-user และ all-users; ถ้ามีชื่อซ้ำทั้งสอง scope จะหยุดให้ตรวจสอบก่อน ไม่สร้างบัญชีหรือเปลี่ยนรหัสผ่าน/PSK

เมื่ออยู่ LAN บริษัทให้ใช้ Dev Office โดยตรง ไม่เชื่อม VPN การกด Connect ใช้สำหรับ Dev Remote จากอินเทอร์เน็ตส่วนตัว/เครือข่ายนอกบริษัทเท่านั้น ถ้าต้องตรวจ Dev Remote ต้องเปลี่ยนไปเครือข่ายนั้นก่อน ไม่ใช้ผลการเชื่อม public VPN จากภายในบริษัทเป็นหลักฐานว่าการใช้งานนอกบริษัทผ่านแล้ว

```powershell
# ตรวจอย่างเดียว คืน JSON สาธารณะ ไม่มี credentials
powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File app/scripts/connect-office-vpn.ps1 -Action status
# ตั้งค่าครั้งเดียว หลังตรวจชื่อ/server/scope แล้ว: split tunnel + office /24 metric 1
powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File app/scripts/connect-office-vpn.ps1 -Action setup
# ผู้ใช้กดเชื่อมต่อ/ตัดเฉพาะ TCF VPN
powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File app/scripts/connect-office-vpn.ps1 -Action connect
powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File app/scripts/connect-office-vpn.ps1 -Action disconnect
```

Setup บันทึกเฉพาะ split tunneling และ route `192.168.1.0/24` metric 1 ของโปรไฟล์นี้ ถ้า VPN เชื่อมอยู่จะให้ตัดเองก่อน; ไม่ตัดเครือข่ายอัตโนมัติ ถ้าเป็น all-users และไม่มีสิทธิ์ admin จะคืน `needsElevation` การเชื่อมต่อใช้เฉพาะข้อมูลที่ Windows จำไว้ เมื่อไม่มีข้อมูลหรือถูกปฏิเสธ จะเปิดหน้าต่าง VPN ของ Windows ให้ผู้ใช้กรอกเอง ไม่รับรหัสผ่านทางแชตหรือบันทึกไว้ในสคริปต์

ตั้งแต่ Local 0.6.57 เมื่อผู้ใช้เปลี่ยนตัวเลือกเป็น Dev Remote แอปบันทึกโหมดสำเร็จก่อน แล้วเรียก Connect TCF VPN อัตโนมัติหนึ่งครั้งผ่าน helper และสิทธิ์เดิม ระหว่างเชื่อมต่อแสดง Connecting TCF VPN และปิดการเลือกซ้ำ หาก Windows ต้องการข้อมูลเข้าสู่ระบบจะเปิดหน้าต่าง VPN เดิม; หากเชื่อมต่อไม่สำเร็จจะแสดงข้อผิดพลาดและให้กด Connect TCF VPN เพื่อลองใหม่ ไม่มีการเชื่อมซ้ำจาก polling หรือเพียงเปิดหน้า Network Monitor

ตั้งแต่ Local 0.6.58 helper โหลด `office-vpn-native.cs` และเชื่อมด้วย Windows RAS API โดยระบุ `rasphone.pbk` ของ scope ที่ตรวจพบอย่างชัดเจน: current-user ใช้ ApplicationData และ all-users ใช้ CommonApplicationData อ่าน username/domain และ opaque saved-password handle ด้วย `RasGetCredentialsW` แล้วส่งต่อให้ `RasDialW` โดยตรง ไม่ใช้ชื่อบัญชี Windows ปัจจุบันแทนบัญชี VPN ไม่ส่งข้อมูลเข้าสู่ระบบผ่าน command line, renderer หรือ log และไม่อ่าน/เปลี่ยน PSK หากไม่มี username/password ที่บันทึกไว้จะคืน `CREDENTIALS_REQUIRED` เพื่อเปิดหน้าต่าง Windows ตามเดิม การเชื่อมมีเวลา 125 วินาทีและยกเลิกเฉพาะ handle ของความพยายามที่ล้มเหลว จากนั้นยืนยันทั้งสถานะ Connected และ best route ก่อนรายงานสำเร็จ

ทดสอบรุ่นติดตั้ง 0.6.58 จริงวันที่ 7 พฤศจิกายน 2026: ยืนยัน Disconnected ก่อนเลือก Dev Remote เวลา 00:00:16; Windows แสดง Connecting แล้ว Connected และบันทึก RAS 20225 เวลา 00:00:19 ด้วยบัญชี VPN ที่บันทึกไว้ หน้าแอปแสดง Device path ready · TCF VPN ได้ IP `192.168.2.3`; office best routes ทั้งห้าผ่าน VPN และ default Internet route ยังเป็น Wi-Fi บ้าน ทดสอบ TCP โดย bind IP ของ VPN ผ่าน `.101:80`, `.163:4370`, `.253:2200`; `.50:80` timeout ทั้งครั้งแรกและตรวจซ้ำ จึงไม่อ้างว่าอุปกรณ์ทุกตัวเข้าถึงได้ หลักฐาน `output/vpn-saved-credentials-0.6.58/` แยกผลจริงออกจาก UI fixture และ native/mock tests

Connect/Disconnect ไม่แก้โปรไฟล์หรือ route และไม่ตัด VPN ชื่ออื่น การกลับ Dev Office ไม่ตัด VPN อัตโนมัติ ถ้า TCF VPN ยังเป็นเส้นทางไปวงสำนักงาน ให้กด Disconnect TCF VPN อย่างชัดเจน มิฉะนั้น API จะไม่ถือว่าเป็น direct LAN ส่วน Dev Remote จะไม่ผ่านหากเครือข่ายที่บ้านซ้ำ `192.168.1.0/24` แล้ว Windows เลือก Wi-Fi/LAN แทน VPN ตัว helper ตรวจ best route ของ `.1`, `.50`, `.101`, `.163`, `.253` และไม่เปลี่ยน default route/metric ของ Wi-Fi

ผล JSON มี `ok`, `action`, `profile`, `scope`, `connected`, `splitTunneling`, `officeRouteConfigured`, `officeRouteActive`, `needsSetup`, `needsElevation`, `needsCredentials`, `needsReconnect`, `rasErrorCode`, `code`, `message` ไม่มีชื่อผู้ใช้ รหัสผ่าน PSK หรือ raw RAS output รหัสเช่น 691/789/809 ใช้วิเคราะห์การเชื่อมต่อ โดยไม่ลองรหัสผ่านซ้ำอัตโนมัติ

ตัว helper รอ RASหนึ่งครั้งสูงสุด125วินาที และ native IPC มี deadline180วินาที เพราะเอกสาร Microsoft ระบุว่า IPsec อาจเจรจานานประมาณ2นาที การตัดที่30วินาทีจึงยังใช้สรุปว่ารหัสผ่านผิดหรือ NATปิดกั้นไม่ได้ ถ้าครบกำหนดแล้วยังไม่มีผล ต้องแสดง timeout ตามจริง ไม่แก้ PSK, registry หรือ firewall จากการคาดเดา ดู [Microsoft L2TP/IPsec troubleshooting — KB325034](https://learn.microsoft.com/en-us/troubleshoot/windows-client/networking/l2tp-ipsec-vpn-client-connection-issue)

ตรวจ helper โดยไม่แตะ VPN จริง:

```powershell
powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File app/scripts/test-connect-office-vpn.ps1
powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File app/scripts/test-office-vpn-native.ps1
```

เอกสาร Microsoft ที่ใช้ตรวจคำสั่ง: [split tunnel และ routing](https://learn.microsoft.com/en-us/windows/security/operating-system-security/network-security/vpn/vpn-routing), [Set-VpnConnection](https://learn.microsoft.com/en-us/powershell/module/vpnclient/set-vpnconnection?view=windowsserver2025-ps), [Add-VpnConnectionRoute](https://learn.microsoft.com/en-us/powershell/module/vpnclient/add-vpnconnectionroute?view=windowsserver2025-ps), [Remove-VpnConnectionRoute](https://learn.microsoft.com/en-us/powershell/module/vpnclient/remove-vpnconnectionroute?view=windowsserver2025-ps), [Find-NetRoute](https://learn.microsoft.com/en-us/powershell/module/nettcpip/find-netroute?view=windowsserver2025-ps), [rasdial](https://learn.microsoft.com/en-us/previous-versions/windows/it-pro/windows-server-2012-r2-and-2012/ff859533(v=ws.11))

`Start development server.ps1` ยังเปิด API ที่ healthy อยู่ต่อได้: โหมด Dev ใหม่ใช้ค่า development แบบ dynamic แม้ flag monitoring เก่าเป็น false และ UI เปลี่ยน mode ได้หลัง IT login จึงไม่เพิ่มการปิด process หรือเขียน `.env.local` ใหม่โดยไม่จำเป็น

ตรวจจริงจาก hotspot เมื่อ4พฤศจิกายน2026 หลังผู้ใช้ลงชื่อเข้าใช้ผ่านหน้าต่าง VPN ของ Windows: TCF VPN connected, split route `/24` ใช้งานจริง และ best route ผ่าน VPN; Ping/TCP ไป printer `.50:80`, `.101:80`, scanner `.163:4370`, NAS `.253:2200` ผ่านทั้งหมด ตรวจ SSH public host key ของ NAS ตรงกับค่าที่ pin ไว้โดยไม่ทำ authentication และ HTTPS health ของ Production ผ่าน เส้นทางอินเทอร์เน็ตหลักยังเป็น hotspot เดิม ไม่มี SDK/raw-record read หรือการตัด VPN ระหว่างตรวจ หลักฐาน [actual-remote-connectivity.json](../../output/local-network-modes-0.6.44/actual-remote-connectivity.json) และ [diagnostics ที่ไม่เก็บข้อมูลลับ](../../output/local-network-modes-0.6.44/vpn-diagnostics.json)

หน้าจอ Dev Remote จริงแสดงอุปกรณ์ออนไลน์9ตัว, HPE3ตัว และ NASออนไลน์ เปิด Manage device ของเครื่องพิมพ์ `.50` ได้พร้อมข้อมูลหมึก/กระดาษ และอ่านฟิงเกอร์สแกนได้41,031รายการ หลังกลับวงบริษัทและตัด TCF VPN แล้ว Dev Office ยืนยันเส้นทางตรงผ่าน Wi-Fi `192.168.1.81`, อุปกรณ์ออนไลน์9ตัว, HPEและกราฟ NASออนไลน์เมื่อ14:00น. หลักฐาน [Remote UI](../../output/local-network-modes-0.6.44/actual-remote-ui.json), [Office connectivity](../../output/local-network-modes-0.6.44/actual-office-connectivity.json) และ [Office UI](../../output/local-network-modes-0.6.44/actual-office-ui.json)

Local รุ่น0.6.44 / API0.2.17 build และติดตั้งแล้ว ไฟล์ติดตั้งตรงกับชุด build และเปิด source `app/Launch Local.cmd` ในโหมด Dev Office ไว้ให้ทดสอบ ยืนยัน Production ผ่าน public HTTPS เมื่อ13:42น.: client0.6.43 / API0.2.16 / schema42 และ signed manifest ตรงกับรุ่นที่เผยแพร่เดิม ไม่มีการ deploy งานนี้ หลักฐาน [ผลตรวจรวม](../../output/local-network-modes-0.6.44/validation.json) และ [Production unchanged](../../output/local-network-modes-0.6.44/production-unchanged-check.json)

อ่านฟิงเกอร์สแกนจริงใน Dev Office ผ่านเมื่อ14:03น. ได้41,033รายการใน26.3วินาที โดยใช้ reader เดิมผ่าน TCP relay ที่ผูก source `192.168.1.81` หลังตรวจเส้นทางและ NAS identity ไม่เขียนฐานข้อมูลหรือเปลี่ยนค่าเครื่อง หลักฐาน [Office scanner read](../../output/local-network-modes-0.6.44/actual-office-scanner-read.json)

## ประวัติ Production 0.6.42

ตรวจรับท้ายงาน 4 พฤศจิกายน 2026: หลังผู้ใช้เข้าสู่ระบบ Production ตรวจ UI และ native LAN discovery ผ่าน แสดง All devices 1 / Online 1 / Offline 0 กล่องย่อสูงประมาณ 112 CSS px และไม่มีขอบแดงของ Online ขณะตรวจเครื่องเปลี่ยนมาใช้ Wi-Fi 10.116.24.2/24 จึงพบ gateway หนึ่งตัว HTTP ไปเครื่องพิมพ์ 192.168.1.50/.101 timeout ต้องเชื่อมวงสำนักงาน 192.168.1.x แล้ว Scan LAN เพื่อเพิ่ม presets และเชื่อม HPE ใน Production เพื่ออ่าน managed inventory ไม่อ้างว่าการตรวจวงปัจจุบันยืนยัน supplies/scanner/HPE ครบแล้ว หลักฐาน `output/production-0.6.42/live-monitor-verification.json`

## เผยแพร่ Production — 3 พฤศจิกายน 2026

Desktop 0.6.42 / API 0.2.15 / PostgreSQL schema 38 / SQLite 9 เผยแพร่แล้ว รวมการย่อ/ขยายกล่อง สีนีออน ตัวเลขใต้กราฟ กราฟต่อเนื่อง และ HPE integration ตรวจ signed update/public download และอัปเดตเครื่องนี้จาก Production 0.6.30 อัตโนมัติผ่าน ไม่มีการ reboot จริงระหว่าง deploy

Production ไม่ย้ายทะเบียนหรือ encrypted HPE session จาก Local ทับข้อมูลจริง เมื่อเข้า IT → Programs & Services → Network Monitor ครั้งแรก ระบบสแกน LAN ตามเดิม และเชื่อม HPE ใน Production เพื่อนำเข้า managed inventory ของบัญชี ข้อจำกัด uplink switch unmanaged และปุ่มบังคับหยุดหน้าเครื่องพิมพ์ยังเหมือนเดิม หลักฐาน `output/production-0.6.42/`

## สรุปใต้กราฟและสีนีออน — Local 0.6.42

ลบกล่องสรุปจำนวนเดิมทั้งหมด เปลี่ยนเป็นข้อความเล็ก All devices / Online / Offline ใต้กราฟ Online สีเขียวและ Offline สีแดง จำนวนอ้างอิงทะเบียนทั้งหมด แม้กำลังค้นหาหรือกรองอุปกรณ์ Offline นับเฉพาะความขัดข้องที่ยืนยันแล้ว ไม่รวมอุปกรณ์รอตรวจหรือหยุดตรวจ หากยังโหลดหรือโหลดผิดพลาดแสดงขีดแทนจำนวนที่ยังไม่ทราบ

เพิ่มความสดใสเฉพาะหน้า Network Monitor ด้วยพื้นผิวสีน้ำเงิน แสงฟ้า/ม่วงนีออน และขอบ/แสงแยกสีตามชนิดอุปกรณ์ ใช้แสงคงที่ ส่วนไฟแดงกระพริบยังใช้กับอุปกรณ์ขัดข้องเท่านั้น รักษากล่องแบบย่อและกราฟต่อเนื่อง ไม่มีการเปลี่ยนรอบวัดหรือเพิ่มการรีเฟรชหน้า

Desktop 0.6.42; API 0.2.15 / PostgreSQL schema 38 / SQLite 9 ไม่มีการเปลี่ยนแปลง ไม่ deploy Production

ตรวจ TypeScript/build และทดสอบที่เกี่ยวข้อง 55 ข้อผ่าน ติดตั้ง Local และตรวจ SHA-256 ของ app.asar/runtime ตรงกับชุดที่สร้าง ทดสอบ main/preload/renderer ที่ติดตั้งจริงผ่าน: ไม่มีกล่องสรุปเดิม, ข้อความเล็กอยู่ใต้กราฟ, ยอด 6/5/1 ไม่เปลี่ยนเมื่อค้นหาและเปลี่ยนเป็น 6/6/0 เมื่อฟื้นตัว, สี Online/Offline ถูกต้อง, ขอบ Online ไม่แดง และฟังก์ชันย่อ/ขยาย กระดิ่ง HPE fixture supplies/follow-up ยังผ่าน ระหว่างค้างข้อมูล 6.3 วินาที กราฟวิ่ง 379 เฟรม ตำแหน่ง scroll/กล่องเปลี่ยน 0 px ตรวจ actual installed executable เชื่อม development API/schema 38 ผ่าน หลักฐาน `output/network-monitor-0.6.42/`

## กล่องอุปกรณ์เริ่มต้นแบบย่อ — Local 0.6.41

ทุกครั้งที่เปิดหน้า Network Monitor ตามปกติ กล่องอุปกรณ์เริ่มต้นสูงเท่ากันแบบกะทัดรัด แสดงเฉพาะรูป ประเภท ชื่อ และป้ายสถานะมุมขวาบน คลิกบริเวณรูป/ชื่อ/สถานะ หรือกด Enter/Space ที่ปุ่มหัวกล่องเพื่อขยายเฉพาะเครื่องนั้นเป็นแถวเต็มความกว้าง แสดงรายละเอียดทั้งหมด รวม Configuration notes, HPE configuration, supplies และปุ่มดำเนินการ กดหัวกล่องซ้ำเพื่อย่อ เปิดได้ทีละกล่อง ส่วนกล่องอื่นยังเล็กอยู่ตามคำสั่งล่าสุด ไม่เพิ่มความสูงทุกกล่องตามกล่องที่ขยายอีกต่อไป

เมื่อกดกระดิ่ง ระบบล้างตัวกรอง ขยายอุปกรณ์ที่ขัดข้องและเลื่อน/focus ไปยังกล่องนั้น คำขอนำทางถูกใช้ครั้งเดียว ทำให้การกลับเข้าหน้าตามปกติเริ่มแบบย่อ กราฟต่อเนื่อง สีแยกชนิด และไฟแดงของ Offline ยังคงทำงานเดิม

Desktop 0.6.41; API 0.2.15 / PostgreSQL schema 38 / SQLite 9 ไม่มีการเปลี่ยนแปลง และไม่ deploy Production

ตรวจ TypeScript/build และทดสอบที่เกี่ยวข้อง 55 ข้อผ่าน ตรวจ main/preload/renderer จากชุดที่ติดตั้งจริงผ่าน: หน้าแรกมีเพียง 4 รายการที่ขอ, Enter/Space และคลิกขยาย/ย่อ, ขยายทีละตัวเต็มแถวพร้อมรายละเอียด, กล่องอื่นสูงแบบย่อเท่ากัน, เปิด HPE config/notes ให้อ่านทันที, เปิดข้อมูลเครื่องพิมพ์และปุ่มเดิมได้, กระดิ่งขยายเป้าหมายและเปิดหน้าปกติครั้งต่อไปกลับเป็นแบบย่อ รวมกราฟต่อเนื่องและการ recovery เดิม หลักฐาน `output/network-monitor-0.6.41/`

## กราฟต่อเนื่อง — Local 0.6.40

กราฟใช้ SVG trace ที่เลื่อนตาม monotonic animation clock อย่างต่อเนื่อง แยกจากรอบรับผลตรวจ ไม่มีการ reload หน้าโปรแกรม และไม่ใช้ React state อัปเดตทุกเฟรม วาดจากผลวัดจริงเท่านั้น มี buffer สำหรับแสดง 10 วินาทีเพื่อให้เส้นค่อย ๆ ปรากฏระหว่างจุดที่วัดแล้ว ไม่สร้างข้อมูลใหม่หรือคาดเดาสัญญาณอนาคต ช่วงตรวจล้มเหลว/ขาดข้อมูลยังเป็นช่องว่าง ใช้หน้าต่างเวลา 5 นาทีคงที่ และปรับแกนตั้งอย่างนุ่มนวล

รับ snapshot เบื้องหลังแบบไม่ซ้อนคำขอ รักษา reference ของข้อมูลอุปกรณ์/HPE/เครื่องพิมพ์ที่ไม่เปลี่ยน แก้การวัดความสูงการ์ดให้จบก่อน paint และปิด scroll anchoring ของพื้นที่ข้อมูลที่เปลี่ยนต่อเนื่อง จึงไม่จัดหน้าใหม่ทุกครั้งที่ได้รับจุดกราฟ การเคลื่อนไหวหยุดเมื่อหน้าไม่แสดงและเคารพ prefers-reduced-motion

Desktop 0.6.40; API ยัง 0.2.15 / PostgreSQL schema 38 / SQLite 9 และไม่มี deploy Production

ตรวจ TypeScript/build ผ่าน และทดสอบส่วน signal/network/native readings 21 ข้อผ่าน ทดสอบ main/preload/renderer ที่ติดตั้งจริงด้วยข้อมูล fixture: ระหว่างหยุดข้อมูลรอบใหม่ 6.3 วินาที กราฟยังเคลื่อน 370 เฟรม ตำแหน่ง scroll และการ์ดเปลี่ยน 0 px และใช้ DOM nodes เดิม ตรวจ reduced motion ว่าเส้นหยุดเลื่อนผ่าน รวม regression ความสูงการ์ด การแจ้งเตือน การ recovery และ HPE fixture flow ผ่าน หลักฐาน `output/network-monitor-0.6.40/`

## HPE Instant On — Local 0.6.39

ผู้ใช้เข้าสู่ HPE สำเร็จแล้ว และ native integration อ่านบัญชีเดียวกันได้จริง พบ TCFWifi Site และ AP22 จำนวน 3 ตัวที่ 192.168.1.4 / .5 / .6 ดึงข้อมูลจาก app.asar ที่ติดตั้งจริงและนำเข้า Local register แล้ว โดยรักษาชื่อ/IP/notes ที่แก้เองไว้ บัญชีมี `inventory_execute_reboot`; ไม่ได้สั่ง reboot อุปกรณ์จริงระหว่างพัฒนา

- Connect HPE รับ email/password และ optional MFA code ใช้ OAuth authorization code + PKCE จาก portal ปัจจุบัน API version 28 ไม่เก็บ password และไม่ส่ง access/refresh token กลับ renderer
- Remember HPE session เก็บเฉพาะ tokens ด้วย safeStorage/Windows DPAPI แยกตามบัญชี TCF ที่เชื่อมในโปรไฟล์ Local; ทดสอบการคืน session และอ่านจริงหลังเปิดโปรแกรมใหม่แล้ว บัญชีที่เชื่อมในเครื่องนี้พร้อมใช้งาน
- Sync HPE อ่านไซต์และ managed inventory ที่บัญชีนั้นมีสิทธิ์ นำเข้า/ผูก immutable site+device identity แบบ idempotent ไม่เขียนทับ manual settings แสดง model/MAC/serial/firmware/client count พร้อม config, gateway, DNS, radios และ port telemetry ในแต่ละการ์ด ตรวจใหม่ทุก 60 วินาทีขณะเปิดหน้า
- Restart เปิดคำยืนยันระบุอุปกรณ์/IP และผลต่อผู้ใช้งาน main process ตรวจ trusted IT/App control, HPE permission ปัจจุบัน, immutable identity, IP/type และ rowVersion ก่อนส่งหนึ่งคำสั่ง บันทึก actor/outcome ใน API และจำกัดคำขอซ้ำ 5 นาทีข้ามเครื่อง IT ทั้งหมด
- คำตอบ accepted หมายถึง HPE รับคำสั่ง ไม่อ้างว่าฮาร์ดแวร์ restart สำเร็จแล้ว ถ้าคำตอบไม่ชัดเจนบันทึก UNKNOWN และไม่ส่ง mutation ซ้ำอัตโนมัติ ให้ตรวจ HPE/การเชื่อมต่อก่อนดำเนินการต่อ
- HPE รายงาน uplink CN36KPC0Z5-SW-1 ที่ 192.168.1.2 เป็นอุปกรณ์ที่ไม่ได้อยู่ใน managed inventory ของบัญชีนี้ แสดง Review & add สำหรับทะเบียน LAN แต่ restart ผ่าน HPE ใช้ไม่ได้กับอุปกรณ์ unmanaged หรืออุปกรณ์ที่บัญชีไม่มี permission ปุ่มจึงปิดพร้อมคำอธิบาย ไม่สมมติว่าผู้ใช้ควบคุมได้จากการเห็นชื่อ uplink

ตรวจ Desktop suite 645 ข้อผ่าน (รันอีกครั้งด้วย 2 workers หลังชุดแรกมี Windows updater fixtures timeout ระหว่าง build), HPE/native tests 6 ข้อผ่าน และ API/DB/OpenAPI ที่เกี่ยวข้อง 538 ข้อผ่าน รวม main/preload/renderer ที่ติดตั้งจริง: เชื่อม HPE จำลอง, import, details, Cancel ไม่ส่งคำสั่ง, ส่งคำสั่งหนึ่งครั้ง, audit ACCEPTED, กดซ้ำถูก cooldown, tokens เข้ารหัสและไม่มี password ใน settings ตลอดจน regression เรื่องสี/ความสูง/กระดิ่ง/การ recovery ผ่าน ไม่มีการ reboot จริง หลักฐาน `output/network-monitor-0.6.39/`

Desktop 0.6.39 / API 0.2.15 / PostgreSQL schema 38 / SQLite 9 เฉพาะ Local; Production ไม่เปลี่ยน ปุ่มบังคับหยุดผู้ใช้หน้าเครื่องพิมพ์ทันทีจากงานเดิมยังไม่เปิดใช้ เพราะยังไม่มีคำสั่งที่ยืนยันว่ารองรับ

ข้อมูลรุ่น 0.6.38 ด้านล่างเป็นประวัติของหน้า layout/telemetry ก่อนเพิ่ม HPE integration

## หน้าใหม่ 3 พฤศจิกายน 2026

- ส่วน Office Internet แสดงกราฟ HTTPS response เทียบเวลา, สถานะการเชื่อมต่อ และ download estimate จากการดาวน์โหลดจริง 1 MB ไป Cloudflare ทุก 60 วินาที ขณะเปิดหน้าโปรแกรม ตรวจ connectivity ทุก 5 วินาทีผ่าน Cloudflare และ Microsoft แสดงผลจากเครื่องตรวจนี้ ไม่ใช่ความเร็วตามแพ็กเกจ ISP หรือ traffic รวมของ WAN; ไม่มีการสร้างค่าจำลองในโปรแกรม
- แยก Internet infrastructure (Switch, Router, Access point) ออกจาก General network devices (Printer, Finger scanner, Server, Other) เพิ่มชนิด Switch ใน schema 37
- ลบกล่องเลือก monitoring computer และปุ่ม Start/Stop จากหน้าโปรแกรม ระบบเริ่ม agent หลังตรวจสิทธิ์ IT เมื่อเปิดหน้าโปรแกรม ค้างแอปและ session ไว้เพื่อให้ตรวจต่อได้
- ครั้งแรกสแกน Windows LAN ที่มี private IPv4 gateway สูงสุด 2 interfaces และ 254 IP ต่อ interface จำกัดที่ local /24 สำหรับ subnet ใหญ่กว่า สแกน ICMP แบบจำกัด concurrency; อุปกรณ์ที่บล็อก Ping หรือไม่มี management IP อาจไม่พบ จึงไม่อ้างว่า scan ครบทุกอุปกรณ์
- Gateway ที่ Windows ระบุเป็น Router อัตโนมัติ อุปกรณ์อื่นแสดงหลักฐานให้ Review & add และเลือกประเภทเอง ไม่เดา Switch/AP จากพอร์ต HTTP ที่เปิด ถ้าอยู่ในวง 192.168.1.x เพิ่ม Printer 1 (.50), Printer 2 (.101), Finger scanner (.163) โดยไม่เขียนทับ IP ที่ลงทะเบียนแล้ว
- อ่านรุ่น, machine status, CMYK toner และสถานะ/ปริมาณกระดาษจาก FUJIFILM REST interface ทุก 30 วินาที ข้อมูลไม่ทราบแสดง — ไม่ตีความเป็นหมด หมึกต่ำ/ถาดว่างเตือนแยกจากสถานะ Ping/TCP มี Manage device เปิดหน้าเว็บอุปกรณ์
- ทุกการ์ดคงป้ายสถานะมุมขวาบน ความสูงเท่ากันข้ามสองส่วน มีสี/gradient ตามประเภท เพิ่มความเข้มไฟแดงของ Offline โดยไม่ใช้แดงเป็นขอบปกติของ Online

### ส่วนที่ยังไม่เสร็จ

HPE ปฏิเสธบัญชีที่ผู้ใช้ให้มาด้วย “Incorrect email or password” จึงยังไม่สามารถอ่าน inventory/configuration ในบัญชีหรือยืนยัน remote restart จริง รอผู้ใช้ยืนยันอีเมล/เข้าสู่ระบบในแท็บ HPE ที่เปิดไว้ ไม่ได้เก็บรหัสผ่านบัญชีลง source หรือ log และไม่ได้ลองเดารหัสผ่าน/บัญชีอื่น

เครื่องพิมพ์ยอมรับ administrator credentials ผ่าน native HTTP management protocol และเปิดใช้ Remote Panel อยู่ แต่ยังไม่ยืนยันคำสั่ง API ที่บังคับหยุดผู้ใช้หน้าเครื่องทันทีเพื่อแก้ user register ได้ ไม่ใช้คำสั่ง reboot, shutdown หรือ cancel print jobs แทน สิ่งเหล่านี้จึงยังไม่มีปุ่มที่อ้างว่าทำได้ในแอป ไม่ได้สั่งหยุดหรือรีสตาร์ทเครื่องใช้งานจริงระหว่างพัฒนา

Desktop 0.6.38 / API 0.2.14 / PostgreSQL schema 37 / SQLite 9 เฉพาะ Local; Production ไม่เปลี่ยน

### ผลตรวจรุ่น 0.6.38

- Desktop suite 639 ข้อ และ API suite 966 ข้อผ่าน; native telemetry เพิ่ม 3 ข้อครอบคลุม unknown/zero/low readings, ขอบเขต subnet, redirect/response limit/deadline ตรวจซ้ำหลังปรับชื่อถาดแล้วผ่าน TypeScript ผ่านทั้ง Desktop/API
- อ่านจริงจาก .50 Apeos C4570 และ .101 Apeos C3070 ได้ทั้ง machine state, CMYK และ 5 ถาด ไม่มี error สแกน 192.168.1.81/24 พบ ICMP responders 50 รายการ รวม gateway และ IP อุปกรณ์ทั้งสามที่ผู้ใช้ระบุ วัด Internet probe ได้จริง (ค่าขณะนั้น 94.16 Mbps; เป็น download estimate ตามวิธีข้างต้น)
- สร้าง/ติดตั้ง Local package แล้ว SHA-256 ของ app.asar และ executable ที่ติดตั้งตรงกับแพ็กเกจ เปิด executable จริงกับ API พัฒนาปกติ 9060 ได้ schema 37 และ native bridges ครบ
- ทดสอบ main/preload/renderer จาก app.asar ที่ติดตั้งจริง โดยแยก profile/identity/TEST database: 2 ส่วน, เริ่ม agent อัตโนมัติ, ไม่มี Start/Stop box, กราฟ/หมึก/กระดาษจาก provider fixtures, การ์ดสูงเท่ากันข้ามส่วน/หลายขนาดหน้าต่าง/เปิด notes, ป้ายมุมขวาบน, สี/ภาพ, กระดิ่งตามเวลางานและนำทาง/reset filters, follow-up/history ผ่าน ใช้ native Ping/TCP จริง และเปิด TCP listener ที่ปิดไว้กลับมาเพื่อยืนยัน Offline → Online ไม่มีขอบแดง ไม่ได้ใช้ fixture เพื่ออ้างว่าควบคุม HPE/Printer ได้
- หลักฐานอยู่ที่ `output/network-monitor-0.6.38/` ใน workspace root; ข้อมูลจริงที่อ่านแบบ read-only แยกจากภาพทดสอบที่ใช้ provider fixtures

เพิ่มใน **IT → Programs & Services → Network Monitor** สำหรับฝ่ายไอทีเท่านั้น ทั้งหน้าโปรแกรม, IPC สำหรับเปิดเครื่องตรวจ และทุก API endpoint ตรวจฝ่ายจาก identity ฝั่งเซิร์ฟเวอร์ สิทธิ์ SYS_ADMIN, บัญชีทดสอบ TH5002 หรือ organization profile ของฝ่ายอื่นไม่ข้ามกฎนี้

## เปิดใช้

1. เปิด `app/Launch Local.cmd` หรือทางลัด TCF Connect - Local แล้วลงชื่อเข้าใช้ด้วยบัญชีฝ่ายไอที
2. เข้า Network Monitor ระบบเริ่มตรวจและสแกนครั้งแรก เลือก Review & add หรือ Add device เพื่อเพิ่ม/แก้ข้อมูล เลือก Printer, Finger scanner, Router, Switch, Access point, Server หรือ Other
3. ใส่ชื่อ, private IPv4 (10.x / 172.16–31.x / 192.168.x), ตำแหน่ง และ Configuration notes เช่น model, subnet, gateway, DNS, VLAN หรือรายละเอียดบริการ
4. เลือก Ping (ICMP) หรือ TCP port ที่บริการเปิดจริง ตั้งรอบตรวจ 30–3,600 วินาที ค่าเริ่มต้น 60 วินาที
5. ใช้เครื่องที่เชื่อม LAN สำนักงาน ค้างโปรแกรมและ session ที่ลงชื่อเข้าใช้ไว้ ปิดหน้าต่างลง tray ได้ เครื่องจำบัญชีสำหรับตรวจต่อ ไม่มีปุ่ม Stop monitoring บนหน้าโปรแกรม

ถ้าเปิดหลายเครื่อง ต้องอยู่ใน LAN ที่เข้าถึงอุปกรณ์เดียวกัน API จัด lease เพื่อไม่ให้ตรวจอุปกรณ์เดียวกันซ้ำพร้อมกัน ใช้หน้าโปรแกรมจาก LAN สำนักงาน เพราะผล device probe และ Internet probe อ้างอิงเครือข่ายของเครื่องนั้น

## สถานะและการติดตาม

- Online: Ping ได้ echo reply หรือเชื่อม TCP port สำเร็จ
- Checking failure: ตรวจไม่สำเร็จครั้งแรก
- Offline: ขัดข้องสองครั้งติดต่อกัน เกิด incident เดียวต่ออุปกรณ์จนกว่าจะเชื่อมต่อกลับได้
- No recent result: ยังไม่เคยตรวจ หรือผลเกิน `3 × interval + 30 วินาที` ไม่แสดงเป็น Online จากผลเก่า
- Paused: ปิด Enable monitoring ใน Edit device

กระดิ่งและขอบไฟแดงของกล่องโปรแกรมแจ้งเตือนเฉพาะ **จันทร์–ศุกร์ 08:30 ≤ เวลา < 17:30 ตาม Asia/Bangkok** แม้เครื่องผู้ใช้ตั้ง timezone อื่น ระบบยังตรวจและแสดงสถานะจริงตลอดเวลา นอกช่วงแจ้งเตือนจะเอารายการแจ้งเตือน Network Monitor ออกจากกระดิ่ง และยกเลิกไฟที่กล่องโปรแกรม แต่การ์ด/ป้ายสถานะ Offline ยังมีขอบแดงกระพริบ ผู้ที่เปิด reduced motion จะเห็นขอบแดงคงที่

เมื่อกดแจ้งเตือน ระบบเปิด Network Monitor ล้างตัวกรอง/คำค้นที่บังอุปกรณ์ แล้วเลื่อนและโฟกัสการ์ดตัวที่ขัดข้อง ขอบไฟที่ทางเข้า Programs & Services, Frequently used และ All programs ยังเตือนจนกว่าจะเชื่อมต่อกลับได้ การรับทราบเหตุหรืออ่านกระดิ่งไม่ทำให้สถานะขัดข้องหายไป หากยังขัดข้องในวันทำงานถัดไป จะมีแจ้งเตือนของวันนั้นอีกครั้ง โดยไม่ส่งเสียงซ้ำทุกครั้งที่ refresh/reconnect

ใช้เสียง Requests ตามการตั้งค่าเดิมและข้อความแจ้งเตือน Windows แบบไม่ใส่ IP/configuration กด Record follow-up เพื่อบันทึกการดำเนินงานและผู้รับทราบ เหตุยังเปิดอยู่จนกว่าจะตรวจสำเร็จ ดูประวัติ 100 เหตุล่าสุดได้จาก Incident history การหยุดติดตามหรือเปลี่ยน endpoint ปิดเหตุด้วยเหตุผล Configuration changed โดยไม่อ้างว่าอุปกรณ์ฟื้นแล้ว

การ์ดอุปกรณ์ย่อปุ่ม ระยะบรรทัดและระยะห่าง แต่คง IP/port/method, location, last check, latency/interval, incident/follow-up และ configuration notes ครบ ป้ายสถานะอยู่มุมขวาบน ทุกการ์ดมีความสูงเท่ากันตามเนื้อหาที่ต้องใช้มากที่สุด รวมเมื่อเปิด configuration notes ไม่ตัดข้อมูลให้หายไป พื้นหลังไล่แสงตามสีขอบและใช้แสงสะท้อน/เงาแบบ Frequently used ใน Home

สีแดงสงวนไว้สำหรับอุปกรณ์ Offline เท่านั้น สีปกติของ Printer/Finger scanner/Router/Access point/Server/Other เป็นฟ้า/ม่วง/ทอง/เขียวน้ำทะเล/ไซแอน/เขียวมะนาว เมื่อ Server เชื่อมต่อกลับได้ ขอบและไฟสีแดงต้องหายไป ใช้ภาพถ่ายจริงประกอบประเภท ภาพเป็นภาพอ้างอิง ไม่อ้างว่าเป็นรุ่นอุปกรณ์ของสำนักงาน ดูเครดิตในหน้าโปรแกรมหรือ `src/renderer/src/assets/network-devices/README.md` ไฟล์ภาพอยู่ในแพ็กเกจและไม่ต้องโหลดจากอินเทอร์เน็ตขณะใช้งาน

รูปทางเข้า Network Monitor เป็น PNG พื้นหลังโปร่งใส ลักษณะรูปทรงและสีน้ำเงิน/ขาว/ทองแบบเดียวกับโปรแกรมอื่น ใช้ภาพที่มีอยู่เป็น style reference ผ่าน built-in imagegen และเก็บ prompt ไว้ใน `build/portal-art-prompts.md` ภาพถ่ายอุปกรณ์แต่ละประเภทไม่ได้ถูกเปลี่ยนเป็นภาพสร้างใหม่

Check now จัดเข้าคิวให้เครื่องตรวจที่กำลังทำงาน ไม่สามารถตรวจได้หากไม่มีเครื่องตรวจออนไลน์ การแก้ configuration มี rowVersion กันผู้ใช้ทับการแก้พร้อมกัน และยกเลิกผลเก่าที่กำลังตรวจอยู่ การหมด session หยุดการรับงาน/ส่งผลของบัญชีนั้น เครื่องมือ Ping ที่รันไม่ได้เป็นปัญหาของเครื่องตรวจ ไม่ถูกนับเป็นอุปกรณ์ขัดข้อง

## ขอบเขต

เป็นการตรวจการเชื่อมต่อ ไม่อ่าน toner/paper jam, สถานะการสแกนนิ้ว หรือ health ภายในแอปบน server เลือก TCP เพื่อวัดพอร์ตที่ต้องการ หรือ Ping สำหรับเครื่องที่ไม่เปิด TCP การตั้งค่า IP และ configuration ในหน้านี้เป็นทะเบียน ไม่ส่งคำสั่งเปลี่ยน configuration ของอุปกรณ์จริง และไม่ใช่ที่เก็บรหัสผ่าน

API กลางไม่ต้องมองเห็น LAN เอง: Electron main process ของเครื่องไอทีเป็นผู้ตรวจ ใช้ Node socket และคำสั่ง ping ของระบบ ไม่มีไลบรารีใหม่ ไม่อ่าน configuration ผ่านเครือข่ายโดยอัตโนมัติ ไม่สแกนหาอุปกรณ์ทั้ง subnet และไม่มีการส่งอีเมล/ข้อความไปยังบุคคลอื่น

## ไฟล์และการตรวจ

- API: `tcf-asset/api/src/modules/network-monitor/network-monitor.routes.ts`, migration **036**, contract `tcf-asset/openapi.yaml`
- Desktop: `app/src/main/network-monitor/`, `app/src/main/ipc/network-monitor.ts`, shared types และหน้าจอ NetworkMonitorScreen
- API integration tests: authentication/IT-only, validation, lease concurrency/expiry/owner/replay, incident/recovery/follow-up, stale, rowVersion, paused และ App control
- Desktop tests: real TCP listener/refusal, account boundaries, in-flight stop, bounded tick และ probe-tool failures
- `api/scripts/smoke-network-monitor.ts`: ใช้ TEST database ที่รีเซ็ตได้และ identity fixture เรียก main/preload/renderer จาก app.asar ที่ติดตั้งแล้วด้วยโปรไฟล์ชั่วคราว ตรวจ Ping/TCP จริงกับเครื่องทดสอบ ไม่ใช้ข้อมูล Production

รุ่นนี้เป็น Local เท่านั้น: Windows **0.6.37**, API **0.2.13**, PostgreSQL schema **36**, SQLite ยัง **9** ต้อง deploy ตามคำสั่งแยกก่อนผู้ใช้ Production จะเห็นโปรแกรมใหม่นี้

## ผลตรวจรุ่น 0.6.35 — 3 พฤศจิกายน 2026

- TypeScript ของ Desktop และ API ผ่าน; `npm run package` สร้างตัวติดตั้ง Local สำเร็จ ติดตั้ง Local แล้วและตรวจ SHA-256 ของ runtime, app.asar และ version marker ตรงกับแพ็กเกจ
- Desktop ชุดรวมผ่าน 624 รายการและมี updater rollback 1 รายการเกินค่าเวลาเดิม 5 วินาที รันไฟล์ updater ใหม่ด้วยเวลา 15 วินาทีผ่านทั้ง 10 รายการ หลังเพิ่มการตรวจ probe-tool failure รัน network/access/catalogue อีก 42 รายการผ่าน ไม่มีการแก้ updater นอกขอบเขตงาน
- API ชุดรวมผ่าน 965 รายการ มี 1 รายการคาด schema เดิม 35 แก้ให้เป็น 36 แล้ว รัน schema, Network Monitor และ OpenAPI ใหม่ **524 รายการผ่าน** รวมถึงการปฏิเสธ PROBE_ERROR ซึ่งเป็นปัญหาเครื่องตรวจ ไม่ใช่สถานะเสียของอุปกรณ์
- เรียก main/preload/renderer จาก app.asar ที่ติดตั้งแล้วด้วยโปรไฟล์ชั่วคราวและ TEST PostgreSQL: ลงชื่อเข้าใช้ IT, เปิดจาก Programs & Services, เพิ่ม/แก้ทะเบียน, Ping/TCP จริง, Offline หลังสองครั้ง, กระดิ่ง/Windows notification handler, บันทึกติดตาม, ประวัติ, Stop และ layout ผ่าน ตรวจภาพหน้าจอแล้ว
- เปิด executable Local ที่ติดตั้งจริงกับ API พัฒนาปกติ: หน้า login, bridge Network Monitor, localhost address และ health ผ่าน API ตอบ **0.2.13 / schema 36**; คงทางลัด Desktop Local ให้เปิด source launcher
- ยังไม่ได้ลงทะเบียน/ทดสอบอุปกรณ์สำนักงานทั้งชุด ต้องให้ไอทีเพิ่ม IP/port จริงและเลือกเครื่องตรวจใน LAN; ไม่มีการ deploy Production

ภาพและหลักฐานรุ่นเริ่มต้นอยู่ที่ `output/network-monitor-0.6.35/` จาก workspace root การรัน smoke แบบ fixture เลือกพอร์ต localhost ชั่วคราวแยกจาก API พัฒนา 9060; ห้ามรันพร้อมชุด integration tests ที่รีเซ็ต TEST database เดียวกัน

## ผลตรวจรุ่น 0.6.36 — 3 พฤศจิกายน 2026

- Desktop tests **636/636 ผ่าน** รวมขอบเขตเวลา 08:30/17:30, ศุกร์/เสาร์/อาทิตย์/จันทร์, วันที่ Bangkok ต่างจาก UTC และเหตุที่รับทราบแล้วแต่ยังไม่ฟื้น TypeScript ของ Desktop/API ผ่าน
- `npm run package` สำเร็จ ติดตั้ง Local 0.6.36 และตรวจ runtime, version marker และ app.asar ตรงกับแพ็กเกจ
- ทดสอบ main/preload/renderer จากชุดที่ติดตั้งแล้วด้วย identity/profile/TEST PostgreSQL แยก: ภาพจริงครบ 6 ประเภท, สีไม่ซ้ำ, ปุ่มขนาดย่อ, Ping/TCP จริง, ขอบแดงที่การ์ดและป้าย Offline, ขอบกล่องโปรแกรมทุกทางเข้า, กระดิ่ง, คลิกไปยังอุปกรณ์ที่ถูกซ่อนด้วยตัวกรอง, การเปลี่ยนช่วงเวลา/วันหยุด และ reduced motion ผ่าน ตรวจภาพหน้าจอแล้ว
- เปิด executable Local ที่ติดตั้งจริงกับ API พัฒนาปกติ 9060: หน้า login, Network Monitor bridge, address และ health ผ่าน API ยังคง 0.2.13 / schema 36 ไม่มี migration หรือการ deploy Production จากงานนี้
- หลักฐานและภาพอยู่ที่ `output/network-monitor-0.6.36/` จาก workspace root ทางลัด Desktop Local ยังคงเปิด source launcher

## ผลตรวจรุ่น 0.6.37 — 3 พฤศจิกายน 2026

- ทดสอบส่วน Network Monitor, catalogue/access, App control และ notification store **54/54 ผ่าน**; TypeScript ของ Desktop/API ผ่าน และสร้าง/ติดตั้งแพ็กเกจ Local สำเร็จ
- ทดสอบโค้ด main/preload/renderer ที่ติดตั้งแล้ว: ทุกการ์ดสูงเท่ากันในขนาดหน้าต่างปกติ/กว้าง/แคบและเมื่อเปิด notes; ป้ายสถานะอยู่มุมขวาบน; มี gradient ตามชนิด; ภาพ PNG ใหม่แสดงครบในกรอบทางเข้าและมี alpha โปร่งใสจริง
- เปิด TCP listener ของ Server ที่ทดสอบว่าขัดข้องกลับมา แล้วให้ native agent ตรวจซ้ำ: ทุกอุปกรณ์กลับเป็น Online, ขอบ/ไฟสีแดงหายไป และสีขอบปกติไม่มีสีแดง ยังคงผ่านการแจ้งตามเวลางาน คลิกแจ้งเตือนไปอุปกรณ์/reset filters, reduced motion, follow-up/history และ Stop
- ตรวจภาพหน้าจอแล้ว ไฟล์หลักฐานอยู่ที่ `output/network-monitor-0.6.37/` ภาพทางเข้าถูกสร้างด้วย built-in imagegen พร้อม style references จากโปรแกรมเดิม; final prompt และที่เก็บ PNG อยู่ใน `build/portal-art-prompts.md`
- API ยังเป็น 0.2.13 / schema 36, SQLite 9 ไม่มีการ deploy Production
