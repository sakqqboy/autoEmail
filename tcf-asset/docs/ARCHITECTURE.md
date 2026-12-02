# TCF ASSET — สถาปัตยกรรม (Phase 1)

| | |
|---|---|
| สถานะ | **Draft — รออนุมัติ** (จุด STOP ของ Phase 1) |
| วันที่ | 2026-09-19 |
| อ้างอิง | `TCF-ASSET-MASTER-PROMPT_2.md` (ต่อไปเรียก "สเปก") |
| ขอบเขต | สถาปัตยกรรม สแต็ก โครงสร้างโฟลเดอร์ ขอบเขตโมดูล ความเสี่ยง และแผนเฟสถัดไป ยังไม่มีโค้ด |

ทุกข้อเท็จจริงเกี่ยวกับ TCF Connect และ TCG Workspace ในเอกสารนี้ได้จากการอ่านโค้ดจริงเมื่อ 2026-09-19 และระบุที่มาไว้ ถ้าโค้ดเปลี่ยนภายหลัง ให้เชื่อโค้ด ไม่ใช่เอกสารนี้

---

## 1. โจทย์ด้วยคำของเรา

TCF ASSET คือระบบคลังวัสดุ–อุปกรณ์ที่แต่ละฝ่ายเป็นเจ้าของคลังของตัวเอง และทำงานเป็นเครื่องมือหนึ่งใน TCF Connect

- **ห้าฝ่ายมีคลัง:** Accounting, HR, IT, Legal, M&A
- **สามกลุ่มขอเบิกได้อย่างเดียว:** JP Management, Financial Audit, Management
- **ยอดเปลี่ยนได้ทางเดียว:** ผ่านเอกสารที่ยืนยันแล้ว (`POSTED`) และทุกการเคลื่อนไหวถูกเขียนลง ledger ที่แก้ไขหรือลบไม่ได้
- **เบิกข้ามฝ่าย:** ฝ่ายเจ้าของคลังต้องอนุมัติเสมอ จากนั้นเจ้าหน้าที่คลังจ่ายของ และผู้ขอยืนยันรับ
- **นับทุกเดือนตามเดือนปฏิทิน:** ระบบ snapshot ยอดไว้ก่อน → บันทึกยอดนับจริง → ระบุสาเหตุของผลต่าง → หัวหน้าฝ่ายอนุมัติ → ระบบสร้างใบปรับยอดให้ → ปิดรอบและล็อกงวด
- **ล็อกอิน:** ทุกคนใช้บัญชี TCG Workspace ที่ใช้เข้า TCF Connect อยู่แล้ว TCF ASSET ไม่มีรหัสผ่านของตัวเอง
- **Office Supplies ใน TCG Workspace อยู่นอกขอบเขต:** ไม่ย้ายข้อมูลมา และไม่เชื่อมต่อกัน

---

## 2. การตัดสินใจที่บันทึกแล้ว

| # | เรื่อง | ข้อตัดสิน | ที่มา |
|---|---|---|---|
| D1 | ที่วางเซิร์ฟเวอร์ | dev ในเครื่องนี้ก่อน แล้วค่อยขึ้นคลาวด์ ส่วน DNS จะแจ้งภายหลัง | เจ้าของงาน 2026-09-19 |
| D2 | ทะเบียนพนักงานและการล็อกอิน | ใช้ TCG Workspace ต่อ เหมือนที่ TCF Connect ใช้อยู่ | เจ้าของงาน |
| D3 | Office Supplies | ไม่สนใจ สร้าง API คลังใหม่ของเราเอง | เจ้าของงาน |
| D4 | JP Management / Financial Audit / Management | เบิกได้อย่างเดียว ไม่มีคลัง | เจ้าของงาน |
| D5 | ภาษาหน้าจอ | อังกฤษ เหมือนทั้ง TCF Connect | เจ้าของงาน |
| D6 | รอบนับ | เดือนปฏิทิน ตามเวลา Asia/Bangkok | เจ้าของงาน |
| D7 | SYS_ADMIN คนแรก | รหัสพนักงาน `5002` | เจ้าของงาน |
| D8 | Legal / M&A | ถือเป็นฝ่ายธรรมดาที่มีคลัง แม้ในผังองค์กรจะเป็นบริษัทแยก | ค่าตั้งต้น (ยังไม่ได้ตอบ) |
| D9 | วิธีตรวจ token | ส่ง token ไปให้ TCG ตรวจ ไม่แชร์ secret (ดูหัวข้อ 5) | ข้อเสนอ (ยังไม่ได้ตอบ) |

---

## 3. ข้อสมมติในหัวข้อ 22 ของสเปก

| # | เรื่อง | สถานะ | หมายเหตุ |
|---|---|---|---|
| 1 | สแต็ก | ✔ | ฝั่ง client ใช้สแต็กของ TCF Connect (หัวข้อ 7) |
| 2 | ล็อกอินร่วม | ✔ | TCG Workspace (D2, D9) |
| 3 | ฝ่ายงาน | ✔ | 5 ฝ่ายมีคลัง ฝ่ายละ 1 คลัง และอีก 3 กลุ่มขอเบิกอย่างเดียว (D4, D8) |
| 4 | รอบนับ | ✔ | เดือนปฏิทิน (D6) |
| 5 | ราคาทุน | **ค้าง** | ค่าตั้งต้นที่เสนอ: ไม่บังคับกรอก และใช้ต้นทุนเฉลี่ยเคลื่อนที่ ตามสเปก |
| 6 | ของที่ติดตามเป็นชิ้น | **ค้าง** | ค่าตั้งต้นที่เสนอ: เก็บตาราง `asset_units` ไว้ (เช่น โน้ตบุ๊ก จอ ของฝ่าย IT) |
| 7 | ปริมาณผู้ใช้ | ✔ | พนักงาน active 72 คน (ทะเบียนที่ sync ไว้ 2026-09-17) |
| 8 | บาร์โค้ด | **ค้าง** | เครื่องยิงทั่วไปพิมพ์เหมือนคีย์บอร์ด จึงรองรับได้โดยไม่ต้องเชื่อมอุปกรณ์ ทำเป็นฟีเจอร์รอง |
| 9 | ข้อมูลเดิม | **ค้าง** | ไม่ย้ายจาก Office Supplies (D3) ถ้ามีไฟล์ Excel ขอไฟล์ตัวอย่าง ถ้าไม่มี จะเริ่มจากคลังว่างและให้แม่แบบนำเข้า |
| 10 | เซิร์ฟเวอร์ | ✔ (dev) / ค้าง (prod) | dev: PostgreSQL 17.10 ติดตั้งและรันเป็นเซอร์วิสในเครื่องนี้แล้ว ส่วน production รอ D1 |

ตามสเปก ข้อ 5, 6, 8 และ 9 ต้องได้คำตอบก่อนปิด Phase 1 ถ้าเห็นด้วยกับค่าตั้งต้นที่เสนอ ตอบว่า "ตามค่าตั้งต้น" ได้เลย

---

## 4. ภาพรวมสถาปัตยกรรม

```
┌─────────────── TCF Connect (Electron — ติดตั้งแยกทุกเครื่อง) ───────────────┐
│  renderer   AssetApp + หน้าจอ (React)       ไม่มีสิทธิ์เข้าเครือข่ายหรือไฟล์      │
│      │  window.api.asset.*   (preload, contextIsolation, sandbox)             │
│  main       asset client — แนบ JWT ของ TCG, แปลงข้อผิดพลาด, ทำ PDF          │
└──────┼──────────────────────────────────────────────────────────────────────┘
       │  HTTPS /api/v1          (dev: http://127.0.0.1:9060 เท่านั้น)
┌──────▼──────────── TCF ASSET API  (Node.js 24 + Express 5) ──────────────────┐
│  middleware: traceId → ตรวจ token (หัวข้อ 5) → rate limit                     │
│  routes (zod) ──► services (กฎธุรกิจทั้งหมด) ──► repositories (SQL)           │
└──────┼──────────────────────────────────────────┼───────────────────────────┘
       ▼                                          ▼
  PostgreSQL 17  (ฐาน tcf_asset)          TCG Workspace  GET /api/employees
                                          (ตรวจ token + ชื่อ/ฝ่ายของพนักงาน)
```

**กฎที่ยึดตามสเปก 13.2:**
- route ไม่มีกฎธุรกิจ
- service ทดสอบได้โดยไม่ต้องมี HTTP
- เข้าฐานข้อมูลผ่าน repository เท่านั้น
- client ไม่ต่อฐานข้อมูลตรง
- ตรวจสิทธิ์ที่เซิร์ฟเวอร์ทุกครั้ง

**กฎที่รับมาจาก TCF Connect:**
- JWT ไม่ข้ามไปฝั่ง renderer
- renderer เรียกเครือข่ายเองไม่ได้ ต้องผ่าน main process
- สีทุกค่ามาจาก `tokens.css`

---

## 5. ตัวตนและสิทธิ์

### 5.1 ข้อเท็จจริงที่ใช้ออกแบบ

- TCG Workspace เซ็น token ด้วย secret ตัวเดียว (HS256) ข้างในมี `{ id, role, eid }` และอายุ 24 ชั่วโมง (`server/index.js` บน `origin/main` 2026-09-17)
- ไม่มี endpoint แบบ "ฉันคือใคร" และไม่มี public key ให้ระบบอื่นตรวจ
- `GET /api/employees` ผ่าน `authMiddleware` เดียวกับทุก endpoint คืน `id, eid, name, department, role, status` ของพนักงาน active ทุกคน โดยไม่กรองตาม role
- TCF Connect เองไม่ได้ตรวจ token แค่ส่งให้ TCG ตรวจ (`app/src/main/api/tcg-workspace.ts`)

### 5.2 วิธีตรวจ token (D9)

1. client ส่ง `Authorization: Bearer <JWT ของ TCG>` มากับทุก request
2. API หาใน cache ด้วย SHA-256 ของ token ถ้าพบและยังไม่หมดอายุ ใช้ผลนั้นเลย
3. ถ้าไม่พบ API เรียก TCG `GET /api/employees` ด้วย token เดียวกัน
   - `200` แปลว่า TCG ตรวจลายเซ็นแล้วว่าเป็น token จริง API จึงเชื่อ `id` ใน payload ได้
   - `401` → ตอบ `UNAUTHORIZED`
   - TCG ติดต่อไม่ได้ → ตอบ `503` พร้อมข้อความว่าเช็กตัวตนไม่ได้ชั่วคราว
4. หาแถวของผู้ใช้จาก `id` ถ้าไม่พบ (ลาออกหรือถูกระงับ) → `FORBIDDEN`
5. เก็บผลใน cache ไม่เกิน `min(exp ของ token, 10 นาที)` ถ้ามีคนถูกระงับใน TCG จะหมดสิทธิ์ที่นี่ภายใน 10 นาที
6. ใช้รายชื่อทั้งหมดจากคำตอบเดียวกันอัปเดตตาราง `users` (ไม่เกินครั้งละ 10 นาที) เพื่อให้หน้ากำหนดสิทธิ์เลือกพนักงานได้ โดยไม่ต้องมีบัญชีบริการของ TCG

**ทำไมไม่ใช้ secret ร่วมกับ TCG:** ใครถือ secret นั้นออก token ระดับ Super Admin ของ TCG ได้ ถ้าเซิร์ฟเวอร์คลังรั่ว TCG Workspace จะรั่วตามไปด้วย

**ข้อควรระวัง:** `GET /api/employees` ถูกสร้างไว้สำหรับ dropdown ของงานขาย ทีม TCG อาจแก้โดยไม่รู้ว่าเราใช้อยู่ จึงแยกการตรวจไว้ในไฟล์เดียว (`auth/tcg-verifier.ts`) และควรขอให้ Quazi เพิ่ม `GET /api/auth/me` ที่ตั้งใจไว้ให้ระบบอื่นใช้ เมื่อมีแล้วเปลี่ยนแค่ไฟล์นั้นไฟล์เดียว

ใน dev API ในเครื่องจะตรวจกับ `https://tcgworkspace.com` จริง (อ่านอย่างเดียว) และเปลี่ยนเป้าได้ด้วย `TCG_WORKSPACE_API_URL` ชื่อตัวแปรเดียวกับที่ TCF Connect ใช้ ส่วนเทสต์ทั้งหมดใช้ตัวตรวจจำลอง ไม่ออกเครือข่าย

### 5.3 ฝ่ายของผู้ใช้

TCG ส่งชื่อฝ่ายมาเป็นข้อความ ตาราง `department_aliases` แปลงข้อความนั้นเป็นฝ่ายในระบบ:

| ข้อความจาก TCG | ฝ่ายใน TCF ASSET | มีคลัง |
|---|---|---|
| Accounts Department | ACC | ✔ |
| HR Department | HR | ✔ |
| IT Department | IT | ✔ |
| Legal Department | LEGAL | ✔ |
| M&A Department | MA | ✔ |
| JP Management | JPM | ✖ |
| Financial Audit | AUDIT | ✖ |
| Management | MGMT | ✖ |

ผู้ใช้ที่ TCG ไม่ระบุฝ่าย (ตอนนี้ 2 คน) หรือระบุเป็นข้อความที่ไม่รู้จัก จะดูแคตตาล็อกได้ แต่สร้างใบขอเบิกไม่ได้ และหน้าจอจะบอกให้ติดต่อ SYS_ADMIN ระบบไม่เดาฝ่ายจากชื่อตำแหน่ง ซึ่งเป็นกฎเดียวกับ `signedInProfile.ts` ของ TCF Connect

### 5.4 บทบาท

- role ของ TCG (Staff, HR, Management …) **ไม่ถูกใช้** ตัดสินสิทธิ์ในระบบนี้เลย สิทธิ์มาจาก `user_warehouse_roles` ของ TCF ASSET เท่านั้น
- `STAFF` เป็นสิทธิ์โดยปริยายของทุกคนที่มีฝ่าย ไม่ต้องสร้างแถว
- SYS_ADMIN คนแรกมาจากตัวแปร `BOOTSTRAP_ADMIN_EIDS=5002` ตอนเซิร์ฟเวอร์เริ่มทำงาน และมีผลเมื่อคนนั้นล็อกอินครั้งแรก จากนั้น SYS_ADMIN แต่งตั้ง DEPT_HEAD, STOCK_KEEPER และ AUDITOR ผ่านหน้า Settings
- สิทธิ์ทุกช่องในตารางสเปก 5.2 เขียนเป็นข้อมูลในไฟล์เดียว และตรวจผ่านฟังก์ชันเดียว `can(actor, action, warehouse)` ทุกช่องมี unit test

### 5.5 ขั้นอนุมัติของฝ่ายผู้ขอ

สเปก 8.3 บอกว่าเปิด/ปิดได้ ค่าตั้งต้นเสนอเป็น **ปิด** เพราะกลุ่มที่ขอเบิกอย่างเดียวส่วนใหญ่ยังไม่มี DEPT_HEAD ถ้าเปิดแล้วฝ่ายผู้ขอไม่มีหัวหน้า ใบขอเบิกจะส่งไม่ได้และระบบบอกเหตุผลชัดเจน ไม่ข้ามขั้นเงียบ ๆ

---

## 6. ความถูกต้องและการทำงานพร้อมกัน

| กฎ | วิธีบังคับ |
|---|---|
| BR-01 ยอดห้ามติดลบ | service ตรวจก่อน และมี `CHECK (qty >= 0)` ที่ฐานข้อมูลเป็นด่านสุดท้าย |
| BR-02 ledger แก้ไม่ได้ | ผู้ใช้ฐานข้อมูลของแอปไม่มีสิทธิ์ `UPDATE`/`DELETE` บน `stock_ledger` และ `audit_logs` (บังคับด้วย `REVOKE` + trigger) การยกเลิกทำด้วย reversal |
| BR-04 เบิกพร้อมกัน | การยืนยันเอกสารทั้งหมดอยู่ใน transaction เดียว และล็อกแถว `stock_balances` ด้วย `SELECT … FOR UPDATE` เรียงตาม `(item_id, location_id)` เพื่อกัน deadlock |
| BR-09 เลขที่เอกสาร | `INSERT … ON CONFLICT (doc_type, period_key) DO UPDATE SET last_no = last_no + 1 RETURNING last_no` อยู่ใน transaction เดียวกับเอกสาร ถ้า rollback เลขจะไม่ถูกใช้และไม่ข้าม |
| กดยืนยันซ้ำ (11.1) | ตาราง `idempotency_keys` (unique ต่อผู้ใช้+key) ถ้า key ซ้ำตอบผลเดิม ถ้า key ซ้ำแต่เนื้อหาไม่ตรงตอบ `VALIDATION_ERROR` |
| แก้พร้อมกัน (11.1) | `UPDATE … WHERE id = $1 AND row_version = $2` ถ้าไม่มีแถวถูกแก้ ตอบ `409 CONFLICT` |
| FREEZE ระหว่างนับ | การเปิดรอบนับล็อกแถว `warehouses` แบบ `FOR UPDATE` ส่วนการยืนยันเอกสารล็อกแบบ `FOR SHARE` สองงานนี้จึงเกิดซ้อนกันไม่ได้ |
| BR-06 ปิดงวด | งวดคำนวณจากเวลายืนยันตามเวลา Asia/Bangkok ถ้าตรงกับ `period_locks` ตอบ `PERIOD_LOCKED` |
| เวลา | เก็บเป็น `timestamptz` (UTC) แล้วแสดงผลตามเวลาไทย |

---

## 7. สแต็ก

| ชั้น | เลือก | เหตุผล |
|---|---|---|
| Client | **module ใน TCF Connect** — Electron 35, React 19, TypeScript 5.8, zustand, lucide-react | สเปก 13.1 ข้อแรก "ตาม TCF Connect" และ Smart App Control บล็อก exe ที่ electron-builder สร้าง (ทดสอบไว้แล้วใน `make-installer.cjs`) exe แยกจึงใช้ไม่ได้ |
| API | **Node.js 24 LTS + Express 5 + zod** | ภาษาเดียวกับ client, Express คือสิ่งที่ TCG Workspace ใช้และเจ้าของงานทำงานอยู่แล้ว, Node 24 ตรงกับที่ติดตั้งในเครื่อง |
| ฐานข้อมูล | **PostgreSQL 17** | สเปกขอ 16 ขึ้นไป และ 17.10 รันอยู่ในเครื่องนี้แล้ว production ใช้ image `postgres:17` ให้ตรงกัน |
| เข้าถึงฐานข้อมูล | **`pg` + SQL ตรง** และ migration เป็นไฟล์ `.sql` เลขเรียง รันเองตอนสตาร์ทภายใต้ advisory lock | กฎสำคัญเป็น SQL ล้วน (`FOR UPDATE`, partial unique index, `CHECK`) ORM จะเข้ามาขวาง และเป็นแนวเดียวกับ TCG (`server/db.js`) และ `migrations.ts` ของ TCF Connect |
| เทสต์ | **Vitest** | เหมือน TCF Connect ส่วน integration และ concurrency test รันกับฐาน `tcf_asset_test` ใน PostgreSQL จริง |
| Excel / CSV | **ExcelJS** (streaming writer) ที่ API | TCF Connect ใช้อยู่แล้ว |
| PDF | **`printToPDF` ของ Electron ใน main process ของ TCF Connect** | Chromium วางสระและวรรณยุกต์ไทยถูกต้อง ชื่อวัสดุอาจเป็นภาษาไทย (สเปก 17 ข้อ 21) — **ต่างจากสเปก 11.5** ดูหัวข้อ 11 |
| Log | **pino** (JSON) พร้อม `traceId` | เหมาะกับ Express |
| Production | Docker compose (api + postgres) หลัง nginx + Let's Encrypt | แนวเดียวกับ TCG Workspace (Linux VPS + Docker + nginx) รอ D1 |

**ไม่ใช้:**
- NestJS — ใหญ่เกินงานนี้
- Prisma / Drizzle — เหตุผลตามแถว "เข้าถึงฐานข้อมูล"
- ชั้น i18n — TCF Connect มีภาษาเดียว (D5)

---

## 8. โครงสร้างโฟลเดอร์

```
autoEmail/
├─ app/                                   TCF Connect (มีอยู่แล้ว)
│  ├─ electron.vite.config.ts             + alias @asset-contract
│  └─ src/
│     ├─ shared/departments.ts            + module 'tcf-asset' (department: 'it')
│     ├─ main/api/tcf-asset.ts            HTTP client: base URL, แนบ token, แปลงข้อผิดพลาด, เช็กเวอร์ชัน
│     ├─ main/ipc/asset.ts                IPC handlers (บาง ๆ ส่งต่ออย่างเดียว)
│     ├─ main/report/asset-pdf.ts         PDF ผ่าน printToPDF
│     ├─ preload/index.ts                 + window.api.asset.*
│     └─ renderer/src/
│        ├─ AssetApp.tsx                  router ของเครื่องมือนี้ (แบบเดียวกับ AttendanceApp.tsx)
│        ├─ screens/asset/                หน้าละไฟล์ + .css
│        └─ state/asset.ts                zustand store
│
└─ tcf-asset/                             ใหม่
   ├─ contract/                           type, รหัสข้อผิดพลาด, ค่าคงที่ ที่ทั้งสองฝั่งใช้ (ไม่มี runtime dependency)
   ├─ api/
   │  ├─ src/
   │  │  ├─ main.ts  app.ts  config.ts
   │  │  ├─ auth/          tcg-verifier.ts  middleware.ts  permissions.ts
   │  │  ├─ modules/
   │  │  │  ├─ master/     ฝ่าย คลัง ที่จัดเก็บ หมวด หน่วย วัสดุ ผู้ใช้ สิทธิ์
   │  │  │  ├─ stock/      เอกสารสต๊อก การยืนยัน ledger ยอดคงเหลือ โอน reversal
   │  │  │  ├─ requisition/ ใบขอเบิก การอนุมัติ จ่ายของ ยืนยันรับ
   │  │  │  ├─ count/      รอบนับ ใบนับ นับซ้ำ อนุมัติผลต่าง ปิดรอบ ล็อกงวด
   │  │  │  ├─ report/     รายงานและส่งออก
   │  │  │  └─ admin/      audit log, settings, notifications
   │  │  │     (แต่ละโมดูลมี *.routes.ts  *.service.ts  *.repository.ts  *.schema.ts)
   │  │  ├─ common/        errors, trace, audit, pagination, idempotency, sequences, period
   │  │  └─ db/            pool.ts  migrate.ts  migrations/NNN_*.sql  seeds/
   │  ├─ test/             unit/  integration/  concurrency/
   │  ├─ Dockerfile  docker-compose.yml  .env.example
   │  └─ package.json
   ├─ openapi.yaml
   ├─ docs/                ARCHITECTURE.md  DATABASE.md  API.md  UI.md  INSTALL.md  USER_GUIDE_TH.md
   └─ CHANGELOG.md
```

**ทิศทาง dependency ระหว่างโมดูลของ API** (ห้ามย้อนทาง):

```
requisition ──► stock ◄── count
     └──────► master ◄────┘      report ──► (อ่านอย่างเดียว ทุกโมดูล)
```

`requisition` จ่ายของโดยสร้างเอกสาร `ISSUE` ผ่าน service ของ `stock` ส่วน `count` สร้างเอกสาร `ADJUST` ผ่านทางเดียวกัน ตรรกะตัดสต๊อกจึงมีที่เดียว ใช้หลักเดียวกับ send loop ของ TCF Connect ที่มีที่เดียว

---

## 9. ความปลอดภัย (ตามสเปกหัวข้อ 14)

| # | เรื่อง | วิธี |
|---|---|---|
| 1 | Authentication | TCG Workspace (หัวข้อ 5) ระบบนี้ไม่เก็บรหัสผ่านใด ๆ |
| 2 | Authorization / IDOR | ทุก service รับ `actor` และตรวจ `can()` กับคลังของเอกสารที่อ่านจากฐานข้อมูล ไม่ใช่ `warehouseId` ที่ client ส่งมา |
| 3 | Validation | zod ที่ขอบ route ทุก field |
| 4 | SQL injection | `pg` แบบ `$1` เท่านั้น ส่วน sort/filter ใช้ whitelist ชื่อคอลัมน์ |
| 5 | XSS | React escape ให้อัตโนมัติ และห้ามใช้ `dangerouslySetInnerHTML` |
| 6 | CSRF | ไม่ใช้ cookie token มาใน header ที่ main process แนบให้ และ API ไม่เปิด CORS ให้ browser origin ใด ๆ |
| 7 | Rate limit | `express-rate-limit` ต่อผู้ใช้ และจำกัดจำนวน token ที่ตรวจไม่ผ่านต่อ IP |
| 8 | ไฟล์แนบ | whitelist ชนิด + ตรวจ magic bytes + จำกัดขนาด + ตั้งชื่อสุ่ม + เก็บนอก web root |
| 9 | ความลับ | ใช้ตัวแปรสภาพแวดล้อมเท่านั้น รหัสฐานข้อมูล dev เจ้าของงานพิมพ์ใส่ `.env.local` เอง (อยู่ใน `.gitignore`) ห้ามอยู่ในแชต เอกสาร หรือเทสต์ |
| 10 | Transport | dev: `http://127.0.0.1` เท่านั้น (client ยอม HTTP เฉพาะ localhost ตามกฎเดิมใน `tcg-workspace.ts`) ส่วน production: HTTPS ใบรับรอง Let's Encrypt ซึ่ง Node เชื่อได้โดยไม่ต้องติดตั้ง CA เพิ่ม |
| 11 | Audit log | insert-only ที่ระดับสิทธิ์ฐานข้อมูล และไม่มี endpoint ลบ |
| 12 | ข้อผิดพลาด | client เห็นแค่ `code` + ข้อความ + `traceId` รายละเอียดอยู่ใน log ฝั่งเซิร์ฟเวอร์ |
| 13 | Dependency | `npm audit` ในขั้น build |

---

## 10. ความเสี่ยงและวิธีรับมือ

| # | ความเสี่ยง | วิธีรับมือ |
|---|---|---|
| R1 | `GET /api/employees` ของ TCG ถูกแก้หรือลบ | แยกไว้ใน `tcg-verifier.ts` ไฟล์เดียว, ขอ `/api/auth/me` จาก Quazi และมี smoke test ที่ล็อกอินจริงใน Phase 5 |
| R2 | TCG ล่ม | ผู้ที่ตรวจแล้วใช้ต่อได้ถึง 10 นาที คนใหม่ได้ข้อความชัดเจนพร้อม `traceId` และเครื่องมืออื่นใน TCF Connect ไม่ได้รับผลกระทบ |
| R3 | ยังไม่มี production (host, DNS, backup) | ออกแบบให้ย้ายได้ด้วย Docker ตั้งแต่ต้น Phase 13 จะรอจนได้ D1 |
| R4 | รหัส superuser ของ PostgreSQL ในเครื่อง | ไม่แตะเซอร์วิสเดิมเลย ใน Phase 2 เปลี่ยนมาใช้คลัสเตอร์แยกของโปรเจกต์ (`npm run db:init`, 127.0.0.1:5440) ที่สุ่มรหัสผ่านเองทั้งหมด ไม่ต้องใช้รหัสของใคร (DATABASE.md หัวข้อ 1) |
| R5 | PDF ภาษาไทยเพี้ยน | ใช้ Chromium (`printToPDF`) และตรวจจากภาพหน้าจอจริงใน Phase 10 |
| R6 | ฝ่ายคนน้อย (IT 2 คน, HR 2 คน) ทำให้กฎผู้ตั้งเรื่อง ≠ ผู้อนุมัติ ติด | ส่งต่อให้ SYS_ADMIN อนุมัติแทนตามสเปก 5.2 และแจ้งเตือน SYS_ADMIN |
| R7 | client เวอร์ชันเก่ากว่าที่ API รองรับ | `GET /api/v1/version` คืน `minClientVersion` ถ้า TCF Connect เก่ากว่า หน้าจอจะบอกให้อัปเดตแทนการพังเงียบ |
| R8 | ขนาดงาน (13 เฟส) | ทำทีละเฟสและ STOP ตามสเปก เฟสไหนใหญ่เกินไปจะแบ่งส่งย่อย |

---

## 11. จุดที่ต่างจากสเปก — ต้องอนุมัติ

| # | สเปกเดิม | เสนอ | เหตุผล |
|---|---|---|---|
| S1 | client เป็น `.exe` ไฟล์เดียว (7.1) และมีโฟลเดอร์ `apps/desktop` (13.3) | เป็น module ใน TCF Connect ติดตั้งและอัปเดตไปกับโปรแกรมเดิม | Smart App Control และ "ต้องรู้สึกเป็นโปรแกรมเดียวกัน" (สเปกหัวข้อ 1) |
| S2 | `/auth/login`, `/auth/refresh`, `/auth/logout`, `users.password_hash`, ผู้ดูแลเริ่มต้นที่บังคับเปลี่ยนรหัสผ่าน (7.3) | ตัดทั้งหมด เหลือ `/auth/me` | ใช้ล็อกอินของ TCG (สเปก 13.1 และ 14.1 เอง) |
| S3 | หน้าจอภาษาไทย วันที่ พ.ศ. และชั้น i18n (12.3) | ภาษาอังกฤษ วันที่แบบ `19 Sep 2026` ไม่มีชั้น i18n (ข้อมูลวัสดุยังเป็นภาษาไทยได้) | D5 |
| S4 | design tokens `--tcf-*` (12.2) | ใช้ `app/src/renderer/src/theme/tokens.css` เดิม เพิ่มเฉพาะที่ยังไม่มี | ค่าจริงต่างจากสเปก (รายงาน Phase 0) |
| S5 | `stock_documents.status` ไม่มีสถานะระหว่างโอน | เพิ่ม `IN_TRANSIT` | สเปก 8.4 ต้องใช้ |
| S6 | เทสต์ข้อ 14 ใช้ `COMPLETED` | ใช้ `RECEIVED` | ให้ตรงกับสถานะในสเปก 10.2 |
| S7 | PDF ออกจาก API (11.5) | xlsx/csv ออกจาก API ส่วน PDF ทำใน TCF Connect | R5 |
| S8 | ไม่มีที่เก็บ Idempotency-Key | เพิ่มตาราง `idempotency_keys` | สเปก 11.1 ต้องใช้ |
| S9 | `departments` มี 5 ฝ่าย | 8 แถว (5 มีคลัง, 3 ขอเบิกอย่างเดียว) + `department_aliases` | D4 และหัวข้อ 5.3 |
| S10 | NestJS / Prisma / Drizzle เป็นตัวเลือก | Express 5 + `pg` | หัวข้อ 7 |
| S11 | config อ่านจาก `%PROGRAMDATA%\TCF\asset\config.json` | เก็บไว้ แต่ใช้ตั้ง URL ของ API ฝั่ง client เท่านั้น ลำดับ: ค่าฝังในโปรแกรม → ไฟล์นั้น → `TCF_ASSET_API_URL` | ตามสเปก 7.2 URL จริงรอ DNS |
| S12 | แจ้งเตือน | ในแอปเท่านั้น (กระดิ่ง) ไม่ส่งอีเมล | อีเมลไม่อยู่ในสเปก จะทำต้องถามก่อน |

---

## 12. แผนเฟสถัดไป

**Phase 2 — ฐานข้อมูล**
1. สคริปต์ SQL ให้เจ้าของงานรันเองเพื่อสร้าง role `tcf_asset_app` และฐาน `tcf_asset` / `tcf_asset_test`
2. migration ชุดแรก:
   - `001_organization.sql` — departments, aliases, users, roles
   - `002_master.sql` — warehouses, locations, categories, units, items
   - `003_stock.sql` — balances, documents, ledger, asset_units
   - `004_requisition.sql`
   - `005_count.sql` — sessions, lines, period locks
   - `006_system.sql` — sequences, audit, notifications, settings, attachments, idempotency
3. seed:
   - ฝ่าย 8 แถวพร้อม aliases
   - คลังฝ่ายละ 1 คลังให้ 5 ฝ่าย พร้อม location `MAIN`
   - หน่วยนับพื้นฐาน
   - บทบาททั้ง 5
   - ค่าตั้งต้นของระบบ
4. ข้อบังคับที่ระดับฐานข้อมูล: `CHECK`, partial unique index, FK `ON DELETE RESTRICT`, `REVOKE` บน ledger และ audit
5. `DATABASE.md`: ERD และพจนานุกรมข้อมูล
6. สคริปต์รัน migration บนฐานเปล่า แล้วตรวจว่าได้ระบบที่ใช้งานได้

**STOP**

**Phase 3 — สัญญา API**
- `openapi.yaml` (3.1) ครบทุก endpoint ในสเปก 11.4 หักส่วนที่ตัดตาม S2
- ตัวอย่าง request/response และตารางรหัสข้อผิดพลาด
- `API.md`

**STOP**

**Phase 4 — ออกแบบหน้าจอ** ตามสเปก **STOP**

**Phase 5 — วางรากฐาน**
- API รันในเครื่องที่ `127.0.0.1:9060` (TCG ในเครื่องใช้ 9050/9051 จึงเลี่ยงไว้)
- TCF Connect เปิดเครื่องมือ TCF ASSET ได้ และล็อกอินผ่าน TCG ได้จริงตั้งแต่ต้นจนจบ
- **"API ในเครื่องสำหรับ dev" ตาม D1 จะเริ่มใช้งานได้ที่เฟสนี้**

**Phase 6–13** ตามสเปก
