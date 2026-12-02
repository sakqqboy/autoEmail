# TCF ASSET — ข้อมูลหลัก (Phase 6)

| | |
|---|---|
| สถานะ | **เสร็จ 2026-09-20 — จัดการข้อมูลหลักได้ครบจากในโปรแกรม** |
| ขอบเขตตามสเปก | ฝ่าย คลัง ที่จัดเก็บ หมวดหมู่ หน่วยนับ วัสดุ ผู้ใช้ สิทธิ์ พร้อมหน้าจอจัดการและ validation ครบ |
| เทสต์ | API 671 ข้อ · TCF Connect 372 ข้อ ผ่านทั้งหมด |
| หน้าจอ | แท็บ **Settings** ในโปรแกรม `<ฝ่าย> ASSET` — [Items](ui/43-master-items-real.png) · [Stores](ui/44-master-stores-real.png) · [People](ui/45-master-people-real.png) · [System](ui/46-master-system-real.png) |

---

## 1. ใช้งานอย่างไร

1. เปิด **TCF ASSET server** บนเดสก์ท็อป
2. เปิด TCF Connect ล็อกอิน แล้วเข้า **<ฝ่าย> ASSET → Settings** (เห็นเฉพาะ SYS_ADMIN กับ AUDITOR)
3. แท็บย่อย 4 แท็บ:

| แท็บ | ทำอะไรได้ |
|---|---|
| **Items** | ค้นหาวัสดุ เพิ่มวัสดุใหม่ เปิด/ปิดการแบ่งปันข้ามฝ่าย เปิด/ปิดการใช้งาน จัดการหมวดหมู่และหน่วยนับ |
| **Stores** | ดูคลังทุกฝ่าย เปิด/ปิดคลัง และจัดการที่จัดเก็บในคลัง (เพิ่ม ปิดใช้งาน) |
| **People** | รายชื่อพนักงานทั้งหมด กำหนดฝ่ายด้วยมือ ให้/ถอนบทบาท ดูชื่อฝ่ายจาก TCG ที่ยังไม่ได้แมป และสั่งดึงรายชื่อใหม่ทันที |
| **System** | สวิตช์เรื่องการอนุมัติใบขอเบิก และค่าเริ่มต้นของรอบนับ |

**AUDITOR เห็นทุกอย่างแต่แก้ไม่ได้** ปุ่มจะไม่ขึ้นเลย และหน้าจอบอกไว้ด้านบนว่าการแก้ต้องใช้สิทธิ์ผู้ดูแล

---

## 2. กฎที่ระบบบังคับ (และข้อความที่ผู้ใช้จะเห็น)

| สถานการณ์ | ผลลัพธ์ |
|---|---|
| ฝ่ายที่มีคลังอยู่ สั่งเปลี่ยนเป็น "ขอเบิกอย่างเดียว" | `409` — "…keeps a store, so it cannot be marked as a department that only requests" |
| สร้างคลังให้ฝ่ายที่ขอเบิกอย่างเดียว (JPM / AUDIT / MGMT) | `400` — "…may only request from other stores, so it cannot keep one" |
| ลบหน่วยนับที่มีวัสดุใช้อยู่ | `409` — "Deactivate it instead of removing it" |
| ลบหมวดหมู่ที่ยังมีวัสดุหรือหมวดย่อย | `409` พร้อมบอกจำนวน |
| ย้ายหมวดหมู่ไปอยู่ใต้ลูกของตัวเอง | `400` (trigger `TA020` ในฐานข้อมูล) |
| วัสดุประเภท ASSET ที่หน่วยแปลงเป็นทศนิยม | `400` — "A tracked asset is counted in whole pieces" |
| วัสดุที่ไม่มีทั้งชื่ออังกฤษและไทย | `400` — ต้องมีอย่างน้อยหนึ่งภาษา |
| ส่งฟิลด์ที่ไม่รู้จักมาด้วย | `400` พร้อมบอกชื่อฟิลด์นั้น (ไม่เงียบ ๆ ทิ้ง) |
| ถอนสิทธิ์ SYS_ADMIN คนสุดท้าย | `409` — "This is the last administrator" |
| คนที่ไม่ใช่ผู้ดูแลสั่งแก้ข้อมูลหลัก | `403` พร้อมบอกว่าต้องขอสิทธิ์จากผู้ดูแล |
| เรียงลำดับด้วยฟิลด์ที่ไม่มีในรายการ | `400` พร้อมบอกว่าฟิลด์ไหนเรียงได้บ้าง |

**เรื่องฝ่ายของพนักงาน** — ฝ่ายที่ผู้ดูแล "กำหนดด้วยมือ" เก็บคนละคอลัมน์กับฝ่ายที่ซิงก์มาจาก TCG (`manual_department_id` กับ `directory_department_id`) การดึงรายชื่อใหม่จึงไม่ลบงานที่คนทำไว้ ตรงกับกฎเดียวกับ Employee Directory ของ TCF Connect และมีเทสต์ยืนยัน

---

## 3. สิ่งที่เพิ่มในฝั่งเซิร์ฟเวอร์

```
src/common/validate.ts     zod → VALIDATION_ERROR พร้อมชื่อฟิลด์ (ฟิลด์แปลกปลอมถูกปฏิเสธ ไม่ใช่ถูกมองข้าม)
src/common/list.ts         sort=field:asc แปลงเป็น SQL เฉพาะฟิลด์ที่ endpoint ประกาศไว้ ไม่มีการต่อสตริงจาก request
src/auth/guard.ts          requireAdmin / requireAdminOrAuditor ที่เดียว
src/common/context.ts      db + ผู้เรียก + ข้อมูลสำหรับ audit ของ request นั้น (service ไม่เห็น Express)
src/modules/master/        organization.* (ฝ่าย, alias, คลัง, ที่จัดเก็บ) · catalogue.* (หมวด, หน่วย, วัสดุ, บาร์โค้ด, ค่าต่อคลัง)
src/modules/admin/         people.* (พนักงาน, บทบาท, ดึงรายชื่อใหม่, settings)
```

รวม **31 endpoint** ตาม `openapi.yaml` ทุกการเขียนอยู่ใน transaction เดียวที่ตั้ง `tcf.user_id`, `tcf.trace_id`, `tcf.ip`, `tcf.client_version` ให้ trigger ของ audit บันทึกครบ

---

## 4. สิ่งที่เพิ่มในฝั่ง TCF Connect

| ไฟล์ | หน้าที่ |
|---|---|
| `src/main/api/tcf-asset.ts` | + `requestFromRenderer` พร้อม **รายการ path ที่อนุญาต** — หน้าจอขอ path ได้ แต่ main เป็นคนตัดสินว่าโปรแกรมนี้เรียกอะไรได้บ้าง |
| `src/main/ipc/asset.ts` | + ช่อง `asset:request` |
| `src/preload/index.ts` | + `window.api.asset.request()` |
| `src/renderer/src/state/assetApi.ts` | ฟังก์ชันที่ตั้งชื่อไว้ต่อหนึ่งเรื่องที่หน้าจอต้องใช้ |
| `src/renderer/src/screens/asset/AssetSettings.tsx` | หน้าจอข้อมูลหลักทั้ง 4 แท็บ |
| `tests/asset-client.test.ts` | 29 ข้อ ตรวจรายการ path ที่อนุญาต ส่วนหัวที่แนบไป และการแปลงคำตอบ |

**ทำไมใช้ช่องเดียวแทนที่จะทำเมธอดละ endpoint:** ข้อมูลหลักมี 31 endpoint การห่อทีละอันคือ 31 ที่ให้พลาด ความปลอดภัยไม่ได้อยู่ที่จำนวนเมธอด แต่อยู่ที่ main ตรวจ path ทุกครั้ง — และการตรวจนั้นมีเทสต์ยืนยันว่า `/audit-logs`, `/stock-documents`, `DELETE /departments/1` และ path ที่มี `..` ถูกปฏิเสธก่อนออกจากเครื่อง

---

## 5. ตรวจกับของจริงแล้วอย่างไร

- เรียกผ่านแอปที่ติดตั้งจริงด้วย CDP: `window.api.asset.request({ path: '/audit-logs' })` → ถูกปฏิเสธด้วย `FORBIDDEN · GET /audit-logs is not in the client's list of allowed calls` และ `/departments` ผ่านด่าน path แต่ติดที่ยังไม่ล็อกอิน ซึ่งถูกต้อง
- หน้าจอทั้ง 4 แท็บถ่ายจาก browser preview ด้วย Chromium ตัวเดียวกับที่โปรแกรมใช้
- เทสต์ฝั่ง API 37 ข้อใหม่ยิงผ่าน HTTP จริงกับ PostgreSQL จริง ครอบคลุมทุกกฎในหัวข้อ 2

**ยังไม่ได้ตรวจด้วยตัวเอง:** การกดใช้งานจริงหลังล็อกอิน เพราะต้องใช้รหัสผ่าน TCF Workspace ของเจ้าของงาน

---

## 6. ถัดไป — Phase 7 (สต๊อกและ Ledger)

รับเข้า เบิกในฝ่าย โอน คืน ปรับยอด ตัดจำหน่าย ยอดคงเหลือ และบัตรสต๊อก — แท็บ My store, Documents และ Dashboard จะเริ่มมีตัวเลขจริง
