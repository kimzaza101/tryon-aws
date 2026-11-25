# Tasks: AI Stylist

ทุก task ทำเสร็จแล้วในโค้ด (spec เขียนย้อนหลัง) ตัวเลขใน _Requirements_ อ้างถึง `requirements.md`

- [x] 1. Worker: ขั้น advice ใน `worker/tryon_worker_s3.py`
  - [x] 1.1 `process()`: บันทึก `status='done'`, `resultKey`, `adviceStatus='pending'` ก่อน แล้วค่อยเรียก `advise()`; สำเร็จ → `adviceStatus='done'`, `advice`; ล้มเหลว → `adviceStatus='failed'`
    - _Requirements: 1.1, 1.2, 1.3_
  - [x] 1.2 `ask_vision()`: ย่อรูป 768 px, JPEG quality 88, `POST /api/chat` แบบ `format: 'json'`, timeout 180 วินาที; config `OLLAMA_URL`, `ADVICE_MODEL`
    - _Requirements: 1.3, 1.4_
  - [x] 1.3 `worn_item_ids(job)`: รวม `itemId` ของ job + chain `baseJobId` สูงสุด 10 ชั้น หยุดเมื่ออ่าน job ก่อนหน้าไม่ได้
    - _Requirements: 3.1, 3.2_
  - [x] 1.4 `catalog()`: อ่าน `catalog/items/` ผ่าน AWS CLI และ cache 300 วินาที
    - _Requirements: 3.6_
  - [x] 1.5 `advise()`: กรอง worn items ออกจาก menu, สร้าง prompt ไทยพร้อม `garmentName`/`CATEGORY_TH`
    - _Requirements: 2.4, 3.3_
  - [x] 1.6 `advise()` + `clamp()`: คะแนน 1-10, `overall` เป็น `None` → `ValueError`
    - _Requirements: 2.1, 2.2_
  - [x] 1.7 `advise()` + `strings()`: `verdict`, `good` (3), `improve` (2), `shoesTip` (จาก `shoes_tip`), `better`, `occasions` (3)
    - _Requirements: 2.3, 2.5_
  - [x] 1.8 `advise()`: `pick = clamp(suggest, 0, len(items))` → `suggestion { itemId, name, category, reason }` หรือ `None`
    - _Requirements: 2.5, 3.4, 3.5_

- [x] 2. Server: `GET /api/tryon/:id` ใน `server.js`
  - [x] 2.1 เมื่อ `status === 'done'` ส่ง `adviceStatus` (default `'pending'`) และ `advice` ถ้ามี; สถานะอื่นไม่ส่ง
    - _Requirements: 4.1, 4.2, 4.3_

- [x] 3. Worker จำลอง `src/mockWorker.js`
  - [x] 3.1 `processJob()`: ตั้ง `adviceStatus: 'pending'` พร้อม `done`, รอ 2 วินาที, ใส่ advice ตัวอย่าง "(ตัวอย่าง)" และ suggestion ชิ้นแรกที่ id และ category ต่างจาก job
    - _Requirements: 8.1, 8.2_

- [x] 4. หน้าเว็บ `public/js/tryon.js` + `public/tryon.html`
  - [x] 4.1 `poll()`: หลังได้รูป poll ต่อทุก `POLL_MS` จนได้ `adviceStatus` `done`/`failed` หรือเกิน `ADVICE_TIMEOUT_MS` (2 นาทีจาก `job.resultAt`)
    - _Requirements: 5.2, 5.3_
  - [x] 4.2 `renderAdvice('pending')` จาก `showResult()`: ข้อความรอ + skeleton
    - _Requirements: 5.1_
  - [x] 4.3 `renderAdvice('failed')`: "ตอนนี้สไตลิสต์ AI ไม่ว่าง แต่รูปลองชุดใช้ได้ตามปกติ"
    - _Requirements: 1.3, 5.3_
  - [x] 4.4 `renderAdvice('done', a)`: คะแนน overall, verdict, แถบ `SCORE_PARTS` ที่ไม่เป็น `null` พร้อม `aria-label`, รายการและโน้ต ผ่าน `esc()`
    - _Requirements: 5.4, 5.6, 5.7_
  - [x] 4.5 `scoreTone(n)`: `good` ≥ 8, `ok` ≥ 5, `low`
    - _Requirements: 5.5_
  - [x] 4.6 Delta คะแนนจาก `state.lastScore` (ขึ้น/ลง/เท่า) และบันทึก `state.lastScore = s.overall`; `newPersonBtn` ล้างค่า
    - _Requirements: 6.1, 6.2, 6.3, 6.4_
  - [x] 4.7 การ์ด `advice-suggest`: หา `suggestion.itemId` ใน `state.items`, ปุ่ม `suggestBtn` เรียก `trySuggestion()`
    - _Requirements: 7.1, 7.2, 7.3_
  - [x] 4.8 `#advice` (`aria-live="polite"`) และ `#adviceBody` ใน `public/tryon.html`
    - _Requirements: 5.7_
