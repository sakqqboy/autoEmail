TCF Connect 0.6.6 สำหรับติดตั้งบน Windows
เซิร์ฟเวอร์กลาง: https://kpconnext.com/api/v1

ขั้นตอนสำหรับพนักงาน
1. แตก ZIP ทั้งหมดออกเป็นโฟลเดอร์
2. เปิดโฟลเดอร์ TCF Connect แล้วดับเบิลคลิก Install.bat
3. เปิด TCF Connect จากไอคอนบน Desktop
4. เข้าสู่ระบบด้วยรหัสพนักงานและรหัสผ่าน TCG Workspace ของตนเอง

โปรแกรมเชื่อมเซิร์ฟเวอร์กลางโดยอัตโนมัติ ไม่ต้องรัน 02-Connect-to-Server.cmd
ไม่ต้องลงฐานข้อมูลหรือมีสิทธิ์ Administrator ที่เครื่องพนักงาน
เมื่อเข้าสู่ระบบ โปรแกรมตรวจการเชื่อมต่อ โหลดข้อมูลพนักงานและค่าตั้งอีเมลส่วนกลาง
ข้อมูลเข้างาน TCF/IAPF อ่านจาก TCG Workspace ผ่านเซิร์ฟเวอร์กลาง
หากเซิร์ฟเวอร์ไม่พร้อม ระบบแจ้งข้อผิดพลาดและไม่สลับไปใช้ฐานข้อมูลเก่าในเครื่อง

IT ตั้งบัญชีส่งอีเมลครั้งเดียว
1. เปิด IT > Configuration Reminders > 03 Email > Shared mail delivery
2. ที่ Shared mail server กรอก Server address, Port, Encryption, Account และ Password
3. กด Save settings แล้ว Check connection ให้ผ่าน
ค่าจะใช้ร่วมกันใน Attendance Mail Sender และ Document Mail Sender ทุกเครื่อง
รหัสผ่านเข้ารหัสบน VPS และไม่ถูกดาวน์โหลดไปเครื่องพนักงาน
หากเปลี่ยนเซิร์ฟเวอร์หรือบัญชี ต้องกรอกรหัสผ่านใหม่
HR ใช้ค่าที่ IT ตั้งไว้ ไม่ต้องตั้ง SMTP เอง

Email for New Employee ใช้ค่าผู้ให้บริการจาก Configuration Reminders บนเซิร์ฟเวอร์
IT ยังคงต้องดูแลการหมดอายุของ THAI DATA token และการเปลี่ยน DirectAdmin Login Key

เครื่องที่ติดตั้งแล้ว
ปิดโปรแกรมก่อนเปิด Update.bat ในชุดอัปเดต หรือใช้ Install.bat ในชุดเต็มนี้
การตั้งค่าเซิร์ฟเวอร์ที่ IT ระบุไว้ชัดเจนใน ProgramData หรือ environment ยังมีผลก่อนค่าเริ่มต้น

ชุดติดตั้งไม่มีบัญชีผู้ใช้ รหัสผ่าน session หรือฐานข้อมูลของเครื่องผู้ดูแล
สถานะก่อนส่งชุดนี้: ยังต้องให้ IT กรอกและตรวจบัญชี SMTP ส่วนกลางก่อนส่งอีเมลจริง
