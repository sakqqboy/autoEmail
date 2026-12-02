# Local 0.6.33 / API 0.2.11 — 27 ตุลาคม 2026

## พร้อมใช้

- เปิดจาก `C:/Users/sakna/Desktop/autoEmail/app/Launch Local.cmd`
  ทางลัด Desktop / Start Menu `TCF Connect - Local` ชี้มาที่ source launcher นี้
- ชุดติดตั้งอยู่ที่ `app/release/TCF Connect Local/Install.bat`
  ติดตั้งแล้วที่ `%LOCALAPPDATA%/Programs/TCF Connect Local`
- หากยังเปิดโปรแกรมเดิม ให้รักษางานไว้แล้วออกด้วย Quit TCF Connect จาก tray
  ก่อนเปิดใหม่ เพื่อโหลด main process และ SDK รุ่นใหม่ ไม่มีการบังคับปิดหน้าต่างเดิม
- API พัฒนา `http://127.0.0.1:9060/api/v1`, PostgreSQL พัฒนา และ profile
  `tcf-connect-local` ยังคงเดิม SQLite migration 8 / API schema 30
  Production ยังเป็น Windows 0.6.30 / API 0.2.8 ไม่มีการ deploy

## สิ่งที่เปลี่ยน

Time Attendance เชื่อมต่อและอ่านทันทีเมื่อเปิดหน้าตามค่าที่บันทึกไว้
แก้ค่าที่ถูกต้องแล้วจะบันทึกและเชื่อมต่อหลังหยุดพิมพ์ 0.9 วินาที
อ่านต่อเมื่อเปลี่ยนหน้า ลองใหม่เมื่อเครือข่ายขัดข้อง และคงโหมดอัตโนมัติเมื่อกดอ่านทันที
Comm Key อยู่ใน memory และล้างเมื่อ sign out ตามข้อกำหนดเดิม

DirectAdmin / THAI DATA ตรวจ connection ที่บันทึกไว้เมื่อเปิดหน้า configuration
SMTP ที่ตั้งค่าแล้วตรวจเมื่อเปิดและหลังบันทึก โดยคงสิทธิ์ให้ IT ตรวจ SMTP ส่วนกลาง
Asset และ Email for New Employee ใช้การเชื่อมต่ออัตโนมัติเดิม
การตรวจ connection ไม่ส่งอีเมล การซิงค์ Workspace / Employee Directory ยังต้องกด

Attendance Record, profile attendance, Attendance Mail Sender, Home arrivals และ
สถานะลงชื่อสมาชิกใช้ finger scan โดยตรง ไม่มี fallback ไปหา TCG clock-ins
ข้อมูลวันลา รูปพนักงาน และการยืนยันตัวตนยังใช้ Workspace ตามหน้าที่เดิม
รายงานแสดง scan แรก/สุดท้ายและ scan span ไม่เดาการสาย/ขาดงานหรือหักเวลาพัก
ประวัติพนักงานที่ออกแล้วยังเปิดให้ HR ดูได้ และ API บังคับ self/team/HR scope

SDK patch แก้ TCP socket timeout ที่เดิมเพียง emit event แล้วรอ OS ต่อ
และใช้ large-history patch เดียวกันทั้ง desktop กับ API
API ใช้ `npm run postinstall` ผ่าน `scripts/patch-zkteco.cjs` ซึ่งใช้ Node อย่างเดียว
จึงทำงานเมื่อ `npm ci --omit=dev` ได้ด้วย ต้องเก็บ `api/patches/` และ script นี้ใน
source ที่นำไป deploy ครั้งต่อไป ไม่มีการสร้าง server archive ในงานนี้

## หลักฐานการตรวจ

- Desktop full run ผ่าน 610 กรณี และชุดสุดท้ายที่เปลี่ยนผ่าน 20 กรณี
  รวมกรณีที่ไม่ซ้ำกัน 613 กรณี Typecheck main/renderer และ Local packaging ผ่าน
- API full run ผ่าน 937 กรณี พร้อม focused runs สำหรับ scanner, ข้อมูลย้อนหลัง,
  สิทธิ์, directory binding, timeout และ OpenAPI ที่อัปเดต ผ่านทั้งหมด
  รวมกรณีที่ไม่ซ้ำกัน 942 กรณี API typecheck ผ่าน
- ทดสอบ patch installer ซ้ำสองครั้งได้ผลเดิม และตรวจ SDK implementation สองฝั่งตรงกัน
  โดยยอมรับความต่าง newline ท้ายไฟล์เท่านั้น
- ทดสอบ installed main/preload/renderer กับ SDK จริง อ่าน HQ ได้ 40,393 รายการ
  เปิดหน้าแล้วเริ่มเอง ดึงซ้ำเพิ่ม 0 รายการและยังเปิด automatic อยู่
  Attendance Record / profile ส่งข้อมูล source `finger-scan` และไม่เรียก TCG processed attendance
  ไม่เกิดคำขอซิงค์ Workspace และ DOM ไม่มี horizontal overflow
- ตรวจ build ภายใน ASAR 54 ไฟล์และไฟล์ติดตั้ง 135 ไฟล์ตรงกับ Local package
  runtime และ SDK patch ตรงกัน Production ASAR hash ไม่เปลี่ยน
- หลักฐานเครื่องอ่านและแพ็กเกจอยู่ที่ `output/auto-connection-0.6.33/`
  `installed-verification.json` และ `package-verification.json`

## ข้อแตกต่างของสภาพทดสอบ

HQ ทดสอบกับเครื่องจริงผ่าน ส่วน IAPF ยังติดต่อไม่ได้จากเครือข่ายเครื่องนี้
ระบบส่งคืน HQ พร้อมแจ้ง source IAPF ว่า unavailable หลังหมดเวลาที่กำหนด
ยังไม่ได้ยืนยันการอ่านเครื่อง IAPF จริง

Session ที่คัดลอกจาก Local สำหรับ QA ไม่สามารถ restore เป็น signed-in session ได้
จึงใช้ identity จำลองใน API ที่รันด้วย implementation เดียวกัน บน test database
และพอร์ต loopback แยก โดยอ่าน HQ จริง ไม่ใช้ production และไม่แก้ session ผู้ใช้
API พัฒนาจริงที่ 9060 ตรวจ health/version ผ่านเป็น 0.2.11/schema 30
ยังไม่ได้ทดสอบ end-to-end ด้วยบัญชีผู้ใช้จริงหลังลงชื่อเข้าใหม่

SMTP พัฒนายังเป็น delivery not-configured จึงไม่ได้ทดสอบ sign-in SMTP จริง
Provider/SMTP ใช้ contract และ permission checks เดิมที่ผ่านชุดทดสอบ
การรัน installed code ใน QA แยกมีข้อจำกัดเรื่อง tray icon path ของ harness;
ไฟล์ icon และทรัพยากรชุดติดตั้งจริงผ่านการตรวจเทียบครบแล้ว

การลบโฟลเดอร์ชั่วคราว `tcf-auto-connect-qa-*` ใน Windows Temp ถูกระบบอนุมัติ
อัตโนมัติปฏิเสธด้วยข้อความ `blocked by policy` แม้ตรวจยืนยัน path และไม่มี process
ใช้อยู่ จึงเก็บโฟลเดอร์เหล่านั้นไว้ ไม่มีการลบหรือแก้ข้อมูล profile จริงของผู้ใช้
