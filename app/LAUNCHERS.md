# ทางลัดเปิด TCF Connect

บน Desktop มีทางลัดสองตัว:

- **TCF Connect - Local** เปิด `Launch Local.cmd` จากโฟลเดอร์ source เริ่ม API และฐานข้อมูลพัฒนาในเครื่อง แล้วรัน `npm run dev` เพื่อโหลดโค้ดที่แก้ล่าสุดและติดตามการแก้ไขระหว่างเปิดอยู่ ข้อมูลโปรแกรมอยู่ที่ `%APPDATA%\tcf-connect-local` แยกจากชุด Production ต้องเปิดหน้าต่างคำสั่งค้างไว้ขณะใช้งาน Local
- **TCF Connect - Production** เปิด `Launch Production.cmd` ซึ่งรันไฟล์ที่ติดตั้งใน `%LOCALAPPDATA%\Programs\TCF Connect` และใช้ `https://kpconnext.com/api/v1` เสมอ การแก้ source หรือการสร้างแพ็กเกจในเครื่องไม่เปลี่ยนชุดนี้ จนกว่าจะมีการ deploy และอัปเดตไฟล์ที่ติดตั้ง

หากทางลัดหาย ให้รัน `powershell.exe -NoProfile -ExecutionPolicy Bypass -File "Setup Shortcuts.ps1"` จากโฟลเดอร์นี้

ตามคำสั่งผู้ใช้ 3 พฤศจิกายน 2026: หากโปรแกรมเป้าหมายเปิดอยู่จนขัดขวางการทำงานต่อ สามารถปิดเพื่อดำเนินการต่อได้โดยไม่ถามยืนยัน เมื่อทำและตรวจเสร็จแล้วต้องเปิดรุ่นล่าสุดค้างไว้ให้ผู้ใช้ทดสอบ ระหว่างพัฒนาให้เปิดด้วย `Launch Local.cmd`
