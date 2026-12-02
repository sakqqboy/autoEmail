# TCF ASSET — สัญญา API (Phase 3)

| | |
|---|---|
| สถานะ | **รออนุมัติ** (จุด STOP ของ Phase 3) ยังไม่มี logic |
| วันที่ | 2026-09-19 |
| ตัวสัญญา | [`../openapi.yaml`](../openapi.yaml) (OpenAPI 3.1) — **เป็นหลักฐานอ้างอิงเรื่องรูปร่างข้อมูล** เอกสารนี้อธิบายกติกาและเหตุผล |
| อ่านแบบหน้าเว็บ | [`api.html`](api.html) เปิดในเบราว์เซอร์ได้เลย (สร้างจาก openapi.yaml) |
| ขนาด | 104 operation, 79 path, 106 schema |
| ตรวจแล้ว | `redocly lint` ผ่านไม่มี error/warning และเทสต์สัญญา 502 ตัวผ่าน (`api/test/contract/openapi.test.ts`) |

---

## 1. ภาพรวม

Base URL: dev `http://127.0.0.1:9060/api/v1` (เริ่มใช้ได้ Phase 5), production `https://<host>/api/v1` เมื่อได้ DNS

| กลุ่ม | จำนวน | สาระ |
|---|--:|---|
| System | 4 | `/health`, `/version`, `/auth/me`, `/dashboard` |
| Organization | 14 | ฝ่าย, ชื่อฝ่ายจาก TCG, คลัง, ที่จัดเก็บ |
| Catalogue | 26 | หมวด, หน่วย, วัสดุ, บาร์โค้ด, ค่าต่อคลัง, แคตตาล็อกข้ามฝ่าย, ครุภัณฑ์รายชิ้น |
| Stock | 2 | ยอดคงเหลือ, ledger |
| Stock documents | 11 | รับเข้า เบิก โอน คืน ปรับยอด ตัดจำหน่าย |
| Requisitions | 11 | ใบขอเบิกและสายอนุมัติ |
| Counts | 13 | รอบตรวจนับรายเดือน |
| Reports | 6 | รายงาน 6 ฉบับตามสเปก 11.4 |
| Administration | 10 | ผู้ใช้, สิทธิ์, audit log, ตั้งค่า |
| Notifications | 3 | กระดิ่ง |
| Attachments | 4 | ไฟล์แนบ |

---

## 2. การยืนยันตัวตน

```
TCF Connect (main process)                 TCF ASSET API                       TCG Workspace
  │  Authorization: Bearer <TCG JWT>          │                                    │
  │  X-Client-Version: 0.5.0                  │                                    │
  ├──────────────────────────────────────────►│  (ไม่มีใน cache หรือเกิน 10 นาที)       │
  │                                           ├─ GET /api/employees ──────────────►│
  │                                           │◄─ 200 รายชื่อ (token จริง) ─────────┤
  │                                           │  หาแถวของตัวเองจาก id ใน token        │
  │                                           │  → ฝ่าย, สิทธิ์จาก role_assignments    │
  │◄──────────────────────────────────────────┤                                    │
```

- ไม่มี `/auth/login`, `/auth/refresh`, `/auth/logout` (S2) — หมด session ก็ล็อกอิน TCF Connect ใหม่ตามเดิม
- `X-Client-Version` ต่ำกว่า `minClientVersion` → `426 CLIENT_OUTDATED` หน้าจอบอกให้อัปเดต (สเปก 7.7)
- TCG ติดต่อไม่ได้ → `503 DIRECTORY_UNAVAILABLE` (คนที่ยืนยันแล้วใช้ต่อได้ถึง 10 นาที)
- `GET /auth/me` คืนตัวตน ฝ่าย บทบาท และ `can` (สิ่งที่หน้าจอควรแสดงปุ่ม) — เซิร์ฟเวอร์ยังตรวจซ้ำทุก request เสมอ
- SYS_ADMIN คนแรก (`TH5002`) ได้สิทธิ์ตอนเรียก `/auth/me` ครั้งแรก

---

## 3. รูปแบบคำตอบและข้อผิดพลาด

```json
{ "success": true, "data": { }, "meta": { "page": 1, "pageSize": 20, "total": 134 } }
{ "success": false, "error": { "code": "INSUFFICIENT_STOCK", "message": "...", "details": [ { "field": "lines[0].qtyIssued", "message": "available 5 BOX, requested 10 BOX" } ], "traceId": "0f7c2b9e" } }
```

ข้อความใน `message` เป็น**ภาษาอังกฤษแบบคนทั่วไปอ่านเข้าใจและบอกว่าต้องทำอะไรต่อ** (D5) ไม่มี stack trace ชื่อตาราง หรือ connection string

| code | HTTP | ใช้เมื่อ | มาจาก |
|---|---|---|---|
| `VALIDATION_ERROR` | 400 | ข้อมูลไม่ผ่าน | zod / `TA020`, `23503`, `23514` |
| `UNAUTHORIZED` | 401 | ไม่มี token หรือ TCG ไม่รับแล้ว | |
| `FORBIDDEN` | 403 | สิทธิ์ไม่พอ / ไม่ใช่คลังของตน | ตาราง `can()` |
| `NOT_FOUND` | 404 | ไม่มี หรือไม่มีสิทธิ์รู้ว่ามี | |
| `CONFLICT` | 409 | `rowVersion` ไม่ตรง, สถานะเปลี่ยนไปแล้ว, ซ้ำ | `TA002`, `TA003`, `23505`, `40P01` |
| `INSUFFICIENT_STOCK` | 422 | ของไม่พอ | `TA010` |
| `PERIOD_LOCKED` | 422 | งวดปิดแล้ว | `TA011` |
| `WAREHOUSE_FROZEN` | 422 | คลังกำลังนับแบบ FREEZE | `TA012` |
| `COUNT_VARIANCE_UNRESOLVED` | 422 | ผลต่างยังไม่มีเหตุผล | `TA013` |
| `CLIENT_OUTDATED` | 426 | TCF Connect เก่าเกินไป | **เพิ่มจากสเปก** (สเปก 7.7) |
| `RATE_LIMITED` | 429 | เรียกถี่เกิน | |
| `INTERNAL_ERROR` | 500 | ที่ไม่คาดคิด — log พร้อม traceId | `TA001`, `42501` = บั๊กเสมอ |
| `DIRECTORY_UNAVAILABLE` | 503 | ติดต่อ TCG Workspace ไม่ได้ | **เพิ่มจากสเปก** (ARCHITECTURE 5.2) |

---

## 4. กติการ่วม

| เรื่อง | กติกา |
|---|---|
| ชื่อฟิลด์ | camelCase; id เป็นจำนวนเต็ม |
| จำนวน | JSON number ทศนิยมไม่เกิน 3 ตำแหน่ง (เกินถูกปฏิเสธ ไม่ปัดเงียบ ๆ) |
| วันที่ธุรกิจ | `YYYY-MM-DD` เวลากรุงเทพฯ; เวลา (timestamp) เป็น ISO 8601 UTC — หน้าจอแสดงแบบ `19 Sep 2026` |
| หน้า | `page` เริ่ม 1, `pageSize` ค่าเริ่มต้น 20 สูงสุด 200, มี `meta.total` เสมอ |
| เรียง | `sort=createdAt:desc,docNo:asc` รับเฉพาะฟิลด์ที่แต่ละ endpoint ระบุ |
| กรอง | query parameter ที่ตั้งชื่อไว้เท่านั้น ไม่รับชื่อคอลัมน์หรือ SQL |
| `rowVersion` | ทุกการเปลี่ยนเอกสาร/ใบขอเบิก/รอบนับต้องส่งเลขที่อ่านมา ไม่ตรง → `409 CONFLICT` ไม่มีอะไรเปลี่ยน (ยกเว้น `PUT /count-sessions/{id}/lines` เพราะหลายคนนับพร้อมกันได้ และทุกตัวเลขเป็นแถวใหม่อยู่แล้ว) |
| `Idempotency-Key` | **บังคับ** บน 4 action ที่ย้ายสต๊อก: `stock-documents/{id}/post`, `stock-documents/{id}/confirm-receipt`, `requisitions/{id}/issue`, `count-sessions/{id}/approve` — key เดิม+เนื้อหาเดิม → ได้คำตอบแรกซ้ำ; key เดิม+เนื้อหาต่าง → `400`; ส่งซ้ำระหว่างที่อันแรกยังทำอยู่ → `409` |
| ไฟล์ | `format=json\|xlsx\|csv` สตรีมพร้อม `Content-Disposition`; PDF ให้ TCF Connect ทำจาก JSON (S7) |
| ไม่มีการลบ | เอกสาร ใบขอเบิก รอบนับ ใช้ `cancel`; ข้อมูลหลักที่มีประวัติใช้ `isActive: false` |

---

## 5. สถานะและ action

### 5.1 เอกสารสต๊อก

```
RECEIVE / ISSUE / RETURN     DRAFT ──post──► POSTED
ADJUST / SCRAP               DRAFT ──submit──► WAITING_APPROVAL ──approve──► APPROVED ──post──► POSTED
                                                 └──reject──► DRAFT
TRANSFER                     DRAFT ──post──► IN_TRANSIT ──confirm-receipt──► POSTED
ทุกแบบ (ก่อนย้ายสต๊อก)        ──cancel──► CANCELLED
POSTED                       ──reverse──► (เอกสารร่างใหม่ที่กลับทุกบรรทัด แล้วเดินตามเส้นทางของประเภทนั้น)
```

- **อนุมัติกับยืนยันแยกกัน** สำหรับ ADJUST/SCRAP: หัวหน้าอนุมัติจำนวน แล้วเจ้าหน้าที่คลังเป็นคนยืนยัน (ตรงกับ endpoint `approve` + `post` ในสเปก 11.4)
- **reverse ไม่ย้ายสต๊อกทันที** — สร้างร่างให้ทบทวนก่อน (สเปก 12.6) และปรับยอดกลับยังต้องผ่านอนุมัติ
- **ครุภัณฑ์:** ชิ้นที่ออก/คืน ระบุใน `assetUnitIds` ของบรรทัดตั้งแต่ร่าง; ชิ้นใหม่ที่เข้า (RECEIVE, ADJUST +1) ตั้งรหัสใน `newAssetUnits` ตอน `post` — ไม่มี endpoint สร้างครุภัณฑ์ลอย ๆ เพื่อไม่ให้มีชิ้นที่ไม่มีเอกสารรับเข้า (migration 010 เพิ่มมาเพื่อเรื่องนี้)

### 5.2 ใบขอเบิก

```
DRAFT ─submit─► SUBMITTED ─approve(ขั้น 1, ถ้าเปิด)─► APPROVED_BY_REQUESTER_DEPT ─approve(ขั้น 2)─► APPROVED
                    └────────────────approve(ขั้น 2)──────────────────────────────────────────────┘
APPROVED ─issue─► PARTIALLY_ISSUED ─issue─► ISSUED ─confirm-receipt─► RECEIVED
                        └──close-short (มีเหตุผล)──► ISSUED
SUBMITTED / APPROVED_BY_REQUESTER_DEPT / APPROVED ─reject (มีเหตุผล)─► REJECTED
ก่อนจ่ายของ ─cancel─► CANCELLED
```

- เซิร์ฟเวอร์รู้เองว่าเป็นขั้นไหน ผู้อนุมัติส่งแค่ `approve`
- `waitingFor` ในทุกใบบอกว่ารอใคร ใช้ทำตัวติดตามแบบขั้นบันได (สเปก 12.4)
- **การอนุมัติไม่จองของ** `available` คือยอดจริง ณ ตอนนั้น ถ้าตอนจ่ายของไม่พอ ได้ `422` พร้อมจำนวนที่มี แล้วจ่ายบางส่วนได้

### 5.3 รอบนับ

```
(open) OPEN ─start─► COUNTING ─submit─► REVIEW ─approve─► ADJUSTED ─close─► CLOSED
                          ▲                 │
                          └────recount──────┘
OPEN / COUNTING / REVIEW ─cancel─► CANCELLED
```

- `PUT /count-sessions/{id}/lines` บันทึกตัวเลขเป็นชุด (ตอน COUNTING) และเหตุผลของผลต่าง (COUNTING หรือ REVIEW) — ตัวเลขทุกครั้งเป็นประวัติใหม่ ไม่เขียนทับ
- blind count: ระหว่าง COUNTING ผู้นับไม่เห็น `systemQty`/`expectedQty`/`varianceQty` (เป็น `null`) — หัวหน้า SYS_ADMIN AUDITOR เห็น
- `approve` สร้าง อนุมัติ และยืนยันใบปรับยอดให้เองในครั้งเดียว ถ้าเป็นครุภัณฑ์ต้องระบุชิ้นที่หาย/เจอใน `assets`
- `close` คำนวณความแม่นยำและล็อกงวด — ย้อนไม่ได้

---

## 6. สิทธิ์ (สรุปจากสเปก 5.2 — รายละเอียดอยู่ในบรรทัด **Who:** ของแต่ละ operation)

| action | SYS_ADMIN | DEPT_HEAD | STOCK_KEEPER | STAFF | AUDITOR |
|---|:-:|:-:|:-:|:-:|:-:|
| ดูยอด/ledger คลังฝ่ายตน | ✔ | ✔ | ✔ | ✔ | ✔ |
| ดูยอดคลังฝ่ายอื่น | ✔ | ✔ | ✔ | เฉพาะที่เปิดให้ขอเบิก | ✔ |
| สร้างใบขอเบิก | ✔ | ✔ | ✔ | ✔ | ✖ |
| อนุมัติใบขอเบิก | ✔ | ฝ่ายตน (ไม่ใช่ใบของตัวเอง) | ✖ | ✖ | ✖ |
| จ่ายของ / ปฏิเสธหลังอนุมัติ / ปิดยอดค้าง | ✔ | ✖ | คลังที่ดูแล | ✖ | ✖ |
| รับเข้า / โอน / คืน / สร้างใบปรับยอด | ✔ | ✖ | คลังที่ดูแล | ✖ | ✖ |
| อนุมัติใบปรับยอด | ✔ | ฝ่ายตน (ไม่ใช่คนตั้งเรื่อง) | ✖ | ✖ | ✖ |
| เปิดรอบนับ / บันทึกนับ | ✔ | ✔ | คลังที่ดูแล | ✖ | ✖ |
| อนุมัติผลต่าง / ปิดรอบ | ✔ | ฝ่ายตน | ✖ | ✖ | ✖ |
| แก้ข้อมูลหลัก (รวมจุดสั่งซื้อและการเปิดให้ขอเบิก) | ✔ | ✖ | ✖ | ✖ | ✖ |
| รายงาน | ทั้งหมด | ฝ่ายตน | คลังที่ดูแล | ✖ | ทั้งหมด |
| audit log | ✔ | ฝ่ายตน | ✖ | ✖ | ✔ |
| ผู้ใช้ / สิทธิ์ / ตั้งค่า | ✔ | ✖ | ✖ | ✖ | ดูได้ |

---

## 7. ตัวอย่างเส้นทางหลัก

**ขอเบิกข้ามฝ่าย (สเปก 17 ข้อ 19)** — พนักงานฝ่ายบัญชีขอกระดาษจากคลัง IT

| # | ใคร | เรียก | ผล |
|---|---|---|---|
| 1 | พนักงาน ACC | `GET /catalog?warehouseId=3&q=paper` | เห็นเฉพาะรายการที่ IT เปิดให้ขอเบิก |
| 2 | พนักงาน ACC | `POST /requisitions` | `REQ-202609-0019` DRAFT, `isCrossDepartment: true` |
| 3 | พนักงาน ACC | `POST /requisitions/77/submit` | SUBMITTED, หัวหน้า IT ได้แจ้งเตือน |
| 4 | หัวหน้า IT | `POST /requisitions/77/approve` (อนุมัติ 5 รีม) | APPROVED, บันทึกผู้อนุมัติขั้น 2 |
| 5 | เจ้าหน้าที่คลัง IT | `POST /requisitions/77/issue` + `Idempotency-Key` (จ่าย 3) | PARTIALLY_ISSUED, สร้าง `ISS-202609-0042` และตัด ledger |
| 6 | เจ้าหน้าที่คลัง IT | `POST /requisitions/77/close-short` | ISSUED พร้อมเหตุผล |
| 7 | พนักงาน ACC | `POST /requisitions/77/confirm-receipt` | RECEIVED |
| 8 | ใครก็ได้ในฝ่าย IT | `GET /items/101/ledger?warehouseId=3` | เห็นแถว ISSUE −1500 แผ่น ผู้รับคือ ACC |

**รอบนับเดือน (สเปก 17 ข้อ 20)**: `POST /count-sessions` → `start` → `PUT …/lines` → `submit` → (`recount` → `PUT …/lines` → `submit`) → `PUT …/lines` ใส่เหตุผล → `approve` (หัวหน้า) → `close` → ยอดในระบบเท่ากับที่นับ และงวดถูกล็อก

---

## 8. เทียบกับสเปก 11.4

| | endpoint | เหตุผล |
|---|---|---|
| **ตัด** | `POST /auth/login`, `/auth/refresh`, `/auth/logout` | S2 ใช้ล็อกอิน TCG |
| **แคบลง** | `CRUD /users` → `GET`, `GET/{id}`, `PATCH/{id}` (ตั้งฝ่ายเอง) | ผู้ใช้มาจาก TCG ไม่สร้าง/ลบที่นี่ |
| **เปลี่ยน** | `format=pdf` ของใบนับและรายงาน | S7 — PDF ทำใน TCF Connect |
| **เพิ่ม** (เกณฑ์ตรวจรับ 21 บังคับ) | `POST/PATCH /departments`, `POST/PATCH /warehouses`, `POST /warehouses/{id}/locations`, `PATCH /locations/{id}` | "สร้าง/แก้ไขฝ่าย คลัง ที่จัดเก็บได้" |
| **เพิ่ม** (ต้องใช้จริง) | `/department-aliases`, `/directory/refresh`, `/role-assignments` | จับคู่ชื่อฝ่ายจาก TCG, กำหนดสิทธิ์ |
| **เพิ่ม** | `/items/{id}/units`, `/items/{id}/barcodes`, `/barcodes/{barcode}`, `/items/{id}/warehouse-settings` | หน่วยนับ, บาร์โค้ดแยกต่อหน่วยบรรจุ, จุดสั่งซื้อ (BR-10, BR-14) |
| **เพิ่ม** | `/catalog`, `/dashboard` | หน้าจอแคตตาล็อกข้ามฝ่ายและแดชบอร์ด (สเปก 12.4) |
| **เพิ่ม** | `/asset-units` (อ่าน + แก้ serial/หมายเหตุ) | ครุภัณฑ์รายชิ้น |
| **เพิ่ม** | `/requisitions/{id}/close-short`, `/count-sessions/{id}/cancel`, `/count-sessions/{id}/lines` (GET) | สเปก 8.3 "จนกว่าจะจ่ายครบหรือถูกปิด", สถานะ CANCELLED, ใบนับ 5,000 บรรทัดต้องแบ่งหน้า |
| **เพิ่ม** | `/notifications/read-all`, `/attachments` | กระดิ่ง, ไฟล์แนบตามสเปก 14.8 |

---

## การซิงค์ Employee Directory (16 ตุลาคม 2026)

`POST /workspace/directory/sync-tcg` รับ body `{}` ใช้ session ปัจจุบัน และอนุญาต
IT, HR และผู้ดูแลระบบ เซิร์ฟเวอร์ดึง `/api/employees` ซึ่งเป็นรายชื่อ Active
ทุกฝ่าย แล้วเติมรายละเอียดที่บัญชีอ่านได้จาก `/api/items/employees` โดยจับคู่ด้วย
TCG ID บัญชี Senior อาจได้รายละเอียดเพียงฝ่ายตนเอง แต่ยังอัปเดตรายชื่อรวมได้

บันทึกใน transaction เดียว ไม่อัปโหลด SQLite ของเครื่องผู้ใช้ และไม่เปลี่ยนข้อมูล
ที่ไม่มีในคำตอบเป็นค่าว่าง ไม่ลบหรือปิดใช้งานผู้ที่ต้นทางไม่ส่งกลับมา เก็บ manual
assignment และ reporting line เดิมไว้ บัญชีฝ่ายอื่นไม่มีสิทธิ์เรียกซิงค์
สิทธิ์แก้โครงสร้างด้วยมือยังแยกจากสิทธิ์ซิงค์

ผลลัพธ์ `coverage` แยกจำนวน roster, detailed, retained, missingActive,
departments, positions และ detailsUnavailable จึงไม่อ้างว่ารายละเอียดครบทุกคน
เมื่อ API จำกัดสิทธิ์ การตรวจจำนวนเทียบกับพนักงาน Active เดิม ไม่รวม Inactive
และไม่ใช้การมี/ไม่มีเวลาเข้างานตัดสินความครบถ้วน ผลที่หายจาก roster บางส่วน
แสดงให้ตรวจทานโดยไม่เปลี่ยนพนักงานที่หายเป็น Inactive

## 9. การตรวจว่าสัญญาถูก

```
npx @redocly/cli lint openapi.yaml          # รูปแบบ OpenAPI (config: redocly.yaml)
cd api && npm test                           # รวมเทสต์สัญญา
npx @redocly/cli build-docs openapi.yaml -o docs/api.html   # สร้างหน้าเว็บใหม่หลังแก้
```

เทสต์สัญญา (`api/test/contract/openapi.test.ts`) ตรวจ:

- ตัวอย่างทุกตัวใน schema, request, response, parameter ตรงกับ schema ของมัน (ตัวตรวจเองมีเทสต์ว่าจับของผิดได้)
- ทุก operation มีชื่อไม่ซ้ำและมี tag
- 4 action ที่ย้ายสต๊อกบังคับ `Idempotency-Key`
- ทุก action ที่เปลี่ยนเอกสารบังคับ `rowVersion`
- ครบทุก endpoint ในสเปก 11.4 (หัก 3 ตัวของ auth) และไม่มี endpoint ล็อกอินของตัวเอง

ตั้งแต่ Phase 5 คำตอบจริงของ API จะถูกตรวจกับ schema ชุดเดียวกันนี้

---

## 10. ข้อตัดสินใน Phase 3 ที่ขอให้ยืนยัน

1. **ข้อมูลหลักแก้ได้เฉพาะ SYS_ADMIN** — ตามสเปก 5.2 ตรงตัว รวมถึงจุดสั่งซื้อ (reorder point) และการเปิดให้ฝ่ายอื่นขอเบิก ในทางปฏิบัติอาจอยากให้ **หัวหน้าฝ่าย/เจ้าหน้าที่คลังตั้งสองอย่างนี้เองสำหรับคลังของตน** — ถ้าต้องการ บอกได้ แก้แค่บรรทัด Who
2. **อนุมัติไม่จองของ** — ยอดที่เห็นคือยอดจริง ถ้าสองใบได้อนุมัติแย่งของชิ้นเดียวกัน ใบที่จ่ายทีหลังจะได้ "ของไม่พอ" แล้วจ่ายบางส่วนหรือปฏิเสธ (สเปก 8.3) การจองของเป็นฟีเจอร์นอกสเปก
3. **ADJUST/SCRAP อนุมัติกับยืนยันเป็นสองขั้น** (หัวหน้าอนุมัติ → เจ้าหน้าที่คลังยืนยัน) ส่วนผลต่างจากรอบนับ `approve` ทำทั้งหมดในครั้งเดียว
4. **reverse สร้างร่างก่อน** ไม่ย้อนสต๊อกทันที
5. **พนักงานทั่วไป (STAFF) ไม่เห็นหน้ารายงาน** — สเปก 5.2 ไม่ได้ระบุ จึงให้เฉพาะผู้มีบทบาท
6. **ลบ SYS_ADMIN คนสุดท้ายไม่ได้** — กันระบบไม่มีผู้ดูแล
