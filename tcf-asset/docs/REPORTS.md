# TCF ASSET — Reports และ Export (Phase 10)

| | |
|---|---|
| สถานะ | **เสร็จ 2026-09-21 — เปิดดูบนจอและส่งออก Excel, CSV, PDF ได้ครบ** |
| หน้าจอ | แท็บ **Reports** ใน `<Department> ASSET` |
| รายงาน | Stock card, Movements, Balance as of a date, Low stock, Count accuracy, Cross-department |
| แหล่งข้อมูล | stock ledger, รอบตรวจนับที่ปิดแล้ว และใบขอเบิกข้ามฝ่าย |

## 1. รายงานทั้งหกชุด

| รายงาน | ตัวกรองสำคัญ | สิ่งที่ยืนยัน |
|---|---|---|
| Stock card | คลัง, รายการ, จาก–ถึง | ยอดยกมา การเคลื่อนไหว และยอดปิดของรายการหนึ่ง |
| Movements | คลัง, จาก–ถึง, ประเภทเอกสาร | ทุก movement ในช่วงเวลา |
| Balance as of a date | คลัง, วันที่ | ยอดย้อนหลังที่คำนวณจาก ledger ไม่ใช้ยอดปัจจุบันย้อนทับ |
| Low stock | คลัง | รายการที่ยอดรวมไม่เกิน reorder point เรียงตัวที่ขาดมากก่อน |
| Count accuracy | คลัง, ปี | รอบที่ปิดแล้ว จำนวนบรรทัดตรง และ KPI เป้าหมาย 98% |
| Cross-department | จาก–ถึง | ใบขอข้ามฝ่าย รายการ จำนวน และผู้อนุมัติฝ่ายเจ้าของ |

หน้า Reports เริ่มจากการ์ดหกใบ เมื่อเปิดรายงานจึงแสดงตัวกรอง ผลลัพธ์บนจอ และปุ่ม Excel / CSV / PDF ไม่มีไฟล์ใดถูกเขียนจนผู้ใช้เลือกตำแหน่งบันทึกเอง

## 2. สิทธิ์และขอบเขตข้อมูล

- `SYS_ADMIN` และ `AUDITOR` ดูทุกคลัง
- `DEPT_HEAD` ดูคลังในฝ่ายที่ตนเป็นหัวหน้า
- `STOCK_KEEPER` ดูเฉพาะคลังที่ตนดูแล
- Cross-department จำกัดไว้ที่ `SYS_ADMIN`, `AUDITOR` และ `DEPT_HEAD`; หัวหน้าฝ่ายเห็นเฉพาะใบที่เข้าหรือออกจากฝ่ายตน
- `STAFF` ไม่มีสิทธิ์รายงาน และการกรองเกิดใน query ของ API ไม่ได้อาศัยการซ่อนแท็บเพียงอย่างเดียว

## 3. Export

- Excel ใช้ workbook ที่มีหัวตาราง, frozen header และ auto-filter
- CSV เป็น UTF-8 พร้อม BOM เพื่อให้ Excel เปิดชื่อภาษาไทยได้ถูกต้อง
- PDF สร้างด้วย Chromium `printToPDF` ใน main process ของ TCF Connect ตาม S7 ไม่ส่ง token ไป renderer และรักษาการวางสระ/วรรณยุกต์ไทย
- PDF รวบรวมผลลัพธ์ครบทุกหน้า ครั้งละ 200 แถวจาก API ก่อนจัดหน้า
- ทุก export บันทึก `reports / EXPORT` ลง audit log พร้อมชนิดไฟล์ จำนวนแถว ผู้ใช้ traceId และ client version

## 4. การตรวจสอบ

- API integration tests ครอบคลุมยอดยกมา ยอดย้อนหลัง low stock count accuracy cross-department สิทธิ์ และไฟล์ CSV/XLSX
- OpenAPI contract ผ่าน 504 cases
- TCF Connect ทดสอบ allowlist, การรวบรวมหลายหน้าสำหรับ PDF และการคงข้อความไทย
- PDF ตัวอย่างถูกเรนเดอร์กลับเป็นภาพเพื่อตรวจหัวตาราง ระยะขอบ และภาษาไทยจริง
- Visual smoke test ตรวจหน้า Low stock 4 แถว ปุ่มส่งออกสามแบบ ตารางเลื่อนแนวนอนเฉพาะบริเวณ และไม่มี page overflow

## 5. ถัดไป — Phase 11

Notifications และ attachments ตามสัญญา API โดยยังคงการแจ้งเตือนภายใน TCF Connect เป็นขอบเขตหลัก
