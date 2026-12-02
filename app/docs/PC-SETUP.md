# PC Setup

## Local 0.6.70 — English interface

PC Setup uses English throughout its setup and cleanup instructions, controls, progress messages and completion dialog. The page has one program icon/title; the redundant inner computer heading and outer card are removed. Computer and Windows account details sit in the IT Assets review panel. API 0.2.33 and schema 50 are unchanged.

## Local 0.6.69 / API 0.2.33 / schema 50 — computer asset review

PC Setup can read the Windows computer running TCF Connect without administrator elevation: manufacturer, model, BIOS serial number, hardware UUID, processor, installed memory, internal disks, Windows edition/version, hostname and the physical network adapter's IP/MAC. The reader is bounded to 45 seconds, reports missing CIM classes, rejects firmware placeholder identities and does not read passwords or software licence keys.

Choose **Read computer & review asset** before cleanup or employee setup. Serial number and hardware UUID identify existing records; hostname/MAC are suggestions requiring physical confirmation. Conflicting strong identifiers block saving. **Find an existing computer** lets IT select a legacy asset by tag/name/serial when its previous identifiers were never recorded. A new computer requires a unique asset tag and an IT store.

The review shares the complete input form with IT Assets. Detected nonempty specifications fill the proposed values; unavailable readings retain existing values. Saved purchase, supplier, invoice, warranty, location and notes are preserved. Windows cannot discover these business facts or physical condition: the operator reviews every field and supplies the facts from their records. Unknown optional values remain unknown; no price, warranty or purchase date is invented. Hardware UUID is also available in IT Assets.

Choose a work type and reason, with free text for Other. Cleanup history is saved as **Prepared**, changes to **Running** before the native operation, and only becomes **Succeeded** after the Windows worker completes. Failed operations retain their result. A lost completion response remains unconfirmed instead of claiming success; contact IT before repeating a destructive operation. The source launcher still refuses cleanup.

**Transfer to an employee** immediately returns the device from its previous holder and issues it to the chosen active employee when the review is saved. **Send for repair** requires a problem and provider, returns existing custody, and opens the normal IT Assets repair record. These changes, asset details, stock movements and before/after snapshots commit together or roll back together. Finish the repair in IT Assets. Saving a review is a separate action from starting Windows setup/cleanup.

Use **Update asset details only** to record inventory information without preparing a Windows operation. Open **IT Assets → computer → PC Setup history** for dated reasons, operator names, operation outcomes and before/after details. Ownership and repairs also remain in their original timelines.

The dedicated `/pc-setup/computer/*` endpoints grant verified IT PC Setup operators the asset fields, active employee list and IT stores needed for this workflow. Full PC Setup access permits these bounded writes even when the separate IT Assets program is not granted; View only permits inspection. This does not grant general stock/category administration or access to other departments. Fresh permission checks apply in main IPC and the API. Existing edits require rowVersion, and a prepared Windows operation cannot start after its asset review has become stale.

เปิด **IT → IT Support & Equipment → PC Setup** บนเครื่องที่จะส่งมอบ ใช้บัญชี TCF Connect ฝ่าย IT ที่มี Full access โปรแกรมตรวจชื่อเครื่องก่อนเริ่มทุกงาน

## ล้างเครื่องเดิม

เข้า Windows ด้วยบัญชีผู้ดูแลภายในเครื่องที่ต้องการเก็บ ออกจากบัญชีอื่น ปิดการซิงก์คลาวด์และยกเลิกการเชื่อม OneDrive ของบัญชีที่เก็บไว้ก่อนเลือกโฟลเดอร์ที่ซิงก์ เปิดจาก TCF Connect ที่ติดตั้งบนเครื่องเป้าหมาย โปรแกรมป้องกันการล้างจากตัวเปิดซอร์สหรือเครื่องที่ให้บริการ Development API พอร์ต 9060

หน้าต่างตรวจรายการแสดงโปรไฟล์ แอป ฐานเมล และไฟล์งานในไดรฟ์ภายใน ตรวจรายการที่รากของแต่ละไดรฟ์แล้วติ๊กโฟลเดอร์งานนอกโปรไฟล์ด้วย โปรแกรมเก็บบัญชีผู้ดูแลที่ใช้งาน, TCF Connect, Windows, แพ็กเกจระบบที่ provision ไว้, ไดรเวอร์และรันไทม์ที่จำเป็น รายการถอนใช้ทะเบียน Windows และแพ็กเกจ AppX ของเครื่องนั้น Windows ไม่มีประวัติสากลที่ระบุว่าโปรแกรมใดมาพร้อมอิมเมจโรงงานของทุกเครื่อง

ตัวช่วยค้นฐานเมลจากแต่ละโปรไฟล์และค่า DBLocation พร้อมตรวจอาร์กิวเมนต์ /dblocation ของ eM Client ที่เปิดอยู่ หากใช้ตำแหน่งอื่น ให้ใส่เพิ่มในหน้าตรวจรายการ โปรแกรมปิด eM Client แล้วคัดลอกฐานข้อมูลที่มีอยู่ในเครื่องไปยัง `\\\\tcf-nas\\IT\\11. Email backup` แต่ละครั้งมีโฟลเดอร์ใหม่และรายการ SHA-256 ใน `verified.json` ช่างต้องเข้าถึงปลายทางได้จากบัญชีผู้ดูแล ถ้าสำเนาไม่ครบหรือปลายทางเขียนไม่ได้ งานจะหยุดก่อนถอนแอปหรือลบไฟล์ สำเนาเป็นฐานข้อมูลดิบสำหรับกู้คืนขณะปิด eM Client รวมเฉพาะเมลที่ดาวน์โหลดมาแล้ว

ถอนโปรแกรมก่อนกวาด Temp และแคช โปรแกรมจะปิดตัวล็อกไฟล์และบริการของแอปที่เกี่ยวข้อง ลองถอนซ้ำ และหยุดพร้อมแสดงข้อผิดพลาดหากตัวถอนหายหรือ Windows ยังใช้ทรัพยากรนั้นอยู่ เมื่อล้างสำเร็จให้ลงชื่อออกจากบัญชีผู้ดูแล

## ตั้งค่าเครื่องพนักงานใหม่

เข้า Windows ด้วยบัญชีพนักงาน ให้ช่าง IT ลงชื่อเข้า TCF Connect เลือกฝ่าย กรอกชื่อผู้ใช้ TCF VPN และติ๊กตัวติดตั้งที่ต้องการ เครื่องต้องติดต่อ API ได้ก่อนเริ่ม และอยู่ในระยะ TCF5G ขณะตั้งค่า ตัวช่วยขอ UAC เฉพาะงานระดับเครื่อง ส่วน Wi-Fi, Credential Manager, ไดรฟ์, ทางลัดและ VPN ใช้บัญชี Windows ที่เปิดโปรแกรม

| ฝ่าย | ไดรฟ์ | ชุดบัญชี NAS |
| --- | --- | --- |
| Manager | O R X P U V W Y Z A N S | md-01 ถึง md-10 |
| Accounting | O X P V | act-01 ถึง act-50 |
| Legal | P U W Z | legal-01 ถึง legal-50 |
| IT | O S | ใช้ลำดับ md ร่วมกับ Manager |
| Audit | A | ใช้ลำดับ act ร่วมกับ Accounting และ HR |
| HR | O R P Y S | ใช้ลำดับ act ร่วมกับ Accounting และ Audit |

P คือ Control Sheet และ Y คือ Scan Personal ผู้ใช้ Manager และ Accounting ได้ทางลัด ExpressA ส่วน Legal และ Audit เชื่อมต่อ TCFSERVER ด้วยบัญชีฝ่ายโดยไม่มีไดรฟ์ของเซิร์ฟเวอร์นั้น การจองเลขเก็บใน PostgreSQL ของ API เริ่มจาก 01 ในฐานข้อมูลใหม่ การลองซ้ำด้วยฝ่าย เครื่อง และชื่อ VPN เดิมได้เลขเดิม เมื่อเต็มช่วงจะหยุดให้ IT ตรวจบัญชี NAS จริง โปรแกรมไม่เปลี่ยนรหัสผ่านหรือสร้างผู้ใช้บน NAS

Windows เปิดฟีเจอร์ย่อย SMB 1.0/CIFS ที่มี ตรวจ hosts และเวลา Bangkok ติดตั้งแอปที่เลือกจากชุดออฟไลน์ที่ตรวจ SHA-256 ตั้งค่า VPN แบบ L2TP พร้อมบันทึกรหัสใน Windows RAS และเปิด Properties ให้ตรวจ CHAP กับ MS-CHAP v2 เมื่อสำเร็จ หน้าต่าง **INSTALLATION SUCCESSFUL** มีปุ่ม **RESTART DEVICE 1 TIME** ให้กดหลังบันทึกงาน

## การดูแลชุด Local

Local รุ่น 0.6.66 ใช้ API 0.2.30 และ PostgreSQL schema 49 ตัวติดตั้งสามตัวอยู่ใน resources/pc-setup/media ภายในแพ็กเกจ เมื่อ build ใหม่ สคริปต์ตรวจ installers.json กับไฟล์จาก Desktop/programLn หรือ TCF_PC_INSTALLERS และคัดลอกเฉพาะตัวที่ต้องใช้ รหัส Wi-Fi และบัญชีแชร์มาจาก pc-setup.sealed ที่เข้ารหัสบน API host ถัดจาก configuration secret key รหัส VPN ใช้ office-vpn.sealed เดิม ไม่มีรหัสผ่านในตัวติดตั้งหรือ renderer

ตรวจแบบไม่ล้างเครื่องด้วย `powershell -File scripts/test-pc-setup.ps1` และทดสอบ UI ด้วย `electron scripts/smoke-pc-setup.cjs` กับ fixture แยก การตรวจรับบนเครื่องทดสอบที่ล้างได้ควรรวมการกู้ eM Client จริง การลงชื่อเข้าแชร์ของแต่ละฝ่าย และการเห็นไดรฟ์จาก Explorer หลังรีสตาร์ต

ตัวติดตั้ง Production แบบเต็มมีไฟล์ออฟไลน์ทั้งสามตัว รุ่นที่อัปเดตอัตโนมัติใช้ชุดหลักขนาดต่ำกว่า 512 MiB เมื่อ IT ที่มี Full access เลือกแอปใน PC Setup ระบบจึงดาวน์โหลดเฉพาะไฟล์ที่ขาดจาก API ผ่านบัญชีที่ลงชื่อเข้าใช้ ตรวจ SHA-256 ก่อนเก็บไฟล์ และตัวช่วย Windows ตรวจอีกครั้งก่อนติดตั้ง
