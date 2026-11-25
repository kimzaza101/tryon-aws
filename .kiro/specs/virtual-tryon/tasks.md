# Tasks: Virtual Try-On

ทุก task ทำเสร็จแล้วในโค้ด (spec เขียนย้อนหลัง) ตัวเลขใน _Requirements_ อ้างถึง `requirements.md`

- [x] 1. Store interface และการเลือก store
  - [x] 1.1 `src/store/index.js`: โหลด `./${process.env.STORE || 'local'}`
    - _Requirements: 12.1_
  - [x] 1.2 `src/store/seed.js`: `SAMPLE_ITEMS` 8 ชิ้น + `sampleImage()`
    - _Requirements: 1.2_
  - [x] 1.3 `src/store/local.js`: `saveImage`, `imagePath`, `imageUrl` (`/img/<key>`), `listItems`, `getItem`, `addItem`, `createJob`, `getJob`, `updateJob`, `getOldestPendingJob`, `seedIfEmpty` ตอนโหลดโมดูล
    - _Requirements: 1.2, 12.1_
  - [x] 1.4 `src/store/aws.js`: `saveImage` (`<kind>/<uuid>.<ext>`), `imageUrl` (presigned 3600 s), `readAllItems`/`listItems` + `ensureSeeded`, `getItem`/`getJob` ตรวจ `UUID_RE`, `addItem` (`catalog/items/<id>.json`), `updateJob`
    - _Requirements: 1.1, 1.2, 11.1, 11.3, 11.5_
  - [x] 1.5 `src/store/aws.js` `createJob()`: เขียน `jobs/<id>.json` ก่อน แล้วเขียน marker `queue/<ms pad 15>-<id>`
    - _Requirements: 5.1_

- [x] 2. API ใน `server.js`
  - [x] 2.1 ตั้ง multer `memoryStorage()` จำกัด 8 MB, `ALLOWED_MIMES`, `VALID_CATEGORIES`, `getExt()`
    - _Requirements: 4.4, 9.3, 10.1_
  - [x] 2.2 `GET /api/items`: เติม `imageUrl` ให้ทุกชิ้น
    - _Requirements: 1.1, 10.3_
  - [x] 2.3 `POST /api/items`: ตรวจ `image`, `name`, `category`, `price` แล้ว `saveImage('item')` + `addItem` ตอบ 201
    - _Requirements: 9.1, 9.2, 9.3, 9.4, 9.5, 9.6_
  - [x] 2.4 `POST /api/tryon`: ตรวจรูปคน, category (รวม `auto` เมื่อมี `garment`), รูปชุดหรือ `itemId`, บันทึกรูปแล้ว `createJob` ตอบ 202
    - _Requirements: 4.1, 4.2, 4.3, 4.4, 4.5, 4.6, 4.7, 4.8_
  - [x] 2.5 `GET /api/tryon/:id`: ตอบ `id`, `status`, `category`, `resultUrl` (done), `error` (failed); 404 ถ้าไม่พบ
    - _Requirements: 7.3, 8.2, 10.4_
  - [x] 2.6 `GET /img/:key`: `path.basename` + `store.imagePath()`; 404 "ไม่พบรูปภาพ"
    - _Requirements: 11.4_
  - [x] 2.7 Error handler: `LIMIT_FILE_SIZE` → 413, `MulterError` อื่น → 400, ที่เหลือ → 500 ข้อความกลาง
    - _Requirements: 10.1, 10.2, 10.3_
  - [x] 2.8 เริ่ม `mockWorker.start()` เมื่อรันตรงและ `STORE=local`; `module.exports = app`
    - _Requirements: 12.1_

- [x] 3. Worker จำลอง `src/mockWorker.js`
  - [x] 3.1 `processJob()`: หยิบ `getOldestPendingJob()`, `auto` → `one-piece`, ตั้ง `processing`, รอ 3 วินาที, คัดลอกรูปคนเป็น `result`, ตั้ง `done`; ไม่พบรูปคน → `failed` "ไม่พบรูปคน"
    - _Requirements: 12.2, 12.3, 12.4_
  - [x] 3.2 `start()` (`setInterval` 2000 ms) และ `stop()`
    - _Requirements: 12.2_

- [x] 4. Home GPU worker `worker/tryon_worker_s3.py`
  - [x] 4.1 `aws()`, `s3_get()`, `s3_put()`, `save_job()`: เรียก AWS CLI ผ่าน `subprocess` (timeout 120 s) และอัปเดต `updatedAt`
    - _Requirements: 5.3, 11.5_
  - [x] 4.2 `oldest_marker()`: `list-objects-v2 --prefix queue/ --max-items 1` เอาบรรทัดแรก
    - _Requirements: 5.2_
  - [x] 4.3 `process()`: อ่าน job, ลบ marker กำพร้า, ตั้ง `processing` แล้วลบ marker
    - _Requirements: 5.3, 5.4, 5.5_
  - [x] 4.4 `open_image()`: ดาวน์โหลดเป็น RGB; `.svg` → `UserError`
    - _Requirements: 6.1, 6.6_
  - [x] 4.5 `load_model()`: `TryOnPipeline` + `CATEGORY` map, `GARMENT_PHOTO_TYPE`, `STEPS`, `seed=42`
    - _Requirements: 6.1_
  - [x] 4.6 `classify()` + `ask_vision()`: จำแนก `auto` ด้วย Ollama JSON mode; ไม่ได้ค่าที่ถูกต้อง → `UserError`
    - _Requirements: 6.2, 6.3_
  - [x] 4.7 `process()`: อัปโหลด `result/<id>.jpg` (quality 92) แล้วตั้ง `done`, `resultKey`, `adviceStatus='pending'`; error อื่น → `failed` ข้อความกลาง
    - _Requirements: 6.4, 6.5_
  - [x] 4.8 `main()`: โหลดโมเดลครั้งเดียว, poll ทุก `POLL_SECONDS`, error ใน loop พัก 10 วินาที
    - _Requirements: 5.2, 6.7_

- [x] 5. หน้าลองชุด `public/tryon.html` + `public/js/tryon.js`
  - [x] 5.1 Markup 3 view (`viewForm`, `viewFitting`, `viewResult`) + `actionbar` และ `showView()`
    - _Requirements: 7.1, 8.1_
  - [x] 5.2 `checkFile()`, `setPersonFile()`, `setGarmentFile()`, `wireDropzone()`: ตรวจ MIME/8 MB, preview, drag & drop
    - _Requirements: 2.1, 2.2, 2.3, 3.5_
  - [x] 5.3 `loadItems()` + `selectItem()`: render การ์ดด้วย `esc()`, preset จาก `?itemId=`, ข้อความเมื่อโหลดไม่สำเร็จ
    - _Requirements: 1.3, 1.4, 1.5_
  - [x] 5.4 `setMode()`, `currentGarment()`, `renderPicks()` และ chips `categoryChips` (ค่าเริ่มต้น `auto`)
    - _Requirements: 3.1, 3.2, 3.3_
  - [x] 5.5 Handler ของ `submitBtn`: ตรวจรูปคน ชุด และ category ก่อนส่ง
    - _Requirements: 2.4, 3.4_
  - [x] 5.6 `submit()`: สร้าง `FormData`, `POST /api/tryon`, แสดง error / "เชื่อมต่อไม่ได้..."
    - _Requirements: 4.1, 7.8_
  - [x] 5.7 `startFitting()` + `tick()`: เวลา, progress bar (สูงสุด 0.95), `STAGES`
    - _Requirements: 7.1, 7.2_
  - [x] 5.8 `poll()` + `stopJob()`: `POLL_MS` 1500, `TIMEOUT_MS` 4 นาที, จัดการ `failed`, ข้าม network error, ปุ่ม `cancelBtn`
    - _Requirements: 7.3, 7.4, 7.5, 7.6, 7.7_
  - [x] 5.9 `showResult()`: compare slider ที่ 50%, ข้อมูลชุด, อัปเดต category จาก response เมื่อเป็น `auto`
    - _Requirements: 8.1, 8.2, 8.3_
  - [x] 5.10 Handler ของ `saveBtn`: ดาวน์โหลด `tryon-result.jpg` หรือ `window.open` เมื่อ fetch ไม่ได้
    - _Requirements: 8.4_

- [x] 6. Helper ร่วม `public/js/ui.js`
  - [x] 6.1 `esc()`, `CATEGORY_LABEL`, `formatPrice()`
    - _Requirements: 1.5, 8.3_
  - [x] 6.2 `initCompare()`: native range ตั้ง `--pos`
    - _Requirements: 8.1, 8.5_

- [x] 7. หน้าร้าน `public/shop.html`
  - [x] 7.1 ฟอร์ม `addItemForm` (รูป, ชื่อ `maxlength=80`, ประเภท, ราคา) และการตรวจฝั่ง client
    - _Requirements: 9.8_
  - [x] 7.2 Submit → `POST /api/items`, `notice()` สำเร็จ/ผิดพลาด, `form.reset()`, `loadItems()` ลิงก์ `/tryon.html?itemId=<id>`
    - _Requirements: 9.1, 9.7_

- [x] 8. Infrastructure
  - [x] 8.1 `deploy/infra.yaml`: bucket private, SSE AES256, lifecycle 1 วันสำหรับ `person/` `garment/` `result/` `jobs/` `queue/`
    - _Requirements: 11.1, 11.2_
  - [x] 8.2 `deploy/compute.yaml`: EC2 + `LabInstanceProfile`, security group (80 ทุกที่, 22 เฉพาะ `SshCidr`), systemd `STORE=aws`
    - _Requirements: 5.1, 11.5_

- [x] 9. Test `test/api.test.js`
  - [x] 9.1 `items list works`, `invalid upload rejected`, `upload -> job pending -> eventually done`
    - _Requirements: 1.1, 1.2, 4.1, 4.2, 12.2_
