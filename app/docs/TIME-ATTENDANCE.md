# Time Attendance — Local 0.6.33 / API 0.2.11

## Local office collector — 16 November 2026

Run `attendance-collector/Launch Local.cmd` from the workspace root (or the
`TCF Attendance Collector - Local` desktop shortcut). The source collector reads
TCF `192.168.1.163:4370` on the physical LAN and sends raw scans through its
loopback API to PostgreSQL `127.0.0.1:5440/tcf_attendance_local`.
It uses no TCF Production API, VPN, SSH or production installer.

Home **At office** in Dev reads the same collector database through the normal
authenticated Local API (`127.0.0.1:9060`). Enable
`LOCAL_ATTENDANCE_DATABASE=tcf_attendance_local` in the API's `.env.local`.
The dedicated connection enforces PostgreSQL read-only mode and is accepted
only in Development with loopback API/database addresses. Home refreshes read
stored scans and collector heartbeat; they do not open a scanner or resolve
TCG profiles. Unmatched IDs, including the held IAPF ID `6016`, remain excluded
from the matched attendance count.

Local Home uses an authenticated event stream from the Local API. PostgreSQL
notifies it after a raw scan or matched employee profile commits; the desktop
then reads a fresh ledger snapshot without the 60-second presence cache.
Rolled-back changes emit no event. The stream reconnects with current sign-in
and refreshes after reconnect; the existing one-minute read remains a recovery
and date-rollover fallback. Credentials stay in the desktop main process.
The collector wakes its uploader on a new live scan and preserves retry delays
on failures. Local notification triggers are installed by the collector's
Local launcher, outside Production migrations.

Missing identities are resolved through read-only TCG Workspace HTTPS using the
current Windows user's encrypted TCF Connect Local sign-in. Existing Local
profiles are skipped. Candidate TCG IDs come from
`attendance-collector/.local/tcg-identity-index.json`; a directory list read is
allowed only when a missing scanner ID has no candidate in that index. Every
candidate is checked against a fresh exact scanner binding before the API writes
its profile. The index stores ID references, never cached employee names or
credentials. Ambiguous bindings and employees assigned to the other scanner's
company remain unmatched. Raw scans are retained even if TCG is unavailable.

The collector displays the TCG read status and names confirmed by the Local API.
If sign-in expires without a remembered credential, sign in to TCF Connect Local;
the collector retries pending metadata automatically. The Local operator uses
the reserved `LOCAL-COLLECTOR` code so it cannot occupy a real employee's code.
Simulation remains separate (`Launch Local.cmd`'s underlying launcher with
`--simulate`, database `tcf_attendance_dev`).

## สถานะ Production — 3 พฤศจิกายน 2026

เผยแพร่รวมใน Desktop 0.6.42 / API 0.2.15 / schema 38 แล้ว API ใช้ scanner โดยตรง (`WORKFORCE_SOURCE=scanners`, `TZ=Asia/Bangkok`) และไม่มี TCG fallback ตรวจ native reader จาก VPS จริงพบ timeout ทั้ง TCF/IAPF ที่ private/public endpoints จึงยังอ่าน central Attendance ไม่ได้จนแก้เครือข่าย/NAT/VPN ระบบแสดง unavailable ไม่แทนข้อมูลที่อ่านไม่ได้ด้วยศูนย์ Windows Time Attendance เก็บ raw scans ใน SQLite ของเครื่องตนเอง ยังไม่มี relay raw scans ไป VPS ไม่อ้างว่าข้อมูล Windows ทำให้หน้า Home กลางพร้อมใช้แล้ว หลักฐาน `output/production-0.6.42/scanner-preflight.json`

ผลทดสอบและข้อจำกัดรุ่นปัจจุบัน: [LOCAL-0.6.33-HANDOFF.md](LOCAL-0.6.33-HANDOFF.md)

เพิ่มโปรแกรมใน HR → Internal programs → Time Attendance ใช้กรอบ PageFrame
พื้นหลังวงจรและสีจาก tokens.css ร่วมกับ TCF Connect ทั้งหมด ภาพประกอบ terminal
เป็น SVG ภายในโปรเจกต์ ใช้โทน navy / cyan / gold และรองรับ reduced motion
ข้อความหน้าจอเป็นภาษาอังกฤษตามข้อกำหนดโปรเจกต์

## วิธีใช้

เปิด `Launch Local.cmd` ของ app เพื่อใช้โค้ดพร้อม live updates ลงชื่อเข้าใช้
แล้วเลือก Time Attendance จาก HR หรือ View all programs

1. ค่าเริ่มต้นคือ `192.168.1.163:4370` และ Comm Key ว่างเท่ากับ 0
   เครื่อง MB40-VL(ZAM180)[WIFI] ที่ทดสอบอ่านได้ด้วยค่า 0; ค่า 3010 ที่เคยให้มา
   ถูกเครื่องปฏิเสธ จึงไม่ใช้เป็นค่าเริ่มต้น
2. เปิดหน้า Time Attendance แล้วเชื่อมต่อและอ่านรายการทันทีตามค่าที่บันทึกไว้
   ไม่ต้องกด Connection / Test / Start ก่อน การอ่านอัตโนมัติทำต่อระหว่างเปลี่ยนหน้า
   หากแก้ connection settings ค่าที่ถูกต้องจะบันทึกและเชื่อมต่อใหม่หลังหยุดพิมพ์ 0.9 วินาที
3. ค่าเริ่มต้นอ่านทุก 60 วินาทีหลังรอบก่อนเสร็จ เครือข่ายหลุดจะลองใหม่อัตโนมัติ
   หาก key ผิดหรือสิทธิ์ถูกยกเลิกจะหยุดและแจ้งสาเหตุ ปุ่ม Stop หยุดรอบถัดไปได้
   การกด Sync records เพื่ออ่านทันทีจะคงโหมดอัตโนมัติที่เปิดอยู่
4. เลือก Today, This week, All records หรือช่วงวันที่ แล้วค้นหาด้วย employee ID / UID
   ตารางแบ่งหน้า 100 รายการ Export CSV ส่งออกทุกรายการที่ตรงตัวกรอง
   ไม่จำกัดแค่หน้าที่เปิดอยู่ ไฟล์เป็น UTF-8 BOM พร้อมป้องกัน CSV formula injection

การเชื่อมต่อ IP ภายในต้องใช้คอมพิวเตอร์ที่เข้าถึงเครือข่ายนั้นได้ เช่น LAN หรือ VPN
Public IP และ NAT เป็นการตั้งค่าของระบบเครือข่ายแยกจากโมดูลนี้

## ข้อมูลและสิทธิ์

ใช้ MIT `@graphland/zkteco@0.1.0` ที่มีอยู่แล้วในโปรเจกต์ เชื่อมต่อจาก Electron main
และรองรับ TCP/UDP ตาม SDK อ่านเฉพาะข้อมูลเครื่องและรายการเวลา ไม่มีคำสั่งลบรายการ
แก้เวลา เปลี่ยนค่าปลายทาง หรือดาวน์โหลด fingerprint templates

Comm Key อยู่ในหน่วยความจำเท่านั้น ไม่ส่งไป API ไม่บันทึก settings/database และล้างเมื่อ
sign out ค่าว่างใช้ key ใน session เดิม หรือ 0 เมื่อเริ่ม session ใหม่
ถ้าต้องการล้าง key เดิมให้ระบุ 0 โดยตรง

ตั้งแต่ 0.6.33 ไม่มีการเรียกข้อมูลลงเวลาที่ประมวลผลจาก TCG ในเส้นทางใช้งานจริง
Attendance Record, profile attendance และ PDF อ่าน `/workforce/attendance` จาก API Local
API เชื่อมต่อ finger scanners โดยตรง แชร์ผลอ่าน 60 วินาทีและรวมคำขอที่อ่านพร้อมกัน
Home และสถานะลงชื่อของสมาชิกใช้ scanner ชุดเดียวกัน แม้ env เดิมตั้ง source เป็น tcg
ข้อมูลวันลา รูปพนักงาน และการยืนยันตัวตนยังใช้ Workspace ตามหน้าที่เดิม
การซิงค์ Employee Directory / Workspace ยังคงเกิดจากการกดเท่านั้น

รายงานจับคู่ terminal ID ที่บันทึกใน directory จากการซิงค์โดยผู้ใช้
หรือใช้ employee code ตาม alias TH/TCF เดิมเมื่อไม่มี binding; ID ที่ซ้ำกันจะไม่จับคู่
รวม timestamp ซ้ำและใช้ scan แรก/สุดท้ายของวันกรุงเทพฯ แสดงเป็น scan span
ไม่เดาชั่วโมงสุทธิ การสาย หรือขาดงานโดยไม่มีตารางงาน ประวัติพนักงานที่ออกแล้วยังคงอ่านได้
API บังคับสิทธิ์ self/team/HR และ HR-only mail scope; source ที่อ่านไม่ได้แจ้งชัดเจน

SQLite migration 8 เก็บต่อบัญชีผู้ใช้และแยก endpoint ป้องกันรายการซ้ำด้วย
IP / port / employee ID / UID / เวลาเครื่อง / verification code / punch code
เวลาเครื่องเก็บตามค่าหน้าปัด โดยไม่แปลงเป็น UTC ส่วนสถิติ Today ใช้วันของกรุงเทพฯ
verification/punch codes คงค่าดิบไว้ เพื่อไม่เดาความหมายเข้าออกของ firmware ต่างรุ่น

IPC ตรวจ sign-in, สิทธิ์ HR / SYS_ADMIN / temporary full access ตามระบบเดิม
และ App control ก่อนเข้าถึงเครื่องหรือข้อมูล ตรวจสิทธิ์ซ้ำก่อนบันทึกหลังอ่านเสร็จ
Sign out จะหยุด polling และทิ้งผลจากงานที่ยังอ่านไม่จบ งานอ่านทำพร้อมกันไม่ได้

Provider configuration ของ DirectAdmin / THAI DATA ตรวจ connection อัตโนมัติเมื่อเปิด
SMTP ที่ตั้งค่าแล้วตรวจอัตโนมัติเมื่อเปิดและหลังบันทึก โดยคงสิทธิ์ให้ IT ตรวจ SMTP ส่วนกลาง
Email for New Employee และ Asset ใช้การเชื่อมต่ออัตโนมัติเดิม ไม่มีการส่งอีเมลในการตรวจ

API เพิ่ม GET `/workforce/attendance`; API schema ยังคง 30
Windows Local เป็น 0.6.33 และ API Local เป็น 0.2.11 ทั้ง package และ API_VERSION
Production ยังเป็น Windows 0.6.30 / API 0.2.8 ตามคำสั่งพัฒนาบน Local

## การตรวจสอบรุ่นก่อนหน้า (0.6.32)

Desktop มีผลผ่านครบ 608 test cases จาก full run และ focused runs:
full run 603 กรณีผ่าน 600 และ updater 3 กรณีเกิน timeout 5 วินาทีบน Windows
เมื่อรัน updater ชุดเดิมด้วย 30 วินาทีผ่านทั้งหมด 10 กรณี จากนั้น final Time Attendance
9 กรณีและ IPC authorization 4 กรณีผ่าน รวม 608 กรณีที่ไม่ซ้ำกัน
ไม่มีการเปลี่ยน implementation ของ updater

ตรวจ typecheck ทั้ง main/renderer ผ่าน และ `npm run package` สร้าง Local installer ผ่าน
API typecheck และ App control integration 3 กรณีผ่านหลังเพิ่ม module และแก้เวอร์ชัน
ชุดทดสอบ API ใช้ tcf_asset_test บน localhost แยกจากฐานข้อมูลพัฒนาและ production

SDK ทดสอบอ่าน terminal จริงผ่าน TCP และพบมากกว่า 40,000 รายการ
ทดสอบ UI ของชุดติดตั้งผ่าน IPC/SQLite จริงกับ API Local โดยใช้โปรไฟล์ QA แยก
ไม่มีการคัดลอกข้อมูลทดสอบไปยัง production หรือสร้าง production release
ชุดติดตั้ง 0.6.32 อ่านเครื่องจริงได้ 40,297 รายการ ส่งออก CSV ครบ 40,297 แถว
ผ่านการเปลี่ยนหน้า เปิด–หยุด auto sync และดึงซ้ำเพิ่ม 0 รายการ
ตรวจหน้าต่าง 1440 และ 1120 พิกเซลไม่มี horizontal overflow
ไฟล์ build main/preload/renderer ทั้ง 54 ไฟล์ตรงกับ ASAR ที่ติดตั้ง
runtime ตรงกับแพ็กเกจ และ ZIP ผ่าน CRC ตรวจ Production main เทียบกับ snapshot
ก่อนงานแล้วไม่เปลี่ยนแปลง ผลสุดท้ายและคู่มืออยู่ในเอกสารส่งมอบของงานนี้
# Local TCF checkout and OT — 16 November 2026

For TCF scans, the Bangkok-day rule treats a scan at or after 17:30 as a
checkout. The latest qualifying scan is the reported checkout; scans before
17:30 cannot end the workday. OT is the elapsed time from 18:00 to that latest
scan, with zero OT at exactly 18:00. Repeated scans do not add extra time and
17:30–18:00 is excluded from OT. An evening-only record retains its checkout
and OT with a missing-clock-in flag. Raw timestamps remain unchanged.

Local Home removes checked-out people from At office when their scan is
committed, and lists them under Checked out with the checkout time and OT.
Attendance Record and PDF reports show OT separately. Local attendance reads
the same read-only tcf_attendance_local ledger as Home, while authorization
continues to use the caller on the main Local API. Company matching and the
unresolved 6016 cross-company scan remain unchanged. IAPF rules are unchanged.
Work starts at 08:30. In Local Attendance Record, select **Overnight OT** for
the employee's workday to assign next-day scans from 00:00 through 05:59:59
to that workday. OT continues from 18:00 to the latest assigned checkout;
05:00 next day is 11 hours, displayed as `05:00 (+1 day)`.
Without the flag, an early scan is a new-day arrival only when the preceding
day already has a same-day checkout. Otherwise it stays **Pending review**,
with no inferred arrival or additional OT. Expand the day's early scans to
choose **New-day clock-in**, **Previous-day checkout**, or **Automatic / pending**.
An explicit scan choice takes priority over the overnight flag. At 06:00 the
ordinary new-day rule applies. Scan spans include breaks and are not net paid hours.

Writes require Full access to Time Attendance and the existing employee
visibility scope; company boundaries remain enforced. Options and review
decisions have revisions and actor audit records in the main Local database.
The collector's scan database remains read-only from Home and reports.
Committed choices notify Home immediately. No Production writer is enabled.
At office resets at 00:00 Asia/Bangkok, including an already-open Home page.
People without a checkout scan remain counted until that boundary; their
previous day's record keeps Missing clock out and no inferred checkout or OT.
The reset clears the day's display, not stored scans. A late response from
yesterday cannot restore its count. Resume/focus rechecks the Bangkok date;
an unavailable collector remains visibly stale even when today's ledger is empty.
No Production deployment or installer is part of this Local change.

