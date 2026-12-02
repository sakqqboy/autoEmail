# TCF Connect — Email Provisioning Module (Specification)

> **คำตัดสินปัจจุบัน — 30 กันยายน 2026:** ฝ่าย HR รับผิดชอบตั้งแต่กรอกข้อมูลo
> ตรวจสอบ สร้าง mailbox จนถึงส่งมอบรหัสผ่าน โดย **ไม่มีขั้นตอนขออนุมัติจากฝ่าย IT**
> เนื้อหา IT-gate ด้านล่างเป็นข้อเสนอเก่าที่เก็บไว้อ้างอิงเท่านั้น เอกสารของระบบที่ใช้งานจริงคือ
> `tcf-asset/docs/EMAIL-PROVISIONING.md`

> เอกสารออกแบบโมดูล "สร้างอีเมลพนักงานใหม่" สำหรับโปรแกรม **TCF Connect**
> อ้างอิงการ reverse-engineer API ของ THAI DATA shared-email ที่ทำสำเร็จแล้ว
>
> - **สถานะ:** Superseded design draft; ไม่ใช่ workflow ที่ใช้งานจริง
> - **ผู้ใช้หลัก:** ฝ่าย HR (กรอกคำขอเอง — self-service)
> - **บริบทระบบ:** TCF Connect เป็นระบบแยกต่างหาก (คนละ stack กับ HRVC) เชื่อมกับ **"ระบบพนักงาน" ผ่าน API ร่วม**
> - **ขอบเขต:** เฉพาะโมดูลนี้ ไม่ได้กำหนดสถาปัตยกรรมรวมของ TCF Connect
>
> **Changelog**
> - v0.3 — ยืนยันให้ HR ดูแล workflow ทั้งหมดและยกเลิก IT approval
> - v0.2 — ผู้ใช้หลักเป็น HR (self-service); ตัดสมมติฐาน stack HRVC; เพิ่มการเชื่อมระบบพนักงาน; เพิ่มการตัดสินใจ Provisioning Model (§4.3); เพิ่ม IT-approval flow
> - v0.1 — ฉบับแรก (IT เป็นผู้กรอก, สมมติ stack Express/PG/React)

---

## 1. Overview

โมดูลให้ **HR กรอกคำขอสร้างอีเมลพนักงานใหม่เอง** ในโปรแกรม TCF Connect แทนการแจ้ง IT ให้ไปคลิกทีละรายในพอร์ทัล THAI DATA

Flow หลัก:
1. HR เลือกพนักงานจาก **ระบบพนักงาน (API ร่วม)** → ระบบเติมชื่อ/แผนก/วันเริ่มงานให้
2. HR กำหนด **ชื่ออีเมล** (HR เป็นผู้ตั้งตาม convention ภายใน) + ยืนยันข้อมูล
3. ระบบสร้าง **รหัสผ่านเริ่มต้นที่แข็งแรง** อัตโนมัติ
4. สร้างกล่องเมลผ่าน THAI DATA API (ดูโมเดลการอนุมัติใน §4.3)
5. ระบบออกเอกสาร/เมลแจ้งผลกลับ HR

**ปัญหาทางธุรกิจ:** งานเดิมช้าและต้องพึ่ง IT ทุกครั้ง; พิมพ์ข้อมูลซ้ำหลายที่ ปริมาณ ~5–10 บัญชี/เดือน (เป็นชุดตอน onboarding)

**เป้าหมาย:** HR ทำเองได้, ลดเวลา/ข้อผิดพลาด, รหัสผ่านปลอดภัยสม่ำเสมอ, มี audit trail, รักษาสิทธิ์ระดับเจ้าของไว้กับผู้ที่ควรถือ

---

## 2. Scope

**In scope**
- ฟอร์ม HR self-service (เลือกพนักงานจากระบบพนักงาน + กำหนดอีเมล) แบบทีละราย/เป็นชุด
- Preview (dry-run) ตรวจก่อนสร้างจริง
- เรียก API สร้าง mailbox ทีละราย ทนต่อ error รายบุคคล
- สุ่มรหัสผ่าน + บังคับเปลี่ยนครั้งแรก
- (Model 2) คิว + หน้าจอ IT ตรวจ/อนุมัติ/สร้าง
- แจ้งผลกลับ HR + Audit logging

**Out of scope (เฟสนี้)**
- ลบ/แก้ไข/ระงับ mailbox
- alias / forwarding / quota รายบุคคล
- การจัดการผู้ใช้ในระบบพนักงาน (เป็นของอีกระบบ)

---

## 3. Actors & Process

| Actor | บทบาท |
|---|---|
| **HR** | ผู้ใช้หลัก — เลือกพนักงาน, กำหนดอีเมล, ส่งคำขอ, รับผลกลับ |
| **IT / Admin** | (Model 2) ตรวจและกดสร้าง; ดูแล token/credential; ดู audit |
| **ระบบพนักงาน** | แหล่งข้อมูลพนักงาน (API ร่วม) |
| **THAI DATA API** | ปลายทางสร้าง mailbox จริง |

**To-Be process**
```
HR เลือกพนักงาน (จากระบบพนักงาน) → กำหนดอีเมล → Preview → ส่งคำขอ
        │
   [Model 1] ระบบสร้างทันที (ใช้ official API credential)
   [Model 2] เข้าคิว → IT ตรวจ+กดสร้าง (IT ใส่ token) 
        │
   ระบบสุ่มรหัส + ยิง THAI DATA API เป็นชุด → แจ้งผลกลับ HR
```

---

## 4. Architecture

### 4.1 หลักการ (stack-agnostic)
TCF Connect เป็นคนละระบบ/คนละ stack — สเปกนี้จึงกำหนดเป็น **ความรับผิดชอบของแต่ละชั้น** ไม่ผูกภาษา/เฟรมเวิร์ก ให้ปรับ implementation ตาม stack จริงของ TCF Connect:

| Layer | ความรับผิดชอบ | ห้าม |
|---|---|---|
| HTTP/Controller | รับ request, ตอบ response, เรียก service | มี business logic |
| Service | ตรรกะธุรกิจ: validate, สุ่มรหัส, จัดลำดับการสร้าง, สร้างเอกสารแจ้ง HR | เรียก HTTP/DB ตรง |
| Repository | เข้าถึงฐานข้อมูล | มี business logic |
| Provider (integration) | ห่อการเรียก **THAI DATA API** และ **ระบบพนักงาน API** | ปนกับ business logic |

หลัก: SOLID, DRY, KISS, Repository + Service Layer, Dependency Injection

### 4.2 Integration Layer
การเรียก external ถูกซ่อนหลัง provider แยก 2 ตัว:

```
service ──► EmployeeDirectoryProvider.getEmployee(id)      # ระบบพนักงาน (API ร่วม)
        └─► ThaiDataProvider.createMailbox(payload)        # THAI DATA
                    └── TokenSource.getToken()   ◄── สลับได้ด้วย config
```

**`TokenSource` — 3 implementation:**

| กลยุทธ์ | คำอธิบาย | ความเสี่ยง | เหมาะกับ |
|---|---|---|---|
| **A. OfficialApiKey** | backend ถือ API credential ทางการ | ต่ำ (unattended) | **Model 1** *(ต้องยืนยันว่า vendor มีให้)* |
| **B. OperatorToken** | ผู้ปฏิบัติงานวาง Bearer token ตอนสร้าง | ปานกลาง (อายุ ~5 ชม.) | **Model 2** (IT เป็นคนใส่ ไม่ใช่ HR) |
| **C. HeadlessLogin** | เก็บ credential + login อัตโนมัติ | สูง (Cloudflare/2FA, เก็บ credential) | ❌ ไม่แนะนำ |

> **สำคัญ:** เพราะผู้ใช้หลักคือ HR ซึ่ง **ต้องไม่ถือ token ระดับเจ้าของ** กลยุทธ์ B จึงผูกกับบทบาท IT เท่านั้น (ใน Model 2) — HR ไม่มีวันเห็น/แตะ token

### 4.3 Provisioning Model — จุดตัดสินใจหลัก

| | **Model 1 — Auto** | **Model 2 — HR submit / IT provision** |
|---|---|---|
| HR | กรอก+ส่ง แล้วเสร็จ | กรอก+ส่ง (เข้าคิว) |
| การสร้างจริง | ระบบทำอัตโนมัติ | IT ตรวจแล้วกดสร้าง |
| ที่มา token | OfficialApiKey (A) | IT ใส่ token (B) หรือ (A) |
| พึ่ง vendor | **ต้องมี** API key ทางการ | ไม่ต้อง |
| Separation of duties | พึ่ง credential ระบบ | ✅ สิทธิ์เจ้าของอยู่กับ IT |
| เริ่มใช้ได้ | เมื่อได้ API key | **ทันที** |

**แนะนำ:** สร้างด้วย **Model 2 ก่อน** (ปลอดภัย ใช้ได้เลย) และออกแบบ `TokenSource`/สถานะคำขอให้ **อัปเกรดเป็น Model 1 ได้ด้วย config** เมื่อยืนยัน API key ทางการ

---

## 5. External APIs

### 5.1 THAI DATA shared-email (reverse-engineered)
Base: `https://api-sharemail.thaidata.cloud/api/v1`

**สร้าง mailbox**
```
POST /shared-email/service/{serviceId}/mailbox
Authorization: Bearer <JWT>
Content-Type: application/json

{
  "address": "S.Marisa@tokyoconsultingfirmthailand.com",
  "displayName": "Marisa Samakkasettakorn",
  "password": "<generated>",
  "mustChangePassword": true,
  "quotaBytes": 0
}
```
- `serviceId` = `1015571` (config ต่อบริการ); `quotaBytes: 0` = ค่าเริ่มต้น server
- **ลิสต์:** `GET /shared-email/service/{serviceId}/mailbox?limit=&page=` (ตรวจซ้ำ/แสดงผล)
- **Auth:** JWT (HS256) Bearer, `isOwner:true`, อายุ ~5 ชม. → ต้องมีกลไก refresh/re-enter

### 5.2 ระบบพนักงาน (API ร่วม) — *contract ยังไม่ทราบ (Open Q)*
ใช้เพื่อ:
- ค้นหา/เลือกพนักงานใหม่
- ดึงชื่อ (ไทย/อังกฤษ), แผนก, ตำแหน่ง, วันเริ่มงาน มาเติมฟอร์มอัตโนมัติ

ต้องการจากทีมระบบพนักงาน: endpoint ค้นหา/รายละเอียด, ฟิลด์ที่ให้, วิธี auth, employee id ที่ใช้อ้างอิงข้ามระบบ

---

## 6. Data Model

ใช้ migration, FK, index, timestamp, soft delete
**ความปลอดภัย: ไม่เก็บรหัสผ่านในฐานข้อมูล** — ส่งต่อ HR แล้วทิ้ง

### `provisioning_request`
| column | type | note |
|---|---|---|
| id | uuid PK | |
| service_id | text | THAI DATA service id |
| requested_by | uuid FK→user | **HR ผู้กรอก** |
| status | enum(`draft`,`submitted`,`approved`,`processing`,`completed`,`partial`,`rejected`,`failed`) | รองรับ IT-gate (Model 2) |
| reviewed_by | uuid null FK→user | IT ผู้ตรวจ (Model 2) |
| reviewed_at | timestamptz null | |
| created_at/updated_at/deleted_at | timestamptz | |

### `provisioning_item`
| column | type | note |
|---|---|---|
| id | uuid PK | |
| request_id | uuid FK | index |
| employee_ref | text null | id พนักงานจากระบบพนักงาน |
| email_address | citext | full address |
| display_name | text | |
| position/department/start_date/note | | เติมจากระบบพนักงาน/แก้ได้ |
| status | enum(`pending`,`created`,`failed`,`skipped`) | |
| error_message | text null | |
| provisioned_at | timestamptz null | |
| UNIQUE(request_id, email_address) | | กันซ้ำในคำขอ |

### `audit_log`
`id, actor_user_id, action, entity, entity_id, metadata(jsonb ไม่มีรหัสผ่าน), ip_address, created_at` — ระบบปัจจุบันใช้ action เช่น `request.submit`, `request.provision`, `mailbox.create`

---

## 7. Internal API Design

Namespace: `/api/v1/email-provisioning` — response format คงที่, HTTP status ถูกต้อง, validation, pagination/filter/sort

| Method | Endpoint | ผู้ใช้ | คำอธิบาย |
|---|---|---|---|
| GET | `/employees/search?q=` | HR | ค้นพนักงานจากระบบพนักงาน (proxy) |
| POST | `/requests` | HR | สร้างคำขอ + items[] |
| POST | `/requests/:id/preview` | HR | dry-run (validate, ตรวจซ้ำ; ยังไม่ยิง API) |
| POST | `/requests/:id/submit` | HR | ส่งเข้าคิว (Model 2) |
| GET | `/requests` | HR/IT | ลิสต์ (filter `status`) |
| GET | `/requests/:id` | HR/IT | รายละเอียด + สถานะราย item |
| POST | `/requests/:id/approve` | **IT** | (Model 2) อนุมัติ + สร้างจริง (แนบ token) |
| POST | `/requests/:id/reject` | **IT** | ปฏิเสธพร้อมเหตุผล |
| GET | `/requests/:id/hr-notification` | HR/IT | ร่างเมลแจ้งผล |

Response: `{ "success": bool, "data": ..., "error": ... }`
Status ที่ต้องรองรับ: 200/201, 400, 401 (token หมดอายุ→ให้ IT ใส่ใหม่), 403 (บทบาทไม่พอ), 409 (ซ้ำ), 422, 502/503

---

## 8. Frontend

**หน้าจอฝั่ง HR**
- **EmployeePicker** — ค้นหา/เลือกพนักงานจากระบบพนักงาน (auto-fill)
- **RequestForm** — กำหนดอีเมล + ตรวจข้อมูล (ทีละราย/เป็นชุด); validate client-side
- **PreviewTable** — ผล dry-run + ธงเตือน (ซ้ำ/รูปแบบผิด)
- **MyRequests** — ติดตามสถานะคำขอ + ดูผล/เมลแจ้ง

**หน้าจอฝั่ง IT (Model 2)**
- **ReviewQueue** — คำขอรออนุมัติ
- **TokenGate** — ช่องใส่ Bearer token (masked, session-scoped, ไม่ persist) เฉพาะ IT
- **ProvisionProgress** — สถานะทีละราย (✓/✗)

ทุกหน้า: component-based, responsive, accessible, มี loading/empty/error/skeleton

---

## 9. Security

| ด้าน | มาตรการ |
|---|---|
| RBAC | HR = สร้าง/ส่งคำขอ; IT = อนุมัติ/สร้าง/ดู audit; **HR เข้าถึง token ไม่ได้** |
| Separation of duties | (Model 2) การสร้าง mailbox (สิทธิ์เจ้าของ) อยู่กับ IT เท่านั้น |
| Token handling | ไม่ persist; in-memory ต่อ session; ไม่ log; เฉพาะบทบาท IT |
| Password | ไม่เก็บใน DB; ส่งผ่านช่องแจ้ง HR เท่านั้น |
| Domain allowlist | รับเฉพาะ `@tokyoconsultingfirmthailand.com` |
| Input validation | รูปแบบอีเมล, ความยาว, อักขระต้องห้าม; sanitize ข้อมูลจากระบบพนักงาน |
| Transport | HTTPS/TLS ทุกชั้น |
| Audit | บันทึกทุกการ submit/approve/create (ไม่มีรหัสผ่าน) |
| Rate limiting | จำกัดฝั่งเรา + เว้นช่วงเรียก THAI DATA |
| Secret management | credential/serviceId ผ่าน env/secret manager |

---

## 10. Password Policy
- 16 อักขระ, CSPRNG (`crypto`), ครบ 4 กลุ่ม (lower/upper/digit/special)
- ตัดอักขระกำกวม (`0/O`,`1/l/I`)
- `mustChangePassword: true` เสมอ (รหัสเริ่มต้นเป็น one-time)

---

## 11. Error Handling & Idempotency
- ประมวลผลทีละ item — หนึ่งรายล้มไม่ทำให้ทั้งชุดล้ม; เก็บ `error_message`
- `401` กลางคัน → หยุดปลอดภัย, ที่เหลือ `pending`, ให้ IT ใส่ token ใหม่แล้ว resume เฉพาะที่ค้าง
- `409` ซ้ำ → `skipped/failed` ไม่ล้มทั้งชุด
- Retry เฉพาะ error ชั่วคราว (5xx/timeout) แบบมีเพดาน
- Idempotency: provision ซ้ำต้องข้าม item ที่ `created` แล้ว

---

## 12. Testing Strategy
- **Unit:** password generator, email normalizer, validators, HR-notification builder
- **Integration:** ThaiDataProvider (mock HTTP), EmployeeDirectoryProvider (mock), token-expiry flow, partial-failure batch
- **Feature/E2E:** HR สร้าง→preview→submit ; IT approve→provision→notify
- ต้องมี dry-run/mocked provider เพื่อทดสอบโดยไม่สร้าง mailbox จริง

---

## 13. Migration จาก CLI เดิม
ตรรกะพิสูจน์แล้วใน CLI `provision-mailboxes.js` (reference):
`normalizeEmail`, `generatePassword`, `createMailbox`, `buildHrEmail` → map เข้า service/password/provider/notification ตามลำดับ

---

## 14. Risks
| id | ความเสี่ยง | ผลกระทบ | การรับมือ |
|---|---|---|---|
| R-1 | Cloudflare บล็อกการเรียก API จาก server | สร้างไม่ได้ผ่าน backend | ทดสอบ integration แต่เนิ่น ๆ; fallback เรียกจาก client ที่ auth แล้ว หรือขอ vendor whitelist |
| R-2 | Model 1 ต้องมี API key ทางการ ที่อาจไม่มี | HR self-service เต็มรูปแบบทำไม่ได้ | เริ่มด้วย Model 2 (IT-gate) ที่ไม่พึ่ง vendor |
| R-3 | contract ระบบพนักงานยังไม่ชัด | auto-fill ทำไม่ได้ | ยืนยัน contract ก่อน; ถ้าไม่มี ให้ HR กรอกมือชั่วคราว |
| R-4 | vendor เปลี่ยนโครง API | integration พัง | รวมไว้ที่ provider เดียว + integration test |
| R-5 | รหัสผ่านรั่วผ่านช่องแจ้ง HR | ความปลอดภัย | mustChangePassword + ช่องทางควบคุม + ไม่ persist |

---

## 15. Open Questions
1. **Stack ของ TCF Connect** คืออะไร (ภาษา/เฟรมเวิร์ก/ฐานข้อมูล/frontend) — จำเป็นสำหรับ implementation plan
2. **เลือก Provisioning Model:** Model 1 (auto) หรือ Model 2 (IT-gate)? — ชี้ทั้งสถาปัตยกรรม auth และ data model
3. **THAI DATA มี API credential ทางการหรือไม่** — เงื่อนไขของ Model 1
4. **Contract ระบบพนักงาน (API ร่วม):** endpoint/ฟิลด์/auth/employee id
5. **การแจ้งผล HR:** ให้ TCF Connect ส่งเมลตรง (ต่อ SMTP) หรือ generate ร่างให้ตรวจแล้วส่งเอง
6. **นโยบาย quota:** ใช้ default (`0`) เสมอ หรือกำหนดต่อคน
7. **Naming convention อีเมล:** HR ตั้งอิสระ หรือมีกติกาให้ระบบช่วย validate/แนะนำ

---

## Appendix A — JWT ที่สังเกต
```
alg: HS256, typ: JWT
payload: { user_id, userid, isOwner: true, iat, exp }   # exp-iat = 18000s (~5h)
```

## Appendix B — payload ที่สังเกตจริง
```json
{ "address": "S.Marisa1@tokyoconsultingfirmthailand.com",
  "displayName": "Marisa Samakkasettakorn1",
  "mustChangePassword": true, "password": "P@ssw0rd123", "quotaBytes": 0 }
```
(`1` ต่อท้าย = ข้อมูลทดสอบ)

## Appendix C — ค่าตั้งของระบบจริง
| ค่า | ปัจจุบัน |
|---|---|
| THAI DATA API base | `https://api-sharemail.thaidata.cloud/api/v1` |
| serviceId | `1015571` |
| โดเมนอีเมล | `@tokyoconsultingfirmthailand.com` |
| Webmail login | `https://mail-359.thaidata.cloud/` |
