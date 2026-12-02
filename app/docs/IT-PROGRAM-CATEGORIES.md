# หมวดโปรแกรมฝ่าย IT — Local 0.6.55

หน้า IT แบ่งโปรแกรมตามงานเป็น 5 หมวดตามลำดับด้านล่าง โดยคิว Requests ยังคงอยู่ด้านบน เริ่มต้นซ่อนรายการโปรแกรมทั้งหมด เปิดได้ทีละหมวดเท่านั้น เมื่อคลิกหมวดใหม่จะซ่อนรายการของหมวดเดิมทันที คลิกหมวดที่กำลังเปิดซ้ำเพื่อซ่อนทั้งหมด ปุ่ม Hide programs ปิดหมวดและคืนโฟกัสให้ปุ่มหมวด รองรับคีย์บอร์ดและ aria-expanded/aria-controls เมื่อกลับเข้าหน้า IT ใหม่จะเริ่มต้นซ่อนทั้งหมดอีกครั้ง

ภาพหมวดเป็น PNG พื้นหลังโปร่งใส สีเดิมน้ำเงิน ขาว และทอง ภาพแบนสองมิติ สีด้าน ผิวเรียบ ไม่มีเงาสะท้อนหรือขอบนูน Network & System แสดงเฉพาะ router กับสัญลักษณ์ Wi-Fi ส่วน IT Support & Equipment ใช้ laptop, headset และ gear การ์ดหมวดไม่มีเงานูนและภาพไม่มี drop-shadow

| หมวด | โปรแกรม |
| --- | --- |
| Network & System | Network Monitor, Configuration Reminders |
| Email & Documents | Reset email password, Email Template & Signature Builder, Document Mail Sender |
| IT Support & Equipment | IT Issue Case Report, New Employee Computers, IT ASSET |
| Program Permission | App control |
| People and Announcement | Employee Directory, IT Announcement |

ค้นหาได้ทั้งชื่ออังกฤษและคำไทย เช่น รหัสผ่าน ลายเซ็น เครื่องพิมพ์ หรือทรัพย์สิน หมวดว่างไม่แสดง ผลการค้นหามีจำนวนโปรแกรมและปุ่มล้างการค้นหา เปลี่ยนหรือล้างคำค้นจะปิดหมวดทั้งหมด และคลิกหมวดที่พบเพื่อแสดงโปรแกรม ไอคอนหมวดเครือข่ายแสดง Device alert เมื่อสถานะแจ้งเตือนเดิมทำงานและผู้ใช้มีสิทธิ์เห็น Network Monitor

การจัดหมวดเป็นการเปลี่ยนการแสดงผลเท่านั้น: ใช้นโยบายสิทธิ์ส่วนกลางเดิมก่อนจัดกลุ่ม คงการปิดโปรแกรมและ View only ไว้ ไม่เพิ่มโปรแกรม Email for New Employee ของ HR ไม่แก้ฐานข้อมูลหรือสิทธิ์ฝ่ายอื่น ข้อมูลการจัดหมวดส่วนบุคคลในระบบเก่าไม่ถูกลบ

ภาพและข้อความคำสั่งสร้างอยู่ใน [ชุดไอคอน](../src/renderer/src/assets/it-categories/) และ [prompts](../build/it-category-art-prompts.md) ใช้ built-in image_gen ไม่ใช้ API/CLI ภายนอก

ตรวจด้วย unit tests ของหมวดโปรแกรม/แผนก/สิทธิ์ และ [UI smoke](../scripts/smoke-it-categories.cjs) ซึ่งใช้ fixture preload แยกจากข้อมูลจริง ตรวจภาพ การค้นหา การเปิดหมวด การคืน focus การเปิด App control รายการ All apps และหน้าต่างหลายขนาด ตัว smoke รองรับ IT_CATEGORY_BUNDLE เพื่อโหลด renderer จาก app.asar ที่ติดตั้งจริง

รุ่นนี้เป็น Local เท่านั้น: API 0.2.23, PostgreSQL 46 และ SQLite 9 ไม่เปลี่ยน Production ยังคงรุ่นเดิม

ผลตรวจรุ่นก่อนอยู่ที่ [0.6.53](../../output/it-categories-0.6.53/) และ [0.6.54](../../output/it-categories-0.6.54/) หลักฐานรุ่นปัจจุบันแยกที่ [0.6.55](../../output/it-categories-0.6.55/)

ผลตรวจ 0.6.54: unit tests 45 รายการผ่าน, typecheck และ Local package ผ่าน, UI smoke จาก app.asar ที่ติดตั้งจริงผ่านการเรียงลำดับ/ซ่อนเริ่มต้น/เปิดปิดด้วยเมาส์และคีย์บอร์ด/ค้นหาไทยอังกฤษ/11 โปรแกรม/หน้าต่างหลายขนาด ตัว Local จริงใช้ session เดิม เปิดหน้า IT แล้วซ่อนทั้งหมดถูกต้อง และ SHA-256 ของ app.asar ที่ติดตั้งตรงกับชุด build รายละเอียดอยู่ใน [VERIFICATION.md](../../output/it-categories-0.6.54/VERIFICATION.md)

ผลตรวจ 0.6.55: unit tests 45 รายการ, typecheck, Local package และ UI smoke จากตัวติดตั้งผ่าน ตรวจสลับครบทุกหมวดแล้วเปิดได้เพียงหมวดเดียว โดยรายการหมวดก่อนหน้าถูกซ่อนและนำออกจาก DOM ตรวจ Local session จริงยืนยันการสลับ Network ไป Email แล้วเหลือเพียง Email พร้อม SHA-256 ที่ตรงกับชุด build รายละเอียดอยู่ใน [VERIFICATION.md](../../output/it-categories-0.6.55/VERIFICATION.md)
