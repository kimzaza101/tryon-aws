# Tasks: Outfit Layering

ทุก task ทำเสร็จแล้วในโค้ด (spec เขียนย้อนหลัง) ตัวเลขใน _Requirements_ อ้างถึง `requirements.md`

- [x] 1. Server: รองรับ `baseJobId` ใน `server.js` `POST /api/tryon`
  - [x] 1.1 เมื่อไม่มีไฟล์ `person` แต่มี `baseJobId` ให้ `store.getJob()` และตรวจ `status === 'done'` + `resultKey`; ไม่ผ่านตอบ 400 "ไม่พบลุคก่อนหน้าแล้ว กรุณาอัปโหลดรูปคนใหม่"
    - _Requirements: 2.1, 2.2, 7.2_
  - [x] 1.2 ให้ไฟล์ `person` มาก่อน `baseJobId` (เช็ค `!personFile && req.body.baseJobId`)
    - _Requirements: 2.5_
  - [x] 1.3 ใช้การตรวจ category / garment / itemId เดิมกับ job ที่มี base
    - _Requirements: 2.6_
  - [x] 1.4 `personKey = baseJob.resultKey` แทน `saveImage('person')` และส่ง `baseJobId: baseJob ? baseJob.id : null` เข้า `createJob`
    - _Requirements: 2.3, 2.4, 7.1_

- [x] 2. Store: เก็บ `baseJobId` ใน job
  - [x] 2.1 `src/store/aws.js` และ `src/store/local.js` `createJob(fields)` เก็บ field ทั้งหมดรวม `baseJobId`; `getJob()` ของ aws ตรวจ `UUID_RE`
    - _Requirements: 2.1, 2.4, 7.1_

- [x] 3. Client: input แบบลุคล่าสุดใน `public/js/tryon.js`
  - [x] 3.1 `latestLook(job)` คืน `{ kind: 'base', jobId: job.id, url: job.resultUrl }`
    - _Requirements: 1.1_
  - [x] 3.2 `setInput()`: แสดง preview, toggle `#baseNote` เมื่อ `kind === 'base'`, revoke URL ของไฟล์เก่าเมื่อไม่ได้ใช้ (`isInUse()`)
    - _Requirements: 1.3, 1.4, 5.3_
  - [x] 3.3 `setPersonFile()` เปลี่ยน input กลับเป็น `kind: 'file'`
    - _Requirements: 1.4_
  - [x] 3.4 `submit()`: `form.append('baseJobId', input.jobId)` เมื่อ `input.kind === 'base'` แทน `person`
    - _Requirements: 1.5_
  - [x] 3.5 `startFitting()` และ `showResult()` ใช้ `input.url` เป็นรูปคน/รูป "ก่อน"
    - _Requirements: 6.1, 6.2_
  - [x] 3.6 `#baseNote` ใน `public/tryon.html`
    - _Requirements: 1.3_

- [x] 4. Client: กฎ `layersOn()` และปุ่มชิ้นแนะนำ
  - [x] 4.1 `layersOn(currentCategory, nextCategory)`: ต่างประเภทและไม่มี `one-piece`
    - _Requirements: 3.1, 3.2, 3.3, 3.5_
  - [x] 4.2 `poll()`: อัปเดต `job.garment.category = data.category` เมื่อ `done` (รองรับ `auto`)
    - _Requirements: 3.4_
  - [x] 4.3 `renderAdvice()`: ข้อความปุ่ม `suggestBtn` ตาม `layersOn()`
    - _Requirements: 4.1_
  - [x] 4.4 `trySuggestion(item)`: เลือก `latestLook(job)` หรือ `job.input`, `selectItem()`, `setMode('catalog')`, `submit()`
    - _Requirements: 4.2, 4.3, 4.4_

- [x] 5. Client: ปุ่มหลังผลลัพธ์
  - [x] 5.1 `layerBtn`: `setInput(latestLook(state.job))`, ล้าง `state.item` และ `aria-pressed`, `showView('form')`, เลื่อนไป `step2`
    - _Requirements: 1.1, 1.2_
  - [x] 5.2 `againBtn`: `setInput(state.job.input)`, กลับฟอร์ม เลื่อนไป `step2`
    - _Requirements: 5.1_
  - [x] 5.3 `newPersonBtn`: `setInput(null)`, `state.lastScore = null`, เลื่อนไป `step1`
    - _Requirements: 5.2_
  - [x] 5.4 ปุ่ม `layerBtn`, `againBtn`, `newPersonBtn` ใน `.result-actions` ของ `public/tryon.html`
    - _Requirements: 1.1, 5.1, 5.2_
