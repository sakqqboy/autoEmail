TCF Connect 0.6.5 สำหรับ Windows
API กลาง: https://kpconnext.com/api/v1

ติดตั้งบนเครื่อง HR และ IT นำร่องก่อน
1. แตก ZIP ทั้งหมดออกเป็นโฟลเดอร์ ห้ามเปิดตัวติดตั้งจากใน ZIP
2. ปิด TCF Connect แล้วเปิด TCF Connect\Install.bat เพื่อติดตั้งโปรแกรม
3. กลับมาที่โฟลเดอร์หลัก แล้วดับเบิลคลิก 02-Connect-to-Server.cmd
4. เมื่อขึ้น Central server setup completed ให้เปิด TCF Connect จากไอคอนบน Desktop และเข้าสู่ระบบด้วยบัญชีของตนเอง

ไฟล์ขั้นตอนที่ 3 ตรวจ API และเวอร์ชันฐานข้อมูลก่อนตั้งค่าเซิร์ฟเวอร์ถาวร หากไม่มีสิทธิ์เขียนค่า ให้ IT คลิกขวาไฟล์แล้วเลือก Run as administrator
พนักงานเปิดโปรแกรมจากไอคอนตามปกติ ไม่ต้องรันสคริปต์นำร่องในครั้งต่อไป

ก่อนใช้ Email for New Employee
- IT ตั้งค่าบัญชีผู้ให้บริการที่ Configuration Reminders > 03 Email และทดสอบการเชื่อมต่อ
- IT กรอกจำนวนคอมพิวเตอร์จริงใน New Employee Computers
- ให้ HR และ IT ทดลองส่งคำขอ, Pick และปิดงานด้วยบัญชีของแต่ละคน
- ระบบกลางเริ่มด้วยฐานข้อมูลใหม่และไม่ย้ายคำขอเก่า ขณะนี้ค่าผู้ให้บริการ THAI DATA และ DirectAdmin ตั้งไว้บนระบบกลางแล้ว

โปรแกรมอื่นที่ส่งเอกสารทางอีเมลต้องตั้ง SMTP บนเซิร์ฟเวอร์กลางก่อน ข้อมูลเข้างาน TCF/IAPF อ่านจาก TCG Workspace ผ่านเซิร์ฟเวอร์กลางแล้ว
Department Members: ไฟตามสถานะโปรไฟล์ Available / Online, Busy, Offline และใต้ไอคอนแชตแสดง At office, Leave หรือ No record ของวันนี้
At office = มีการลงเวลา (รวมมาสาย), Leave = TCG Workspace แสดงการลาที่อนุมัติแล้ว, No record = ไม่มีทั้งการลงเวลาและการลา หากมีทั้งลงเวลาและลาแสดง At office
เมื่ออ่านข้อมูลไม่ได้ จะแสดง Unavailable เพื่อไม่สรุปผิดว่าไม่มีการลงเวลาหรือการลา
ระบบสำรองรายวันใน VPS เปิดแล้ว การสำรองอัตโนมัตินอก VPS เลื่อนไว้ตามคำขอของผู้ดูแล

Home: At office / Leave / All. Leave uses today's TCG Workspace status. All now has a blue border and matching number.
