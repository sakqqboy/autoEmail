# การติดตั้ง TCF Connect สำหรับพนักงาน 50 คน

## Production update — 3 พฤศจิกายน 2026

- เผยแพร่ Windows 0.6.42 / API 0.2.15 / schema 38 รวมงาน Local หลัง 0.6.30: Time Attendance, organization/access configuration, password reset policy และ IT-only Network Monitor/HPE/neon layout
- สำรองก่อน `/var/backups/tcf-connect/20261103T103546Z` และหลัง `/var/backups/tcf-connect/20261103T104143Z`; ตรวจ checksum และ pg_restore catalog ผ่าน โค้ด/env เดิมเก็บใต้ `/opt/tcf-connect/updates/release-0642/` ไม่ดาวน์โหลด secrets มายังชุดแจก
- ตรวจ checksum migrations 1–30 ตรงเดิมก่อนใช้ migrations 31–38; ไฟล์ API 134 ไฟล์ตรงกับ Local รวม production postinstall SDK patch บริการ API/PostgreSQL/Caddy ปกติ คง minimum client 0.6.3
- Windows tests 648 / API tests 980 ผ่าน; ตรวจ Ed25519, ZIP CRC/hash, public HTTPS download เต็ม, manual bootstrap และ installed Production startup ผ่าน เครื่องนี้อัปเดตอัตโนมัติจาก 0.6.30 เป็น 0.6.42 ได้จริง
- ชุดแจก `C:/Users/sakna/Desktop/TCF Connect 0.6.42/`; เครื่องที่มี updater ให้บันทึกงาน Quit แล้วเปิดทางลัด Production ใหม่ การเผยแพร่ไม่ยืนยันว่าเครื่องพนักงานทุกเครื่องอัปเดตแล้ว
- รักษาข้อมูล Production 201 directory profiles ไม่ย้าย Local/test DB หรือ snapshot; Network Monitor เริ่มทะเบียนใหม่และ session HPE แยกจาก Local ต้องเชื่อม HPE ใน Production ครั้งแรก
- ข้อจำกัดจริง: VPS อ่าน scanner ทั้ง TCF/IAPF ไม่ได้ (private/public TCP timeout จาก native reader) รุ่นนี้ใช้ scanner โดยตรงและไม่มี TCG fallback จึงทำให้ central Attendance unavailable จนแก้เส้นทางเครือข่าย/NAT/VPN ไม่มีการแก้ port forwarding ในงาน deploy นี้
- ไม่มีการส่งอีเมล สร้าง mailbox หรือ reboot อุปกรณ์จริงเพื่อทดสอบ หลักฐาน `output/production-0.6.42/`

## Production update — 22 ตุลาคม 2026

- Deploy Windows 0.6.22, API 0.2.6, schema 30 แล้ว; Home แสดงจำนวน At office ที่ตรวจสอบได้แม้รายชื่อ TCG กับ Employee Directory ไม่ครบตรงกัน พร้อมสถานะเตือน และไม่ลบคะแนนย้อนหลังเมื่อรายชื่อไม่ครบ
- สำรองก่อน deploy ที่ `/var/backups/tcf-connect/20261022T013744Z` และหลัง deploy ที่ `/var/backups/tcf-connect/20261022T014229Z`; โค้ด API รุ่นก่อนอยู่ที่ `/opt/tcf-connect/updates/release-0622/api-before`
- ตรวจ health/version, บริการ API/PostgreSQL/Caddy, ลายเซ็น Ed25519, SHA-256 และดาวน์โหลด ZIP เต็มผ่าน HTTPS แล้ว; บน VPS ตรวจ At office แบบอ่านอย่างเดียวได้ 31 จาก 71 คน โดยมี 7 คนไม่อยู่ในรายชื่อ attendance ของ TCG ณ เวลาตรวจ
- โปรแกรม Production ในเครื่องผู้ดูแลติดตั้ง 0.6.22 แล้ว ชุดเต็มและชุดอัปเดตสำหรับเครื่องอื่นอยู่ที่ `C:/Users/sakna/Desktop/TCF Connect 0.6.22/`; รุ่นที่มีระบบอัปเดตอัตโนมัติจะรับรุ่นใหม่เมื่อเปิดโปรแกรมรอบถัดไปหลังบันทึกงานและ Quit
- ทดสอบ Windows 607 รายการและ API 928 รายการผ่านก่อนเผยแพร่ ไม่ได้สร้างกล่องอีเมลหรือส่งอีเมลจริงเพื่อทดสอบ deployment

## Production update — 20 ตุลาคม 2026

- Deploy สำเร็จ: Windows 0.6.9, API 0.2.4, schema 30 เพิ่มหน้าแก้ข้อมูลทั่วไปหลังสร้างอีเมล แม้ยังไม่มี Employee Directory record พร้อมการเลือกขอคอมจาก IT; รวม IT Asset โฉมใหม่จาก schema 29
- Production ก่อนอัปเดตจริงอยู่ที่ Windows 0.6.8 / API 0.2.3 / schema 29; คง minimum client 0.6.3 ระหว่างแจกชุดอัปเดต
- สำรองก่อน deploy: `/var/backups/tcf-connect/20261020T075751Z`; หลัง deploy: `/var/backups/tcf-connect/20261020T080653Z`; API ก่อนหน้าอยู่ `/opt/tcf-connect/updates/release-069/api-before` และ `before-code.tar.gz`
- ตรวจ API health, version, สิทธิ์ของ endpoint ใหม่, release manifest Ed25519, SHA-256 และดาวน์โหลด ZIP เต็มผ่าน HTTPS จริงแล้ว; ทั้งสามบริการ API, PostgreSQL และ Caddy ทำงานปกติ
- ชุดแจกผู้ใช้: `C:/Users/sakna/Desktop/TCF Connect 0.6.9/TCF-Connect-0.6.9-Update.zip`; ผู้ใช้ที่ยังไม่มีระบบอัปเดตอัตโนมัติให้แตก ZIP, บันทึกงาน, Quit TCF Connect จาก tray แล้วเปิด Update.bat หนึ่งครั้ง ผู้ใช้รุ่นที่มีระบบอัปเดตแล้วจะได้รับ 0.6.9 เมื่อเปิดโปรแกรมรอบถัดไป
- ทดสอบ Windows 591 และ API 927 รายการผ่านก่อนเผยแพร่; ทดสอบ API จุดเปลี่ยนหลัง bump เวอร์ชันอีก 56 รายการ ไม่มีการสร้างกล่องอีเมลหรือส่งอีเมลจริงเพื่อทดสอบ deployment
- เครื่องผู้ดูแลยังเปิดโปรแกรม 0.6.8 อยู่ ณ เวลาตรวจ จึงไม่บังคับปิดหรืออัปเดตทับงานที่อาจค้างอยู่; ระบบจะอัปเดตเมื่อ Quit และเปิดใหม่

เวอร์ชัน 0.6.3 เปลี่ยนข้อมูลที่ต้องใช้ร่วมกันให้มีศูนย์กลางเดียว ได้แก่ Employee Directory, Home ของผู้ใช้, คิวส่งอีเมล คำขอคอมพิวเตอร์ และผลจากเครื่องสแกนนิ้ว ส่วน SQLite และข้อมูล Home เดิมในแต่ละเครื่องยังคงอยู่ระหว่างช่วงเปลี่ยนระบบ

## Production update — 19 ตุลาคม 2026

- Deploy สำเร็จ: Windows 0.6.7, API 0.2.2, schema 27 รวม App control, Reset email password, password handover ใน New Employee Computers และระบบอัปเดตอัตโนมัติ
- API health/database ปกติ; migrations 25–27 ผ่าน; คง minimum client 0.6.3 ระหว่างแจก bootstrap
- สำรองก่อน deploy: `/var/backups/tcf-connect/20261019T041723Z`; หลัง deploy: `/var/backups/tcf-connect/20261019T042056Z`; API เดิมอยู่ `/opt/tcf-connect/updates/release-067/api-before` และ `before-code.tar.gz`
- เผยแพร่ signed manifest ที่ `https://kpconnext.com/api/v1/client-updates/latest.json` หลังตรวจ ZIP บนเซิร์ฟเวอร์แล้ว; ดาวน์โหลด ZIP เต็มผ่าน HTTPS จริง ตรวจ Ed25519 และ SHA256 ผ่าน
- เครื่องผู้ดูแลติดตั้ง 0.6.7 และผ่าน startup gate แล้ว; app.asar SHA256 `2B93E5C5368C7BF9F8A1E0BCB27479F0F0ED9A4527B89F9D5A3658D82B200517`
- ชุดแจกผู้ใช้: `C:/Users/sakna/Desktop/TCF Connect 0.6.7/TCF-Connect-0.6.7-Update.zip`; แตก ZIP ปิดโปรแกรมแล้วเปิด Update.bat หนึ่งครั้ง จากนั้นอัปเดตอัตโนมัติก่อนเข้าใช้งาน
- ทดสอบ Windows 567 และ API 916 รายการผ่าน; ทดสอบ manual/automatic update และ rollback ในชุดจำลองแล้ว ไม่มีการสร้างกล่องอีเมลหรือส่งอีเมลจริงเพื่อทดสอบ deployment
- Password แสดงเฉพาะรายการที่สร้างสำเร็จหลังอัปเดตและร้องขอคอมพิวเตอร์จาก IT; รายการเก่าไม่มี password ให้กู้ย้อนหลัง
- รายละเอียดการลงลายเซ็น การอัปเดต และการกู้คืน: [AUTOMATIC-UPDATES.md](AUTOMATIC-UPDATES.md)

ข้อมูลเวอร์ชันและขั้นตอนด้านล่างเป็นบันทึกการติดตั้งก่อนหน้า ให้ใช้สถานะวันที่ 19 ตุลาคม 2026 ด้านบนสำหรับ release ปัจจุบัน

## โครงสร้างที่ต้องใช้

1. เครื่องเซิร์ฟเวอร์กลางหนึ่งเครื่องที่ทำงานตลอดเวลา
2. PostgreSQL หนึ่งฐานข้อมูลที่สำรองข้อมูลทุกวัน
3. TCF ASSET API ทำงานบน `127.0.0.1:9060`
4. Reverse proxy ที่มีชื่อ DNS และใบรับรอง HTTPS เช่น `https://connect.company.example/api/v1`
5. เครื่องพนักงานทุกเครื่องติดตั้ง TCF Connect 0.6.6 ซึ่งชี้ไป `https://kpconnext.com/api/v1` อัตโนมัติ การตั้งค่าที่ IT ระบุใน ProgramData หรือ environment มีผลก่อนค่าเริ่มต้น

ห้ามเปิดพอร์ต 9060 ออกอินเทอร์เน็ตโดยตรง ให้ reverse proxy เป็นจุดรับ HTTPS แล้วส่งต่อไปยัง `127.0.0.1:9060` เท่านั้น

## VPS สำหรับการนำขึ้นใช้งาน (7 ตุลาคม 2026)

- API กลาง: `https://kpconnext.com/api/v1` ผ่าน Caddy และใบรับรอง HTTPS
- Ubuntu 24.04, Node.js 24, PostgreSQL 17; API `0.2.1`, schema `24`, ขั้นต่ำ TCF Connect `0.6.3`
- `tcf-connect-api.service`, `postgresql@17-main.service` และ `caddy.service` เริ่มอัตโนมัติ; PostgreSQL กับ API ฟังที่ loopback เท่านั้น
- ค่าที่มีรหัสอยู่ใน `/etc/tcf-connect/`; ไฟล์กุญแจและข้อมูลคิวอยู่ใน `/var/lib/tcf-connect/` ห้ามคัดลอกไปเครื่องพนักงาน
- สำรองฐานข้อมูลและไฟล์เซิร์ฟเวอร์ทุกวันเวลา 02:00 น. กรุงเทพฯ ที่ `/var/backups/tcf-connect/` และทดสอบกู้คืนแล้ว มีสำเนาชั่วคราวบนเครื่องผู้ดูแลพร้อม checksum; ผู้ใช้ขอเลื่อนสำรองอัตโนมัตินอก VPS จึงยังมีความเสี่ยงหาก VPS เสียหายก่อนคัดลอกสำเนารอบใหม่
- ฐานข้อมูลกลางเริ่มใหม่ตามที่ผู้ใช้เลือก จึงไม่มีคำขออีเมลหรือค่าตั้งผู้ให้บริการจากฐานข้อมูลในเครื่องเดิม
- ทดสอบ THAI DATA และ DirectAdmin แบบอ่านรายการกล่องอีเมลจาก VPS ผ่านแล้ว โดย DirectAdmin กู้คืนเฉพาะค่าบัญชีที่เข้ารหัสจากระบบในเครื่องเดิมและเข้ารหัสใหม่ด้วยกุญแจของ VPS; จำนวนคอมพิวเตอร์ยังเป็น 0 และยังไม่ได้ทดสอบคำขอ HR ถึงการปิดงาน IT บนระบบกลางด้วยบัญชีจริง
- ข้อมูลเข้างานทั้ง TCF และ IAPF อ่านจาก TCG Workspace ตามที่ผู้ใช้เลือก ไม่ต้องใช้เครื่อง Windows เป็นตัวเชื่อมหรือตั้ง VPN เพิ่ม ทดสอบจาก VPS เมื่อ 7 ตุลาคม 2026 พบผู้ลงเวลา 51 จากพนักงานที่ใช้งาน 69 คน และจับคู่ได้ครบ หน้า TCF Connect ที่ติดตั้งบน Windows แสดง 51/69 ตรงกัน ตรวจชุดทดสอบที่เกี่ยวข้อง 25 รายการและ TypeScript ผ่าน สำรองข้อมูลหลังติดตั้งที่ `/var/backups/tcf-connect/20261007T081115Z`

ตรวจบริการโดยไม่ต้องเปิดข้อมูลลับ:

```bash
systemctl status tcf-connect-api postgresql@17-main caddy --no-pager
curl -fsS https://kpconnext.com/api/v1/health
curl -fsS https://kpconnext.com/api/v1/version
```

## การตั้งค่าเซิร์ฟเวอร์กลาง

คัดลอก `api/.env.production.example` เป็นไฟล์ที่เก็บนอก source code แล้วกรอกค่าจริงบนเครื่องเซิร์ฟเวอร์เท่านั้น จากนั้น:

```powershell
node --env-file=.env.production src/db/migrate.ts
node --env-file=.env.production scripts/import-desktop-directory.ts
node --env-file=.env.production src/main.ts
```

ข้อควรเก็บรักษาและสำรองพร้อมฐานข้อมูล:

- ไฟล์ `CONFIG_SECRET_KEY_FILE` เพราะใช้ถอดรหัสค่าผู้ให้บริการอีเมลที่เก็บใน PostgreSQL
- โฟลเดอร์ `DATA_DIR` เพราะมี PDF ชั่วคราวของคิวส่งอีเมล
- ไฟล์ environment จริง ซึ่งมีรหัสผ่าน SMTP และฐานข้อมูล

รหัสผ่าน SMTP ต้องอยู่บนเซิร์ฟเวอร์กลางเท่านั้น ไม่ติดตั้งลงเครื่องพนักงานและไม่ส่งผ่านแชตหรือ log

## การเปิดใช้งานเครื่องพนักงาน

ใช้ชุด `output/TCF-Connect-0.6.6-Windows.zip`: แตก ZIP ทั้งหมด ปิดโปรแกรม แล้วเปิด `TCF Connect/Install.bat` เมื่อติดตั้งแล้วพนักงานเปิดจากไอคอน TCF Connect บน Desktop และเข้าสู่ระบบด้วยบัญชี TCG Workspace ของตนเอง ไม่ต้องรัน `02-Connect-to-Server.cmd` หรือตั้ง URL แยก

เครื่องที่ติดตั้งและตั้งเซิร์ฟเวอร์กลางไว้แล้ว อัปเดตด้วย `app/release/TCF Connect Update/Update.bat` หลังปิดโปรแกรม ไม่ต้องรัน `02-Connect-to-Server.cmd` ซ้ำ

### ตัวติดตั้งและอีเมลส่วนกลางใน 0.6.6

- หลังเข้าสู่ระบบหรือกู้คืน session โปรแกรมตรวจ health/version/ตัวตน จากนั้นอ่านรายชื่อพนักงาน โครงสร้างองค์กร และค่าตั้งอีเมลจาก API กลางอัตโนมัติ ไม่มีการอัปโหลดฐานข้อมูลเครื่องใหม่ไปทับส่วนกลาง และไม่แอบใช้ฐานข้อมูลเก่าในเครื่องเมื่อส่วนกลางอ่านไม่ได้
- IT ตั้ง SMTP ที่ Configuration Reminders > 03 Email > Shared mail delivery ครั้งเดียว รหัสผ่านเข้ารหัสด้วย vault เดิมบน VPS ไม่ส่งกลับมายังเครื่องพนักงาน บัญชีของ HR อ่านสถานะได้แต่แก้/ทดสอบไม่ได้
- Endpoint `/mail-jobs/settings` รองรับ GET/PUT และ `/mail-jobs/settings/verify` รองรับ POST; คิวส่งอ่านค่าที่บันทึกเมื่อเริ่มทำงานและหลังรีสตาร์ต ส่งทีละฉบับเหมือนเดิม ไม่มีการส่งอีเมลจริงในการตรวจครั้งนี้
- ใช้ schema 24 เดิม ไม่ต้อง migration ใหม่ สำรอง code ก่อนอัปเดตที่ `/opt/tcf-connect/updates/user-installer-066/before-code.tar.gz`
- ก่อนส่งให้พนักงาน ยังต้องให้ IT กรอกบัญชีและรหัสผ่าน SMTP ส่วนกลางแล้วกด Save and check connection เซิร์ฟเวอร์เดิมไม่มีค่า SMTP จึงไม่อ้างว่าส่งอีเมลจริงพร้อมแล้ว
- ทดสอบ Windows 527 รายการผ่าน; API ที่เกี่ยวข้อง 9 รายการผ่าน รวมสิทธิ์ IT, การเก็บ ciphertext, ไม่ส่งรหัสผ่านกลับ, การโหลดค่าหลัง restart และการส่งตามลำดับโดยใช้ SMTP จำลอง
- ติดตั้งด้วย Install.bat บนเครื่องนี้แล้ว ตรวจ API จริง health/database ปกติ และหน้าแรกโหลด 51 / 2 / 69 อัตโนมัติ; `app.asar` ในเครื่อง ชุดเต็ม ชุดอัปเดต และ ZIP ตรงกัน SHA256 `F4ADA721EA19F00D67A6BC95E997C8F21E35D21854F9C13B7FED0A0C8052CCCF`

### หน้าแรกใน 0.6.5

- เพิ่มจำนวน Leave ใต้ At office และก่อน All ใช้ข้อมูลวันนี้จาก `/workforce/member-status` ชุดเดียวกับ Department Members อัปเดตทุก 60 วินาที หากข้อมูลไม่พร้อมแสดง `—` แทนการนับเป็นศูนย์
- Leave ใช้กรอบทองแบบ All เดิม ส่วน All เปลี่ยนเป็นกรอบและตัวเลขสีฟ้า ปรับระยะสำหรับหน้าต่างที่ใช้ Windows display scaling
- ติดตั้งบนเครื่องผู้ดูแลแล้ว ตรวจข้อมูลจริง At office 51, Leave 2, All 69 และกล่องไม่ทับปุ่มประกาศ ชุดทดสอบ 521 รายการ, TypeScript, package และ workforce home smoke ผ่าน
- ตรวจ `app.asar` ของชุดติดตั้ง ชุดอัปเดต และโปรแกรมในเครื่องตรงกัน: SHA256 `F88A3AC984432180560388A4C28B50FCEDC941309D5C8F37BB64F7B7CE413BB8`

### Department Members ใน 0.6.4

- ไฟบนรูปสมาชิกอ่านสถานะโปรไฟล์จาก `chat_presence` ชุดเดียวกับ Available / Online, Busy และ Offline ที่ผู้ใช้เลือก
- ข้อความใต้ไอคอนแชตอ่านข้อมูลของวันนี้จาก TCG Workspace: At office เมื่อมี clock-in, Leave เมื่อไม่มี clock-in และต้นทางแสดง On Leave, No record เมื่อไม่มีทั้งสองอย่าง การลารออนุมัติไม่นับเป็น Leave
- หากมีทั้งลงเวลาและลา แสดง At office; การเลือก Offline หรือ Busy ไม่เปลี่ยนสถานะเข้างาน
- Endpoint สำหรับพนักงานที่เข้าสู่ระบบ: `GET /api/v1/workforce/member-status`; ดึงเฉพาะรหัสผู้ใช้และสถานะ ไม่ส่งประเภทหรือเหตุผลการลาไปหน้าฝ่ายงาน
- ไฟโปรไฟล์อ่านใหม่ทุก 10 วินาที และทันทีหลังผู้ใช้บันทึกสถานะบนเครื่องเดียวกัน ข้อมูลการเข้างานเก็บ cache ไม่เกิน 60 วินาที ใช้วันตาม Asia/Bangkok
- เมื่ออ่านต้นทางไม่ได้ แสดง Unavailable แทน No record ส่วนไฟโปรไฟล์ยังอ่านได้จากฐานข้อมูลกลาง
- ติดตั้ง 0.6.4 บนเครื่องผู้ดูแลแล้ว ตรวจ hash ของ `app.asar` ตรงกับชุดพร้อมใช้ ชุดทดสอบ Windows ผ่าน 521 รายการ, API ที่เกี่ยวข้อง 15 รายการ และตรวจการเปลี่ยนไฟพร้อมตำแหน่งข้อความใต้แชตบนหน้าจอขนาด 1280/1000 ผ่าน ข้อมูลจริง ณ 7 ตุลาคม 2026: At office 51, Leave 2, No record 16

สำหรับผู้ดูแลที่ต้องการรันผ่าน PowerShell โดยตรง:

```powershell
& '.\Set-TCFConnectServer.ps1' -ApiUrl 'https://kpconnext.com/api/v1'
```

สคริปต์จะตรวจ `/health` และ `/version` ว่าฐานข้อมูลถึง schema 23 เป็นอย่างน้อย ก่อนสำรองค่าเดิมและเขียน `server.json` โปรแกรมต้องปิดและเปิดใหม่หนึ่งครั้งเพื่ออ่าน URL ใหม่ เครื่องผู้ดูแลปัจจุบันบันทึก URL นี้แบบถาวรแล้ว ก่อนเปิดใช้งานตัวส่งเอกสารต้องตั้งและทดสอบ SMTP ส่วนข้อมูลเข้างานตั้งให้อ่าน TCG Workspace ที่ VPS แล้ว

## ข้อมูลเข้างานจาก TCG Workspace

เส้นทางข้อมูล: เครื่องสแกน TCF / การลงเวลาของ IAPF → TCG Workspace → VPS `kpconnext.com` → TCF Connect บน Windows

ค่าบน `/etc/tcf-connect/api.env`:

```dotenv
WORKFORCE_ENABLED=true
WORKFORCE_SOURCE=tcg
TCG_WORKSPACE_API_URL=https://tcgworkspace.com
TZ=Asia/Bangkok
```

- อ่าน endpoint เดียวกับหน้าสรุปเข้างานของ TCG Workspace: `/api/public/todays-attendance?date=YYYY-MM-DD` แบบอ่านอย่างเดียว ไม่ต้องเก็บรหัสผ่าน TCG เพิ่ม
- จับคู่ด้วยรหัสผู้ใช้ของ TCG กับ Employee Directory กลาง รวมพนักงานที่ใช้งานทุกบริษัท ไม่จับคู่ด้วยชื่อ
- หน้าหลักของโปรแกรมขอข้อมูลใหม่ทุก 60 วินาที ข้อมูลจะใหม่เท่าที่ TCG Workspace ได้รับจากต้นทาง
- เวลาใน endpoint เป็นเวลาประเทศไทย โดยปัจจุบันละเอียดถึงนาที หากมาพร้อมกันในนาทีเดียวกันจะเรียงต่อด้วยรหัสพนักงานตามกติกาเดิม
- ผลรายวันและคะแนนอยู่ใน PostgreSQL กลาง อ่านย้อนหลังตั้งแต่ต้นรอบคะแนนที่ปิดล่าสุดถึงวันนี้ ข้อมูลวันก่อนหน้าเก็บในหน่วยความจำไม่เกิน 6 ชั่วโมงก่อนอ่านใหม่
- หากต้นทางอ่านไม่สำเร็จ ส่งวันที่ผิด หรือรายชื่อวันนี้ไม่ครอบคลุมพนักงานที่ใช้งาน ระบบรายงานว่าอ่านไม่ได้และไม่แทนที่คะแนนเดิมด้วยข้อมูลไม่ครบ
- Migration `024_workforce_refresh` เพิ่มสิทธิ์ DELETE เฉพาะตารางคะแนนที่ต้องแทนที่ทั้งชุดใน transaction สิทธิ์บัญชีฐานข้อมูลต่อ ledger และ audit ไม่เปลี่ยน
- ชุดติดตั้ง API ที่ตรงกับเซิร์ฟเวอร์: `deploy/tcf-asset-api-0.2.1-schema24.tar.gz`; ไม่ต้องติดตั้งโปรแกรม Windows ใหม่เพื่อเปลี่ยนแหล่งข้อมูลเข้างาน

## พฤติกรรมสำคัญ

- ทุกคนอ่าน Employee Directory ชุดเดียวกัน และ HR/ผู้ดูแลระบบเท่านั้นที่แก้โครงสร้างได้
- Tasks, Drafts, My Requests และรายการใช้งานโปรแกรมเก็บตามบัญชีผู้ใช้ใน PostgreSQL
- โปรแกรมอัปโหลด PDF ไปคิวกลางทีละไฟล์ เซิร์ฟเวอร์ส่งอีเมลทีละฉบับ
- ไม่มีการลองส่งซ้ำอัตโนมัติ หากเซิร์ฟเวอร์หยุดระหว่างส่ง รายการนั้นจะเป็น Failed เพื่อให้ผู้ใช้ตรวจและกด Send again เอง
- ปุ่ม Send again เป็นการยืนยันให้ส่งเอกสารเดิมซ้ำได้ ส่วนการรันปกติจะกันเอกสารซ้ำ
- เครื่องพนักงานที่ถูกตั้งค่าเป็นระบบกลางจะไม่ย้อนกลับไปอ่านเครื่องสแกนนิ้วจากเครื่องตัวเองหากเซิร์ฟเวอร์ขัดข้อง

## ลำดับนำขึ้นใช้จริง

1. สำรอง PostgreSQL และ `CONFIG_SECRET_KEY_FILE` บน VPS แล้วคัดลอกออกอีกเครื่องเป็นระยะจนกว่าจะเปิดสำรองอัตโนมัตินอก VPS
2. ติดตั้งฐานข้อมูลและ API กลาง แล้วรัน migration ถึง schema 24 (รวมคิวคำขอคอมพิวเตอร์ การ Pick และสิทธิ์ปรับปรุงผลเข้างาน)
3. ใช้ฐานข้อมูลใหม่ตามที่เลือกไว้ ให้บัญชีที่เข้าสู่ระบบซิงก์ Employee Directory จาก TCG Workspace แล้วตรวจจำนวนพนักงานและสิทธิ์ HR/IT; ไม่ย้ายคำขอหรือค่าตั้งเดิมจากเครื่องเก่า
4. ตั้ง SMTP บนเซิร์ฟเวอร์และทดสอบกับอีเมลภายในหนึ่งคน
5. เปิดส่วนข้อมูลเข้างานจาก TCG Workspace และตรวจเทียบทั้งสองสำนักงาน (ทดสอบบน VPS ผ่านแล้ว)
6. ทดลองกับเครื่อง HR/IT 3 เครื่องก่อน โดยให้ HR ส่งคำขอและ IT สองคนทดสอบการ Pick บนข้อมูลชุดเดียวกัน จากนั้นจึงแจก `server.json` และตัวติดตั้ง 0.6.3 ให้ครบ 50 เครื่อง

การย้อนกลับช่วงนำร่องทำได้ด้วยการนำ `%PROGRAMDATA%\TCF Connect\server.json` ออกและเปิดโปรแกรมใหม่ เครื่องนั้นจะกลับไปใช้บริการ local เดิม ข้อมูลส่วนกลางที่สร้างแล้วจะยังอยู่ใน PostgreSQL
