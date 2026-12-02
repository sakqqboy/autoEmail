# Local 0.6.34 / API 0.2.12

สถานะ: Local เท่านั้น, API schema 35, SQLite schema 9

นำเข้าข้อมูลที่อ่านจาก TCG server แบบ read-only: 196 employees, 182 scanner bindings,
6 companies, 9 departments, 13 teams และ 592 permission rows พร้อม source role definitions 9 แบบ
เก็บ profile เดิมอีก 1 รายการเพื่อรักษาประวัติ จึงมี 197 profiles ใน TCF PostgreSQL

Employee Directory → Organization settings เพิ่มการแก้ประเภทหน่วยงาน โครงสร้าง
ตำแหน่ง โปรไฟล์สิทธิ์ และการผูกสิทธิ์ การเปลี่ยนแปลงตรวจ version/audit และป้องกัน cycles
แยก job title จาก source role ทั้งในฐานข้อมูลและการแสดง profile

Attendance อ่าน native scanner และเติม employee metadata ของรหัสที่ไม่พบโดยอัตโนมัติ
SQLite มี directory mirror แยกบัญชี ไม่ใช้ TCG clock-ins และไม่บังคับ manual directory sync
การ Sync from TCG Workspace แบบกดเป็นการ refresh directory ทั้งชุดตามเดิม

รายละเอียดวิธีอ่านข้อมูลซ้ำและขอบเขตสิทธิ์: [TCG-ADMIN-DATA-ACCESS.md](TCG-ADMIN-DATA-ACCESS.md)

หลักฐาน package/installed/ภาพหน้าจอ/ทดสอบ: `../../output/org-platform-0.6.34/`
ผลตรวจชุดติดตั้งอยู่ใน `verification-summary.json` และ `installed-verification.json`
ชุดติดตั้งตรงกับ build ทั้ง 54 ไฟล์ และไฟล์ประกอบ 135 ไฟล์; Production hash ไม่เปลี่ยน
ทดสอบเครื่อง HQ อ่าน raw scans 40,397 รายการ ชื่อครบ 100 แถวล่าสุดที่ตรวจ
ไม่เรียก TCG attendance และไม่เรียก manual directory sync ระหว่างตรวจ
หน่วยตั้งต้นเก่า 11 หน่วยถูก archive แบบมี audit; manual assignment เดิมยังคง 1 รายการ

คงใช้ `app/Launch Local.cmd` และ development PostgreSQL / http://127.0.0.1:9060/api/v1
Production Windows 0.6.30 / API 0.2.8 ยังเป็นชุดที่เผยแพร่ ไม่ได้ deploy จากงานนี้
