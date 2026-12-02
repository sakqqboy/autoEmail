# การอ่านข้อมูล TCG และโครงสร้างองค์กรของ TCF Connect

ตรวจสอบวันที่ 27 ตุลาคม 2026 จาก source `C:/MAMP/htdocs/TCGWorkspace`
(commit `d27d6454`) และฐานข้อมูลบนเซิร์ฟเวอร์ โดยไม่แก้บัญชีหรือสิทธิ์ใน TCG

## ช่องทางที่ตรวจพบ

API `GET /api/permissions` คืนทั้งตารางเฉพาะกลุ่มผู้ดูแล Open/People ส่วน Senior
ได้เฉพาะ 74 แถวของตนเอง และ `/api/reporting-structure` ตอบ 403 ตามสิทธิ์ปัจจุบัน
ดู `server/index.js:11065`, `server/roles.js` และ `server/permissions.js`

source มีเครื่องมือดูแลเซิร์ฟเวอร์ที่ `scripts/ops/backup_prod_db.py`
จึงใช้การเชื่อมต่อ SSH เดิมส่ง SELECT ไป PostgreSQL ใน `supabase-db` ได้
ตัวช่วยที่สร้างเพิ่มกำหนด `default_transaction_read_only=on`, `BEGIN READ ONLY`,
statement timeout และ `ROLLBACK` โดยเลือกเฉพาะคอลัมน์ที่จำเป็น ไม่สร้างไฟล์บนเซิร์ฟเวอร์
และไม่รันสคริปต์ backup/pull/restore เดิมซึ่งอาจแทนที่ฐานข้อมูลในเครื่อง

**ฐานข้อมูลที่ตั้งใน `server/.env` เป็นสำเนาเก่า:** ตรวจพบพนักงาน 155 คนและตารางสิทธิ์
รุ่นเก่า จึงไม่ได้ใช้สำเนานั้นเป็นข้อมูลล่าสุด ส่วนข้อมูลบนเซิร์ฟเวอร์อ่านได้ครบ
โดยไม่ต้องให้ผู้ใช้เปลี่ยนไปล็อกอิน TCG ด้วยบัญชีผู้ดูแล

## วิธีใช้ซ้ำ

บันทึกเป็น skill ที่
`C:/Users/sakna/.codex/skills/tcg-workspace-admin-read/SKILL.md`
พร้อมตัวช่วยอ่านข้อมูล ทดสอบการไม่ส่งออกข้อมูลลับ และ public SSH host-key pin
รหัสผ่านยังอ้างอิงจากการตั้งค่าใน source เดิม ไม่คัดลอกเข้ามาใน skill หรือ TCF Connect

```powershell
python C:\Users\sakna\.codex\skills\tcg-workspace-admin-read\scripts\read_snapshot.py --source-root C:\MAMP\htdocs\TCGWorkspace --output C:\Users\sakna\Desktop\autoEmail\output\tcg-people-YYYYMMDD-HHMMSS.json
```

เลือกชื่อไฟล์ใหม่ทุกครั้ง ตัวช่วยไม่เขียนทับไฟล์เดิม ใช้ `--inspect-only` ถ้าต้องการ
ตรวจเฉพาะโครงสร้างคอลัมน์ โปรแกรมตรวจปลายทางกับ DNS ของ TCG และเก็บ public key
เมื่อเชื่อมต่อครั้งแรก จากนั้นจะไม่ยอมรับ key ที่เปลี่ยนไปโดยเงียบ ๆ
การ pin ครั้งแรกเป็น first-use pin ไม่ใช่การยืนยัน key ย้อนหลังจากแหล่งอิสระ

วิเคราะห์ role catalogue และเงื่อนไขจาก source ที่ pull มา โดยไม่เริ่มเซิร์ฟเวอร์ TCG:

```powershell
node C:\Users\sakna\.codex\skills\tcg-workspace-admin-read\scripts\analyze_snapshot.cjs C:\MAMP\htdocs\TCGWorkspace SNAPSHOT.json NEW-POLICY.json
```

การนำเข้า TCF Connect เป็นอีกขั้นหนึ่งที่เขียนเฉพาะฐานข้อมูล Local:

```powershell
cd C:\Users\sakna\Desktop\autoEmail\tcf-asset\api
node --env-file-if-exists=.env.local scripts/import-tcg-snapshot.ts SNAPSHOT.json NEW-POLICY.json
```

ตัวนำเข้าปฏิเสธฐานข้อมูลที่อยู่นอก localhost ใช้บัญชีแอปของ TCF และ audit ผู้ดูแล
ที่ตั้งไว้ เก็บ manual assignment/โครงสร้างที่แก้ใน Local และไม่ลบพนักงานเดิมที่ไม่อยู่ในชุดใหม่

## ข้อมูลที่ยืนยันได้

ชุดจากเซิร์ฟเวอร์เวลา 11:18 น. มี:

- พนักงาน 196 คน: Active 65, Resigned 131
- รหัสเชื่อม Finger scan 182 คน ไม่มีรหัสซ้ำในชุดนี้; พนักงาน Active 64 คนมี binding
- บริษัท 6 แห่ง แผนก 9 แห่ง ทีม 13 ทีม และ membership รวม 97 รายการ
- approval configuration 87 รายการ แยกจากสายผู้บังคับบัญชา
- บทบาทที่ประกาศใน source 9 แบบ รวม Super Admin ที่ใช้ code override
- ตารางสิทธิ์ 592 แถว: 8 บทบาท × 74 resources และ 7 action columns
- 115 คนไม่มี job title; ชื่อ job title ที่ไม่ว่างมี 14 แบบหลังปรับช่องว่าง/ตัวพิมพ์เพื่อจับคู่

`role` คือบทบาทสิทธิ์ ส่วน `position` เป็นชื่อตำแหน่งงาน `designation` เก่าอาจเป็นชื่อ role
ที่เลิกใช้แล้ว จึงไม่นำมาทดแทน job title ช่องว่างยังเป็นช่องว่าง ไม่ใส่ role ลงไปแทน
สิทธิ์ที่ใช้จริงของ TCG ยังมี code floors, ceilings และ ownership checks ประกอบ
จึงไม่ถือว่า checkbox ในตารางเพียงอย่างเดียวเป็นคำตอบของทุก endpoint

## การทำงานใน Local 0.6.34

- PostgreSQL ของ TCF มีรายชื่อ 197 รายการ รวมรายการเดิมที่เก็บไว้ 1 รายการ ซึ่งไม่อยู่
  ใน master ที่อ่านล่าสุด จึงยังมี Active 66 ตามสถานะที่เก็บไว้; ไม่สรุปเองว่ารายการนั้นลาออก
- หน่วยตั้งต้นเดิมที่ไม่มีผู้ใช้งาน 11 หน่วยอยู่ในสถานะ Archived ไม่ลบประวัติ
  การรวมรหัสบริษัทเก่าใช้ legal entity ID ที่ตรงกับต้นทางเท่านั้น ย้ายจุดอ้างอิง
  1 รายการโดยรักษาสถานะ manual assignment ไว้ โครงสร้างที่ใช้งานมี 6 บริษัท 9 แผนก 13 ทีม
- SQLite schema 9 เก็บสำเนารายชื่อ/catalog/summary แยกตามบัญชี และบันทึก raw scans
  เป็นประวัติต่างหาก ไม่ต้องกดซิงค์ TCG เพื่อให้เวลาสแกนปรากฏ
- เวลาเข้างานมาจาก native Finger scan เท่านั้น TCG ใช้สำหรับการเข้าสู่ระบบ
  รายละเอียดพนักงาน และข้อมูลอื่นที่ยังเป็นของ Workspace เช่นใบลา
- เมื่อพบ device user ID ที่ยังไม่มี metadata ระบบเข้าคิวอ่าน `/api/employees`
  และ `/api/items/employees/:id` อัตโนมัติ ใช้ ID ที่ได้จาก roster จริง มีการรวมงานซ้ำ
  จำกัดการอ่านพร้อมกัน มี timeout และ retry cache โดยไม่เก็บ bearer token ลงฐานข้อมูล
- การคล้ายกันของรหัสช่วยจัดลำดับคำขอเท่านั้น การจับคู่ต้องใช้ binding ที่ตรงจริง
  ไม่ตัด TH/TCF หรือตัวเลขศูนย์จากรหัสเพื่อสรุปตัวบุคคล และไม่ใช้ชื่อคล้ายกัน
- internal terminal UID กับ device user ID เป็นคนละค่า และไม่ถือว่า UID เป็น employee ID
- หน้ารายการสแกนอ่านชื่อจาก SQLite และเติมชื่อหลัง lookup อัตโนมัติ รหัสที่ไม่พบหรือซ้ำ
  ยังแสดงเป็น Unmatched พร้อมเก็บ raw scan ไม่ใส่ชื่อที่คาดเดา
- การกด Sync from TCG Workspace ยังคงเป็นการรีเฟรชข้อมูลพนักงานทั้งชุดโดยผู้มีสิทธิ์
  ไม่ใช่เงื่อนไขก่อนดู attendance

## ตั้งค่าโครงสร้างและสิทธิ์

เปิด Employee Directory → Organization settings:

- Unit types กำหนดชื่อประเภทได้เอง โดยเลือกความหมาย ROOT/ENTITY/UNIT/TEAM
- Organization units กำหนด parent และลำดับชั้นได้หลายแขนง พร้อมป้องกันวงวนและการ archive
  หน่วยงานที่ยังมีบุคลากรใช้งาน การแก้ Local จะไม่ถูก sync เขียนทับ
- Job positions มีชื่อ code และลำดับสำหรับโครงสร้าง การเพิ่มลำดับไม่ได้เพิ่มสิทธิ์
- Access profiles กำหนด SELF/REPORTS/UNIT/SUBTREE/TEAM/ALL สำหรับ attendance
  และสิทธิ์ workflow ที่เกี่ยวข้อง ผู้ดูแลผูกโปรไฟล์กับพนักงาน ตำแหน่ง source role
  หน่วยงาน subtree หรือ functional department ได้
- ผู้มีสิทธิ์จัดโครงสร้างแก้หน่วยงานและตำแหน่งได้ การแก้โปรไฟล์/ผูกสิทธิ์เป็น SYS_ADMIN
  และไม่สามารถสร้าง SYS_ADMIN ผ่านโปรไฟล์เหล่านี้ได้
- ทุกการแก้ตรวจ version ที่เปิดอ่าน มี audit และไม่ใช้ approver เป็น line manager อัตโนมัติ
- TCG source permissions เป็นข้อมูลอ้างอิงแยกจากสิทธิ์ Local ไม่เขียนกลับหรือยกสิทธิ์บัญชี TCG

การยืนยันสิทธิ์ยังต้องใช้ session ที่ถูกต้อง ข้อมูล cache ไม่ข้ามการปฏิเสธสิทธิ์จากเซิร์ฟเวอร์
การทดสอบเครื่องจริงยืนยัน HQ บน LAN; เครื่อง IAPF ยังต้องเข้าถึงเครือข่ายของสาขานั้น

หลักฐานและ snapshot อยู่ที่ `../../output/org-platform-0.6.34/` ข้อมูลพนักงานเป็นข้อมูลภายใน
และไฟล์เหล่านี้ไม่ได้รวมในชุดติดตั้ง
