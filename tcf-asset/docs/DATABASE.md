# TCF ASSET — ฐานข้อมูล (Phase 2)

| | |
|---|---|
| สถานะ | **อนุมัติแล้ว** 2026-09-19 (รวม 6 ข้อตัดสินในหัวข้อ 9) — migration 010 เพิ่มใน Phase 3 |
| วันที่ | 2026-09-19 |
| ฐานข้อมูล | PostgreSQL 17 |
| โค้ด | `api/src/db/migrations/001–010` |
| พจนานุกรมข้อมูล | [`DATABASE-dictionary.md`](DATABASE-dictionary.md) สร้างจาก schema จริงด้วย `npm run db:dictionary` ห้ามแก้เอง |
| เทสต์ | `api/test/integration/` — 70 เทสต์ รันกับ PostgreSQL จริง |

เอกสารนี้อธิบาย **ทำไม** ส่วน **อะไร** (ทุกคอลัมน์ ทุก constraint) อยู่ในพจนานุกรม

---

## 1. เริ่มใช้ในเครื่อง

ทุกคำสั่งรันจาก `tcf-asset/api/`

| คำสั่ง | ทำอะไร |
|---|---|
| `npm run db:init` | สร้างคลัสเตอร์ PostgreSQL ของโปรเจกต์ที่ `.local/` (127.0.0.1:5440), role `tcf_asset_owner` + `tcf_asset_app` และฐาน `tcf_asset` + `tcf_asset_test` สุ่มรหัสผ่านทั้งหมดเก็บใน `.env.local` |
| `npm run db:start` / `db:stop` / `db:status` | เปิด / ปิด / ดูสถานะ (หลังรีบูตเครื่องต้อง `db:start` ใหม่) |
| `npm run db:migrate` | รัน migration กับฐาน dev |
| `npm test` | ล้างฐาน test แล้วสร้างใหม่จากศูนย์ แล้วรันเทสต์ทั้งหมด |
| `npm run db:dictionary` | เขียน `docs/DATABASE-dictionary.md` ใหม่จาก schema |
| `npm run db:reset` | ลบทุกอย่างแล้ว init ใหม่ |

**ทำไมไม่ใช้ PostgreSQL ที่ติดตั้งเป็นเซอร์วิสในเครื่องอยู่แล้ว:** รหัส superuser ของเซอร์วิสนั้นเป็นของคุณ ถ้าจะสร้าง role ในนั้น รหัสต้องผ่านสคริปต์หรือแชต คลัสเตอร์แยกไม่ต้องใช้รหัสของใคร ใช้โปรแกรม PostgreSQL 17 ตัวเดิม (Smart App Control ยอมให้รัน ทดสอบแล้ว) ไม่ต้องใช้สิทธิ์ admin และไม่แตะเซอร์วิสเดิมเลย แผนใน ARCHITECTURE.md R4 เปลี่ยนเป็นแบบนี้

---

## 2. ERD

```mermaid
erDiagram
  departments ||--o{ department_aliases : "known as"
  departments ||--o{ warehouses : owns
  departments ||--o{ users : "member of"
  users ||--o{ role_assignments : holds
  warehouses ||--o{ locations : contains
  item_categories ||--o{ items : groups
  items ||--|{ item_units : "counted in"
  units ||--o{ item_units : is
  item_units ||--o{ item_barcodes : labelled
  items ||--o{ item_warehouse_settings : "set per store"
  items ||--o{ asset_units : "tracked as"
  locations ||--o{ stock_balances : holds
  warehouses ||--o{ stock_documents : "moves stock of"
  stock_documents ||--|{ stock_document_lines : has
  stock_document_lines ||--o{ stock_document_line_serials : "names pieces"
  asset_units ||--o{ stock_document_line_serials : "moved by"
  stock_document_lines ||--o{ stock_ledger : "posts as"
  stock_ledger |o--o| stock_ledger : "reversed by"
  warehouses ||--o{ requisitions : "asked of"
  users ||--o{ requisitions : raises
  requisitions ||--|{ requisition_lines : has
  requisitions ||--o{ requisition_approvals : "decided by"
  requisition_lines ||--o{ stock_document_lines : "filled by"
  warehouses ||--o{ count_sessions : "counted in"
  count_sessions ||--|{ count_lines : lists
  count_lines ||--o{ count_line_entries : "counted as"
  count_sessions |o--o| stock_documents : "adjusted by"
  count_sessions ||--o| period_locks : closes
```

ตารางระบบที่ไม่อยู่ในแผนภาพ: `document_sequences`, `audit_logs`, `notifications`, `app_settings`, `attachments`, `idempotency_keys`, `roles`

---

## 3. หลักการออกแบบ

### 3.1 ledger เป็นตัวขับยอด ไม่ใช่ตัวบันทึกตาม

การ insert แถวใน `stock_ledger` เป็น**ทางเดียว**ที่ยอดเปลี่ยนได้ trigger `stock_ledger_before_insert` (migration 006) ทำงานใน statement เดียวกัน:

1. ดึงทิศทาง คลัง ที่จัดเก็บ และจำนวนจากเอกสาร **ไม่เชื่อค่าที่ผู้เรียกส่งมา** ถ้าไม่ตรงก็ปฏิเสธ
2. ตรวจว่าเอกสารยืนยันแล้ว, ตรวจ reversal, ครุภัณฑ์ต้องระบุครบทุกชิ้น, คืนของต้องไม่เกินที่เบิกไป, คลังต้องไม่ FREEZE, งวดต้องไม่ปิด
3. ล็อกแถวยอดคงเหลือ แล้วเปลี่ยนยอด ถ้าจะติดลบก็ปฏิเสธ
4. ใส่ `balance_after` ให้

role ของ API **อ่าน** `stock_balances` ได้อย่างเดียว ยอดจึงเท่ากับผลรวมของ ledger เสมอ ต่อให้โค้ด API มีบั๊กก็ตาม

### 3.2 วันที่สองแบบ

| คอลัมน์ | ความหมาย | ใครกำหนด |
|---|---|---|
| `entry_at` | เวลาที่บันทึกจริง | ฐานข้อมูล (`now()`) |
| `posting_date` | วันที่ทางธุรกิจตามเวลากรุงเทพฯ ใช้ตัดสินงวด | ผู้ยืนยัน ย้อนหลังได้ภายในงวดที่ยังไม่ปิด ห้ามเป็นวันในอนาคต |

`balance_after` เรียงตามลำดับที่บันทึก ส่วนรายงาน "ยอด ณ วันที่" ต้องรวมตาม `posting_date`

### 3.3 ไม่มีอะไรถูกลบ และประวัติแก้ไม่ได้

- **เพิ่มได้อย่างเดียว (append-only):** `stock_ledger`, `requisition_approvals`, `count_line_entries`, `period_locks`, `audit_logs` — trigger ปฏิเสธ UPDATE/DELETE แม้แต่จาก owner
- **ยกเลิกได้ ลบไม่ได้:** `stock_documents`, `requisitions`, `count_sessions`
- **ลบไม่ได้:** `departments`, `warehouses`, `users`
- **ข้อมูลหลักอื่น:** ลบได้ถ้าไม่มีอะไรอ้างถึง ถ้ามีประวัติแล้ว foreign key จะปฏิเสธ ให้ใช้ `is_active = false` แทน (BR-11)
- **ข้อมูลที่ประวัติพึ่งพา:** หน่วยฐานกับประเภทของวัสดุที่เคยเคลื่อนไหวแล้ว และตัวคูณหน่วยที่เคยถูกใช้แล้ว เปลี่ยนไม่ได้
- **จำนวนในบรรทัดล็อกตั้งแต่ออกจากร่าง แต่ครุภัณฑ์ชิ้นไหนบ้างยังระบุได้จนกว่าจะย้ายสต๊อก** (migration 010, เพิ่มใน Phase 3) — ใบปรับยอดที่เจอโน้ตบุ๊กเพิ่มจะได้รหัสครุภัณฑ์ตอนยืนยัน ซึ่งเกิดหลังหัวหน้าอนุมัติแล้ว

### 3.4 เลขที่เอกสาร

- รูปแบบ `REQ-202609-0001` นับแยกตามประเภทและเดือน (เวลากรุงเทพฯ) นับรวมทุกคลัง
- ฐานข้อมูลออกเลขตอน insert ค่าที่ผู้เรียกส่งมาจะถูกแทนที่
- ไม่มีเลขข้าม ถ้า transaction ถูก rollback เลขจะถูกคืน

**ข้อควรระวังของการไม่ข้ามเลข:** แถวตัวนับถูกล็อกจนกว่า transaction ที่ขอเลขจะ commit ดังนั้น service ต้อง**สร้างเอกสารร่างใน transaction สั้น ๆ ของมันเอง** แยกจาก transaction ที่ยืนยัน (เทสต์ spec 16 เจอเรื่องนี้จริงและแก้ตามนี้แล้ว)

### 3.5 รอบนับไม่มีการพิมพ์ทับ

- ตัวเลขที่นับได้ทุกครั้งเป็นแถวใหม่ใน `count_line_entries` ส่วน `count_lines.counted_qty` แสดงแค่แถวล่าสุด และฐานข้อมูลไม่ยอมให้เป็นค่าอื่น
- `system_qty` มาจากยอดคงเหลือจริงตอน insert เสมอ ค่าที่ผู้เรียกส่งมาจะถูกแทนที่ และเปลี่ยนไม่ได้อีก
- ความแม่นยำ (`accuracy_rate`) ฐานข้อมูลคำนวณเองตอนปิดรอบ
- การปิดรอบเขียน `period_locks` ให้อัตโนมัติ

### 3.6 audit log เขียนโดยฐานข้อมูล

- trigger บนทุกตารางข้อมูลหลักและเอกสาร เขียน before/after ลง `audit_logs`
- API แค่บอกว่าใครทำ ครั้งเดียวต่อ transaction ด้วย `set_config('tcf.user_id', …, true)` พร้อม `tcf.ip`, `tcf.client_version`, `tcf.trace_id`
- role ของ API เขียน `audit_logs` ตรง ๆ ไม่ได้ จึงปลอมรายการไม่ได้
- เหตุการณ์ที่ไม่ใช่การเปลี่ยนแถว (เช่น ส่งออกรายงาน) ให้ใช้ `record_audit()`

---

## 4. กฎธุรกิจ → ที่บังคับ → เทสต์ที่พิสูจน์

| กฎ | ฐานข้อมูลบังคับด้วย | เทสต์ |
|---|---|---|
| BR-01 ห้ามติดลบ | ledger trigger (TA010) + `CHECK (qty >= 0)` | stock: never negative; concurrency: spec 16 |
| BR-02 ledger แก้ไม่ได้ / reversal | append-only trigger + ไม่มีสิทธิ์ UPDATE/DELETE + `UNIQUE (reversal_of_id)` | stock: the ledger is history |
| BR-03 ร่างไม่กระทบยอด | ledger trigger ต้องให้เอกสาร `POSTED` (TA003) | stock: posting |
| BR-04 เบิกพร้อมกัน | `SELECT … FOR UPDATE` บนแถวยอดใน trigger | concurrency: spec 16 |
| BR-05 รอบนับเดียวต่อเดือน | partial unique index 2 ตัว | count: is the only one |
| BR-06 ปิดงวด | ledger trigger (TA011) ล็อกเดือนไหนก็ปิดทุกเดือนก่อนหน้าด้วย | stock: dates and periods; count: leaves the month shut |
| BR-07 เบิกข้ามฝ่ายต้องได้อนุมัติ | สถานะ `APPROVED` ต้องมีแถวอนุมัติขั้น 2 (TA003) | requisition: BR-07 |
| BR-08 ผู้ตั้งเรื่อง ≠ ผู้อนุมัติ | `CHECK` บนเอกสารปรับยอด/ตัดจำหน่าย และบนรอบนับ | stock: adjustments; count: whoever opened it |
| BR-09 เลขที่เอกสาร | `next_doc_no()` + trigger ตอน insert | concurrency: spec 18; stock: documents |
| BR-10 หน่วยฐาน | FK `(item_id, unit_id)` → `item_units` + `CHECK qty_base = qty × factor` | stock: units |
| BR-11 ห้ามลบวัสดุที่มีประวัติ | foreign key RESTRICT | (โครงสร้าง) |
| BR-12 ครุภัณฑ์เป็นจำนวนเต็มและระบุชิ้น | trigger ของบรรทัดเอกสารและ ledger | stock: tracked assets |
| BR-13 audit log | trigger `audit_row_change()` | audit |
| BR-14 แจ้งเตือนใกล้หมด | `item_warehouse_settings.reorder_point` (การแจ้งเตือนทำใน service, Phase 8) | — |
| 8.3 จ่ายบางส่วน / ปิดยอดค้าง | `ISSUED` ต้องจ่ายครบ หรือมี `short_close_reason` | requisition: freezes its lines |
| 8.4 โอนสองขั้น | สถานะ `IN_TRANSIT` + ledger `TRANSFER_OUT`/`TRANSFER_IN` | stock: transfers |
| 8.5 คืนไม่เกินที่เบิก | ledger trigger | stock: returns |
| 8.7 ห้ามแก้ snapshot / ห้ามปิดทั้งที่มีผลต่างไม่มีเหตุผล / ห้ามลบรอบที่ปิด | trigger ของรอบนับ (TA002, TA013, TA001) | count |
| 17.16–18 concurrency | ข้างบน | concurrency (5 เทสต์ รันสอง connection แข่งกันจริง) |

---

## 5. รหัสข้อผิดพลาดจากฐานข้อมูล → รหัสของ API (สเปก 11.3)

| SQLSTATE | ความหมาย | API code | HTTP |
|---|---|---|---|
| `TA010` | ของไม่พอ (`DETAIL: available=… requested=…`) | `INSUFFICIENT_STOCK` | 422 |
| `TA011` | งวดปิดแล้ว | `PERIOD_LOCKED` | 422 |
| `TA012` | คลังกำลังนับแบบ FREEZE | `WAREHOUSE_FROZEN` | 422 |
| `TA013` | ผลต่างยังไม่มีเหตุผล | `COUNT_VARIANCE_UNRESOLVED` | 422 |
| `TA002`, `TA003` | ข้อมูลที่ล็อกแล้ว / เปลี่ยนสถานะไม่ได้ (มักเพราะมีคนทำไปก่อน) | `CONFLICT` | 409 |
| `23505` | ซ้ำ (รหัสซ้ำ, ยืนยันบรรทัดเดิมซ้ำ) | `CONFLICT` | 409 |
| `TA020`, `23503`, `23514` | ข้อมูลไม่ถูกต้อง | `VALIDATION_ERROR` | 400 |
| `40P01` | deadlock | `CONFLICT` (ให้ผู้ใช้ลองใหม่เอง ไม่ retry อัตโนมัติ) | 409 |
| `TA001`, `42501` | API พยายามแก้ประวัติหรือเกินสิทธิ์ — เป็นบั๊กเสมอ | `INTERNAL_ERROR` + log | 500 |

---

## 6. role และสิทธิ์

| role | ใช้ตอน | สิทธิ์ |
|---|---|---|
| `tcf_asset_owner` | รัน migration ตอนสตาร์ท | เป็นเจ้าของทุกตาราง และทุก trigger แบบ `SECURITY DEFINER` |
| `tcf_asset_app` | ทุก request | ตาม migration 009: เขียน `stock_balances`, `document_sequences`, `period_locks`, `audit_logs` ไม่ได้, ประวัติ insert ได้อย่างเดียว |

- role ถูกสร้างนอก migration (`scripts/local-db.ts` ในเครื่อง และ `INSTALL.md` ใน production)
- ถ้าไม่มี role migration 009 จะล้มทันที ไม่เงียบ
- migration ที่รันไปแล้วถ้าถูกแก้ ระบบจะไม่สตาร์ท (ตรวจ checksum) การแก้ schema ต้องเป็น migration ใหม่เท่านั้น

---

## 7. นโยบายสำรองข้อมูล

| | dev (เครื่องนี้) | production (รอ DNS/เซิร์ฟเวอร์) |
|---|---|---|
| สำรอง | ไม่มี ข้อมูลทิ้งได้ (`db:reset`) | `pg_dump -Fc` ทุกวันเวลา 02:00 น. เก็บรายวัน 30 วัน และรายเดือน 12 เดือน คัดลอกออกนอกเซิร์ฟเวอร์ |
| ทดสอบกู้คืน | — | ทุกเดือน กู้ลงฐานเปล่าแล้วรัน `npm run db:migrate` (ต้องไม่มีอะไรให้ apply) และเช็กยอดรวมกับ ledger |
| รายละเอียดขั้นตอน | — | `INSTALL.md` (Phase 13) |

---

## 8. เทียบกับสเปก 10.2

| สเปก | ที่ทำ | เหตุผล |
|---|---|---|
| `users.password_hash` | ตัดออก เพิ่ม `tcg_user_id`, ฝ่ายจาก directory กับฝ่ายที่ตั้งเอง | ใช้ล็อกอินของ TCG (S2), การ sync ไม่ทับงานที่ SYS_ADMIN ตั้งเอง |
| `user_warehouse_roles` | `role_assignments` | DEPT_HEAD ผูกกับ**ฝ่าย** (กลุ่มที่ไม่มีคลังก็มีหัวหน้าได้) ส่วน STOCK_KEEPER ผูกกับคลัง |
| `departments` 5 แถว | 8 แถว + `owns_stock` + `department_aliases` | D4, ARCHITECTURE 5.3 |
| `stock_balances.avg_cost` | ตัดออก เก็บ `unit_cost` ที่กรอกไว้ในบรรทัดเอกสารและ ledger (ไม่บังคับกรอก) | ยังไม่คิดต้นทุน (ตอบ 2026-09-19) ถ้าจะทำภายหลัง คำนวณย้อนจาก ledger ได้ |
| `items.barcode` | ตาราง `item_barcodes` หนึ่งบาร์โค้ดต่อหน่วยบรรจุ | ยิงบาร์โค้ดกล่องต้องได้ 1 กล่อง ไม่ใช่ 1 ชิ้น (แนว GS1) |
| `stock_documents.status` | เพิ่ม `IN_TRANSIT` | S5 |
| — | `stock_documents.posting_date`, `row_version` ทุกเอกสาร | งวดต้องมีวันที่ทางธุรกิจ, optimistic lock |
| — | `count_line_entries` | ประวัติการนับทุกครั้ง (ปัญหาข้อ 3 ในสเปกหัวข้อ 2) |
| — | `stock_document_line_serials` | บอกว่าบรรทัดไหนย้ายครุภัณฑ์ชิ้นไหน (BR-12) |
| — | `stock_document_lines.requisition_line_id` | ตามรอยจากใบขอเบิกไปถึงของที่จ่ายจริง |
| — | `idempotency_keys` | S8 |

---

## 9. ข้อตัดสินใน Phase 2 ที่ขอให้ยืนยัน

1. **ห้ามอนุมัติใบขอเบิกของตัวเอง** — เพิ่มจากสเปก ถ้าหัวหน้าฝ่ายขอเบิกจากคลังฝ่ายตัวเอง ต้องให้คนอื่นอนุมัติ (SYS_ADMIN แทนได้)
2. **ยอดติดลบไม่ได้เลย** — สเปก BR-01 บอกว่า "ตั้งค่าอนุญาตได้เฉพาะระดับระบบ" แต่ข้อ 10.3 บังคับ `CHECK (qty >= 0)` สองข้อนี้ขัดกัน จึงเลือกข้อ 10.3 และไม่มีตัวเลือกให้ติดลบ
3. **โอนต้องรับทั้งใบ** — ไม่มีรับบางส่วน ถ้าของที่ถึงไม่ครบ ให้รับทั้งใบแล้วทำใบปรับยอด (LOST/DAMAGED)
4. **เลขเอกสารนับรวมทุกคลัง** — `ISS-202609-0001` ไม่ได้แยกตามฝ่าย
5. **ลงวันที่ย้อนหลังได้ภายในงวดที่ยังไม่ปิด** — เช่น ของเข้าวันที่ 30 แต่มาบันทึกวันที่ 1 ก็ยังลงวันที่ 30 ได้ ถ้ายังไม่ปิดรอบ
6. **SYS_ADMIN คนแรกคือ `TH5002`** — รหัสจริงของ 5002 ในทะเบียน TCG
7. **วัสดุใหม่ไม่เปิดให้ฝ่ายอื่นขอเบิกโดยค่าเริ่มต้น** (`is_shareable = false`) — เจ้าของคลังต้องเปิดเอง
