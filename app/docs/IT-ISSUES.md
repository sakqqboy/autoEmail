# IT Issue Case Report

เปิดจาก IT → Programs & Services → IT Issue Case Report พนักงานที่เข้าสู่ระบบแจ้งปัญหาและอ่านเฉพาะเคสของตน ฝ่าย IT ที่ตรวจสอบจาก directory ได้อ่านคิวรวมและจัดการทุกเคส สิทธิ์ SYS_ADMIN หรือรหัสพนักงาน 5002 ไม่ให้สิทธิ์จัดการเคสโดยอัตโนมัติ

กด Report an issue ระบุหัวข้อ รายละเอียด ประเภท และความสำคัญ ระบบออกเลข IT-ตามด้วยเลขเคส จากนั้นผู้แจ้งและ IT สนทนาผ่าน Add a comment ได้ ข้อความและบันทึกการดำเนินงานทั้งหมดมองเห็นได้ทั้งผู้แจ้งและ IT ไม่มีช่องบันทึกลับสำหรับ IT

IT เปลี่ยนสถานะ Open → In progress → Resolved → Closed หรือเปิดเคสใหม่ได้ และปรับความสำคัญได้ การเปลี่ยนเข้าสู่ Resolved/Closed ต้องมีคำอธิบายการแก้ไข ผู้แจ้งเห็นสถานะพร้อมประวัติผู้ดำเนินการและเวลา แต่ไม่มีปุ่มจัดการสถานะของ IT

รายงานต้นฉบับและประวัติไม่ถูกลบหรือเขียนทับ ใช้ comment เพิ่มข้อมูลหรือแก้ความเข้าใจ หากมีคนอื่นอัปเดตเคสระหว่างกำลังบันทึก ระบบแจ้งให้ Refresh ก่อน เพื่อป้องกันข้อมูลทับกัน การส่งรายงาน/comment ซ้ำด้วย request เดิมไม่เพิ่มข้อมูลซ้ำ

ค้นหาด้วยเลขเคส หัวข้อ หรือรายละเอียด และกรองตามสถานะได้ คิวแบ่งหน้า 25 เคส ประวัติแสดงครั้งละ 100 รายการพร้อม Load earlier activity การปิดโปรแกรมผ่าน App control จะปิดทั้ง UI และ API ของโปรแกรมนี้

ไม่มีการส่งอีเมลอัตโนมัติ ไม่มีไฟล์แนบ และไม่มีการดำเนินการกับอุปกรณ์จากการสร้างเคส

## การตรวจสอบ

- API integration: `test/integration/it-issues-api.test.ts` ครอบคลุม owner/IT isolation, SYS_ADMIN ไม่ bypass, input validation, request idempotency, concurrent edits, resolution notes, append-only history, pagination และ App control
- Installed desktop workflow: เรียก `node --env-file-if-exists=.env.local scripts/smoke-it-issues.ts` จาก `tcf-asset/api` หลังติดตั้ง Local package ล่าสุด ทดสอบ reporter สร้าง/comment → IT รับงาน/แก้ไข → reporter อ่านผลปิดงานผ่าน main/preload/renderer จริง
- Smoke script ล้างเฉพาะ TEST database เช่นเดียวกับ integration suite ห้ามรันพร้อม API integration tests หรือกับ production connection strings
- ภาพจาก smoke อยู่ `app/out/it-issues-*.png` ต้องดูภาพจริงก่อนส่งมอบ ผล API integration และ installed smoke ให้บันทึกหลังรันจริงใน release report
