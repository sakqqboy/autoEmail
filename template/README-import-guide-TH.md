# HR – Attendance Schedule · เทมเพลตอีเมล (eM Client v10)

โทน **ส้ม · กรม · ขาว · เทา** — การ์ดสีขาวทำให้ตัวอักษรคมชัดทั้งโหมดสว่างและมืด
ฟอนต์ Tahoma/Arial ตามสไตล์บ้าน TCF

## โครงสร้างเทมเพลต
- **Header**: แบดจ์ส้ม `HR` + `Human Resources Department / ฝ่ายทรัพยากรบุคคล` (ไม่มีชื่อผู้ส่ง, ไม่มีชื่อบริษัทด้านขวา) + แถบส้มสดใต้หัว
- **บรรทัดหัวเรื่อง**: `สรุปตารางการเข้างาน / Attendance Schedule Summary` + ประโยคเตือนให้ดูไฟล์แนบ
- **Body**: เว้นว่างสำหรับพิมพ์ข้อความ
- **Footer**: ลายเซ็น HR (ชื่อ EN/TH · ฝ่าย · เบอร์โต๊ะ · มือถือ · อีเมล) + บล็อกบริษัท TCF

## ไฟล์ในชุดนี้
| ไฟล์ | ใช้ทำอะไร |
| --- | --- |
| `Import-HR-Attendance_Lalmisa.bat` | ดับเบิลคลิกเพื่อ import ลายเซ็นของ Lalmisa |
| `Import-HR-Attendance_Janissata.bat` | ดับเบิลคลิกเพื่อ import ลายเซ็นของ Janissata |
| `Import-HR-Attendance-ALL.bat` | import ทั้งสองคนในครั้งเดียว |
| `HR-Attendance_Lalmisa.xml` | ไฟล์ settings-XML (สำหรับ import มือ) |
| `HR-Attendance_Janissata.xml` | ไฟล์ settings-XML (สำหรับ import มือ) |
| `HR_Attendance_Template_preview.html` | พรีวิวดีไซน์ (เปิดด้วยเบราว์เซอร์) |
| `generate.py` | สคริปต์ต้นฉบับ แก้ข้อมูล/สี แล้วสร้างใหม่ได้ |

## วิธี import (แนะนำ)
1. **ปิด eM Client ให้สนิทก่อน** (เพื่อผลลัพธ์ที่ชัวร์)
2. ดับเบิลคลิก `Import-HR-Attendance-ALL.bat` (หรือไฟล์รายคน)
   - SmartScreen/แอนตี้ไวรัสอาจเตือนไฟล์ .bat → กด **Run anyway**
3. เปิด eM Client → **Menu (☰) > Settings > Mail > Templates and Signatures**
   - จะเห็นลายเซ็นชื่อ `HR – Attendance Schedule (…)`

## วิธี import มือ (ถ้าไม่อยากใช้ .bat)
Menu (☰) > File > Import > **Import settings from XML file** > เลือกไฟล์ `.xml` > ติ๊กเฉพาะ **Signatures** > OK

## วิธีใช้งานเวลาส่งอีเมล
1. เขียนอีเมลใหม่ → เลือกลายเซ็น `HR – Attendance Schedule (ชื่อ)` จากดรอปดาวน์
2. พิมพ์ข้อความในส่วน Body ที่เว้นว่างไว้
3. **แนบไฟล์ตารางการเข้างานจริงด้วยปุ่มคลิป/ลากไฟล์ของ eM Client** — อีเมล HTML แนบไฟล์จริงไม่ได้เอง

## ข้อมูลผู้ส่ง (ยืนยัน 2026-08-21)
| ชื่อ | อีเมล | โต๊ะ | มือถือ |
| --- | --- | --- | --- |
| Lalmisa Phacharahemwong (ลัลญ์มิษาง์ พชรเหมวงศ์) | plalmisa@tokyoconsultingfirmthailand.com | 02-210-0038 | 096-729-6402 |
| Janissata Siangpho (จณิสตา เสียงเพราะ) | cjanissata@tokyoconsultingfirmthailand.com | 02-210-0038 | 098-226-7361 |

> หมายเหตุ: ไม่ได้ระบุ "ตำแหน่ง" มา จึงไม่แสดงบรรทัดตำแหน่ง (ไม่เดาข้อมูล) — ถ้ามีตำแหน่งให้เพิ่มภายหลังได้
