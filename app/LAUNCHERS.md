# ทางลัดเปิด TCF Connect

บน Desktop มีทางลัดสองตัว:

- **TCF Connect - Local** เปิด `Launch Local.cmd` จากโฟลเดอร์ source และใช้ API กลาง `https://kpconnext.com/api/v1` ชุดเดียวกับ Production ถ้ามี Node.js และ npm จะโหลดโค้ดล่าสุดพร้อมติดตามการแก้ไข ถ้าไม่มีจะเปิด build ล่าสุดใน `app/out` ผ่าน Electron ที่อยู่ในโปรเจกต์ โปรไฟล์ของตัวเปิดจาก source อยู่ใน `%APPDATA%\tcf-connect-local-central` เพื่อเก็บข้อมูลเดิมที่เคยใช้กับฐาน Dev แยกไว้
- **TCF Connect - Production** เปิด `Launch Production.cmd` ซึ่งรันไฟล์ที่ติดตั้งใน `%LOCALAPPDATA%\Programs\TCF Connect` และใช้ `https://kpconnext.com/api/v1` เสมอ การแก้ source หรือการสร้างแพ็กเกจในเครื่องไม่เปลี่ยนชุดนี้ จนกว่าจะมีการ deploy และอัปเดตไฟล์ที่ติดตั้ง

หากทางลัดหาย ให้รัน `powershell.exe -NoProfile -ExecutionPolicy Bypass -File "Setup Shortcuts.ps1"` จากโฟลเดอร์นี้

ตามคำสั่งผู้ใช้ 3 พฤศจิกายน 2026: หากโปรแกรมเป้าหมายเปิดอยู่จนขัดขวางการทำงานต่อ สามารถปิดเพื่อดำเนินการต่อได้โดยไม่ถามยืนยัน เมื่อทำและตรวจเสร็จแล้วต้องเปิดรุ่นล่าสุดค้างไว้ให้ผู้ใช้ทดสอบ ระหว่างพัฒนาให้เปิดด้วย `Launch Local.cmd`
