# TCF ASSET — รากฐาน (Phase 5)

| | |
|---|---|
| สถานะ | **เสร็จ 2026-09-20 — เปิดโปรแกรมได้ ต่อเซิร์ฟเวอร์ได้ ยังไม่มีฟีเจอร์สต๊อก** |
| ขอบเขตตามสเปก | โครงโปรเจกต์ ธีม คอมโพเนนต์พื้นฐาน การนำทาง config การจัดการข้อผิดพลาด log และการต่อฐานข้อมูล |
| เทสต์ | API 634 ข้อ (`tcf-asset/api`) · TCF Connect 343 ข้อ (`app`) ผ่านทั้งหมด |
| เวอร์ชัน | TCF Connect **0.5.0** (ติดตั้งแล้ว) · API **0.1.0** · schema 10 |

---

## 1. เปิดใช้งานอย่างไร

1. **ดับเบิลคลิก "TCF ASSET server" บนเดสก์ท็อป** — เปิดฐานข้อมูลในเครื่องแล้วรันเซิร์ฟเวอร์ที่ `http://127.0.0.1:9060` เปิดหน้าต่างนี้ค้างไว้ระหว่างใช้งาน
2. **เปิด TCF Connect แล้วล็อกอินด้วยบัญชี TCF Workspace ตามปกติ**
3. เข้าฝ่ายใดก็ได้ → การ์ด **"<ฝ่าย> ASSET"** อยู่บนสุดของหน้าฝ่าย → กด **Open**

ถ้าไม่ได้เปิดเซิร์ฟเวอร์ โปรแกรมจะขึ้นหน้าจอ "The stores server cannot be reached" พร้อมปุ่ม **Try again** และ **Copy details for IT** ซึ่งเป็นพฤติกรรมที่ออกแบบไว้ในสเปกข้อ 7.4 ไม่ใช่ความผิดพลาด

---

## 2. ฝั่งเซิร์ฟเวอร์ (`tcf-asset/api`)

```
src/
  config.ts              อ่าน environment ครั้งเดียว ตรวจครั้งเดียว ไม่มีที่อื่นแตะ process.env
  app.ts  main.ts        ประกอบ Express 5 / เปิดพอร์ตและปิดอย่างเรียบร้อย
  common/
    errors.ts            ApiError + ตาราง SQLSTATE (TA001–TA020) → รหัสข้อผิดพลาดในสัญญา
    http.ts              ซองคำตอบ traceId บันทึก log ของทุก request ตัวจัดการ 404 และ error
    log.ts               JSON บรรทัดละคำตอบ พร้อมการลบ token และรหัสผ่านทิ้งทุกครั้ง
    rate-limit.ts        กันหน้าจอที่ค้างวนซ้ำ ไม่ใช่กันผู้บุกรุก
    pagination.ts        page / pageSize / meta สำหรับ Phase 6
  db/pool.ts             pool + transaction ที่ตั้ง tcf.user_id, trace_id, ip, client_version ให้ trigger audit
  auth/
    tcg-directory.ts     ไฟล์เดียวที่รู้หน้าตา API ของ TCG (ความเสี่ยง R1)
    identity.repository.ts / identity.service.ts   เขียน users, แปลงชื่อฝ่าย, ให้สิทธิ์ผู้ดูแลคนแรก
    permissions.ts       บทบาท → `can` ที่ส่งให้ client
    middleware.ts        ตรวจเวอร์ชัน client → ตรวจ token → แนบตัวตนไว้กับ request
  modules/system/        /health /version /auth/me
```

**สิ่งที่ทำงานจริงแล้ว**

| สิ่งที่ตรวจ | ผล |
|---|---|
| `GET /health` | `{ status: ok, database: up }` — ไม่ต้องล็อกอิน |
| `GET /version` | API 0.1.0, ต้องใช้ TCF Connect ≥ 0.5.0, schema 10 |
| `GET /auth/me` | บันทึกผู้ใช้ แปลงฝ่ายจาก `department_aliases` และให้ **TH5002 เป็น SYS_ADMIN ครั้งแรกที่ล็อกอิน** |
| ไม่มี token | 401 `UNAUTHORIZED` พร้อม traceId |
| client เก่ากว่า 0.5.0 | 426 `CLIENT_OUTDATED` |
| TCG ติดต่อไม่ได้ | 503 `DIRECTORY_UNAVAILABLE` ไม่ใช่ปฏิเสธตัวบุคคล |
| พนักงานที่ TCG ปิดใช้งาน | 403 `FORBIDDEN` พร้อมบอกเหตุผล ไม่วนให้ล็อกอินซ้ำ |
| ฝ่ายที่ระบบไม่รู้จัก | ฝ่าย = null ขอเบิกไม่ได้ และ**ไม่เดา** |
| audit | การให้สิทธิ์ผู้ดูแลคนแรกถูกบันทึกพร้อม traceId ของ request นั้น |

**การตรวจ token (ตาม ARCHITECTURE §5.2)** — เรียก TCG `GET /api/employees` ด้วย token ของผู้ใช้เอง แคช SHA-256 ของ token ไม่เกิน 10 นาที และไม่เกินอายุของ token เอง รายชื่อที่ได้จากคำตอบเดียวกันถูกใช้รีเฟรชตาราง `users` เฉพาะตอนที่ถาม TCG จริง ๆ เท่านั้น

**ความลับ** — ไม่มีรหัสผ่านใดถูกบันทึกหรือ log token ไม่เคยออกจากไฟล์ `tcg-directory.ts` และ log ลบทั้ง token และรหัสผ่านใน connection string ทิ้งก่อนเขียนเสมอ (มีเทสต์)

---

## 3. ฝั่ง TCF Connect (`app`)

| ไฟล์ | หน้าที่ |
|---|---|
| `src/shared/departments.ts` | สร้างโปรแกรม `asset-<ฝ่าย>` หนึ่งรายการต่อฝ่ายจาก `DEPARTMENTS` เอง และทำเครื่องหมาย `pinned` |
| `src/shared/asset.ts` | สำเนาสัญญา API ที่สองโปรเซสใช้ร่วมกัน (`tests/asset-contract.test.ts` ตรวจว่ายังตรงกับ `openapi.yaml`) |
| `src/main/api/tcf-asset.ts` | client เดียวที่คุยกับ API แนบ token และ `X-Client-Version` |
| `src/main/ipc/asset.ts` | สะพาน IPC บาง ๆ เก็บรหัสข้อผิดพลาดกับ traceId ไว้ใน detail |
| `src/preload/index.ts` | `window.api.asset.{health, connect, address}` |
| `src/renderer/src/state/asset.ts` | สถานะการเชื่อมต่อของโปรแกรม |
| `src/renderer/src/screens/asset/AssetApp.tsx` | ตัวโปรแกรม: แท็บตามบทบาท หน้าจอ error และ "คุณคือใครในระบบคลัง" |
| `src/renderer/src/screens/DepartmentScreen.tsx` | การ์ดที่ปักบนสุดของทุกหน้าฝ่าย |
| `scripts/make-portal-art.py` | เข้ารหัสภาพ `asset-<ฝ่าย>.webp` จาก PNG 4K |

**สิ่งที่เห็นบนหน้าจอตอนนี้** — กรอบโปรแกรม ภาพประจำฝ่าย แท็บตามบทบาท (เช่น ผู้ดูแลคลังไม่เห็นแท็บ Approvals) การ์ดบอกว่าแต่ละหน้าจะมาในเฟสไหน และกล่อง "Signed in to the stores" ที่บอกชื่อ ฝ่าย บทบาท และเซิร์ฟเวอร์ที่ต่ออยู่

**สิ่งที่ยังไม่มี** — ทุกอย่างที่ขยับสต๊อก ตามแผน Phase 6–10

---

## 4. ตรวจกับของจริงแล้วอย่างไร

- **แอปที่ติดตั้งจริง** (`%LOCALAPPDATA%\Programs\TCF Connect`) เปิดด้วย `--remote-debugging-port=9222` แล้วเรียกผ่าน CDP:
  - `window.api.asset.address()` → `http://127.0.0.1:9060/api/v1`
  - `window.api.asset.health()` → `{ ok: true, status: ok, database: up }` — ผ่าน preload → main → เซิร์ฟเวอร์จริง
  - `window.api.asset.connect()` → ปฏิเสธด้วย "Please sign in to TCF Connect first." ซึ่งเป็นด่านที่ตั้งใจไว้
- **หน้าจอ** ถ่ายจาก browser preview ด้วย Chromium ตัวเดียวกับที่โปรแกรมใช้ — [หน้าฝ่าย IT](ui/40-department-page-real.png), [IT ASSET](ui/41-it-asset-real.png), [แท็บ Request](ui/42-it-asset-request-real.png) (แถบสีทองด้านล่างคือป้ายบอกว่าเป็น preview ไม่ใช่ข้อมูลจริง)
- **เซิร์ฟเวอร์** รันจากไฟล์ `Start TCF ASSET server.bat` จริง แล้วเรียก `/api/v1/health` ได้คำตอบ

**สิ่งเดียวที่ยังไม่ได้ตรวจด้วยตัวเอง:** การล็อกอินจริงจนถึง `/auth/me` เพราะต้องใช้รหัสผ่าน TCF Workspace ของเจ้าของงาน ซึ่งเป็นกฎว่าห้ามแตะ — เป็นขั้นตอนเดียวที่ขอให้ทดลองเอง และเป็น smoke test ที่ ARCHITECTURE §10 (R1) ระบุไว้สำหรับเฟสนี้

---

## 5. สิ่งที่เปลี่ยนจากแผนเดิม

| เรื่อง | แผนเดิม | ที่ทำจริง | เหตุผล |
|---|---|---|---|
| โมดูลใน TCF Connect | `tcf-asset` หนึ่งรายการในฝ่าย IT | `asset-<ฝ่าย>` หนึ่งรายการต่อฝ่าย | ข้อ 1 ที่อนุมัติ 2026-09-19 |
| สัญญา API ที่ client ใช้ | โฟลเดอร์ `contract/` ใช้ร่วมกันด้วย alias | สำเนาใน `app/src/shared/asset.ts` + เทสต์กันเพี้ยน | `app/` ต้อง build และ package ได้โดยไม่มีโฟลเดอร์ข้างเคียง |
| เวอร์ชัน TCF Connect | 0.4.2 | **0.5.0** | `minClientVersion` ในสัญญาคือ 0.5.0 และเฟสนี้เพิ่มโปรแกรมใหม่ทั้งตัว |

---

## 6. ถัดไป — Phase 6 (ข้อมูลหลัก)

ฝ่าย คลัง ที่จัดเก็บ หมวดหมู่ หน่วยนับ วัสดุ ผู้ใช้และสิทธิ์ พร้อมหน้าจอจัดการและ validation ครบ — ต่อจากนี้หน้า Settings กับ Dashboard จะเริ่มมีของจริง
