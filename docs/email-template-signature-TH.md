# Email Template & Signature Builder

## ข้อมูลจาก New Employee Computers

เมื่อพนักงาน IT กด **Complete handover** ข้อมูลชื่อ อีเมล เบอร์มือถือ และฝ่ายของพนักงานจะพร้อมให้ใช้ใน Email Template & Signature Builder โดยอัตโนมัติ เมื่อเปิดโปรแกรมนี้ ระบบจะเลือกการส่งมอบล่าสุดและเติมข้อมูลในฟอร์ม รวมทั้งเลือกเทมเพลตตามฝ่าย สามารถเปลี่ยนไปใช้การส่งมอบรายการอื่นจากช่อง **Completed computer handover** หรือกรอกข้อมูลเองได้

ถ้าชื่อฝ่ายไม่ตรงกับเทมเพลตที่มี ระบบจะให้ตรวจและยืนยันฝ่ายก่อนสร้างหรือส่งไฟล์ ข้อมูลที่ส่งต่อไม่รวมรหัสผ่านอีเมล และการกด Complete handover ไม่ได้ส่งอีเมลหรือสร้างไฟล์ XML เอง

เปิด TCF Connect → Departments → IT → Email Template & Signature Builder

1. เลือกชุด **Start Emclients 2029** และฝ่าย: Accounting, HR, IT, Legal, M & A หรือ Management
2. กรอกชื่อ อีเมล และเบอร์มือถือ เพิ่มตำแหน่งงานได้ถ้าต้องการ
3. ดูตัวอย่างลายเซ็นเมลใหม่ ลายเซ็นตอบกลับ/ส่งต่อ หรือเทมเพลตอีเมล
4. เลือกส่งออกครบชุด เฉพาะลายเซ็น หรือเฉพาะเทมเพลต แล้วกด **Save XML file** และเลือกตำแหน่งบันทึก
5. ใน eM Client เปิด **Menu → Settings → Import** เลือก XML แล้วตรวจใน **Mail → Templates and Signatures** ให้ตรงกับอีเมลที่กรอก

ชุดนี้ใช้ HTML จาก XML ต้นฉบับทั้ง 6 ฝ่าย เปลี่ยนเฉพาะข้อมูลบุคคล ฝ่ายกำหนดสี ชื่อบริษัท ที่อยู่ และรูปแบบหัวจดหมาย ไม่มีการส่งอีเมลหรือแก้ XML ต้นฉบับ

รูปแบบที่แนบมาครั้งนี้เป็นหนึ่งชุดชื่อ Start Emclients 2029 ซึ่งประกอบด้วยสามชิ้นต่อฝ่าย ระบบแยกรายการชุดไว้สำหรับเพิ่มรูปแบบอื่นในอนาคต

ข้อมูลต้นแบบที่แทนช่องบุคคลแล้วอยู่ใน `app/src/core/emclient/start-emclients-2029.json` และรายการชุด/ฝ่ายอยู่ใน `app/src/shared/emclient.ts`

การตรวจสอบ: `npm test`; ทดสอบหน้าจอและบันทึกไฟล์ผ่าน IPC ด้วย `scripts/smoke-signature.ts` ซึ่งใช้บัญชีจำลองและโฟลเดอร์ชั่วคราว

อ้างอิงวิธีนำเข้า: [คู่มือ Settings ของ eM Client](https://www.emclient.com/webdocumentation/en/10.0/emclient/Content/Settings/Settings.htm)
