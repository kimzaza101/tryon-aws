# Requirements: Live fitting-room progress + UX/UI upgrade

> Spec phase 1 (requirements) · 2026-11-25 · phase 2: ปรับตามการตัดสินใจหลังรีวิว (ดูท้ายเอกสาร) และมี `design.md` แล้ว

## บทนำ

ตอนนี้ "ห้องลองชุด" ใน `public/js/tryon.js` เดาความคืบหน้าเอง ข้อความเปลี่ยนตามเวลาที่ผ่านไป (`STAGES`)
และ progress bar คำนวณจาก `1 - exp(-s/35)` (สูงสุด 0.95) ส่วน worker (`worker/tryon_worker_s3.py`) เขียน job
แค่ตอนเริ่ม (`processing`), ตอนได้ `category` จาก `classify()`, ตอนเสร็จ (`done`/`failed`) และตอนได้ advice
ลูกค้าจึงไม่รู้ว่างานรอคิวอยู่ ถูกประมวลผลอยู่ หรือ worker ที่บ้านปิดอยู่

เอกสารนี้มี 2 ส่วน:

- **Part A**: ให้ worker รายงานความคืบหน้าจริง (ลำดับคิว, ขั้นตอนปัจจุบัน, step x/total ของ diffusion)
  ผ่าน job record เดิม แล้วให้หน้าเว็บแสดงตามข้อมูลจริง รวมถึงกรณี worker ไม่ออนไลน์หรือเป็นเวอร์ชันเก่า
- **Part B**: ปรับ UX/UI ของ flow ลองชุดสำหรับผู้ใช้ครั้งแรก (mobile first, ผู้ใช้ไทย) จากการ review
  `public/index.html`, `public/tryon.html`, `public/shop.html`, `public/css/style.css`, `public/js/*.js`

### ขอบเขตและข้อจำกัด

- ข้อจำกัด AWS Academy lab ยังอยู่: ไม่มี SQS, DynamoDB, IAM creation, Bedrock ดังนั้น progress ต้องผ่าน S3 bucket เดิม
  (aws) หรือ `data/jobs.json` (local) เท่านั้น
- Worker ยังเป็นตัวเดียว (shortcut เดิม: S3 ไม่มี atomic claim) และไม่เปิด inbound port
- Worker เรียก S3 ผ่าน AWS CLI ทีละคำสั่ง (~0.5-1 วินาทีต่อครั้ง) การเขียน progress ต้องไม่ทำให้การสร้างภาพช้าลง
- Part B: คงชื่อแอป (`APP_NAME`), สี (CSS tokens ใน `:root`), font IBM Plex Sans Thai และสไตล์ภาพรวมเดิม;
  HTML/CSS/JS ล้วน ไม่มี framework ไม่มี npm dependency ใหม่; ไม่แก้ backend นอกจากที่ Part A ต้องใช้
- Timeout ของหน้าเว็บยังมีเสมอ แต่ปรับตามการตัดสินใจข้อ 8: รูป 4 นาทีนับจากที่ worker เริ่มงาน (`processing`),
  รอคิวได้ไม่เกิน 10 นาที, advice 2 นาทีเหมือนเดิม; ปุ่ม "ยกเลิก" ต้องคงอยู่ และยกเลิกงานฝั่ง server ด้วย (ข้อ 7)
- ข้อมูลที่ใช้ร่วมกัน (job schema) ต้องแก้ให้ตรงกันทั้ง `server.js`, `src/store/*.js`, `src/mockWorker.js`,
  `worker/tryon_worker_s3.py`, `public/js/tryon.js` (ตาม steering `structure.md`)

## Glossary

- **Job**: งานลองชุด 1 งาน เก็บเป็น `jobs/<id>.json` (aws) หรือ 1 แถวใน `data/jobs.json` (local)
- **Marker**: ไฟล์ว่าง `queue/<ms 15 หลัก>-<id>` ที่บอกว่ามีงานรอ worker ลบ marker หลังตั้ง `status='processing'`
  (และ server ลบเมื่อยกเลิกงานที่ยัง `pending`)
- **Job status**: `pending` → `processing` → `done` | `failed`; เพิ่ม `cancelled` (ยกเลิกโดยลูกค้า, Requirement 16)
- **Worker**: `worker/tryon_worker_s3.py` (aws) หรือ `src/mockWorker.js` (local)
- **Old worker**: worker เวอร์ชันปัจจุบันที่ยังไม่รายงาน progress (job มีแค่ `status` ไม่มีข้อมูล progress)
- **Stage**: ขั้นตอนที่ worker กำลังทำอยู่ เรียงตามลำดับจริงใน `process()`:
  1. `loading` โหลดรูปคนและรูปชุดจาก S3 (`open_image()`)
  2. `classifying` ให้ vision model จำแนกชุด (`classify()`) มีเฉพาะเมื่อ `category=auto`
  3. `preparing` FASHN เตรียมภาพ: ตรวจท่าทาง (DWPose) และแยกส่วนร่างกาย (`FashnHumanParser`) ก่อนเข้า loop
     เป็น stage เดียว ไม่แยกย่อย (การตัดสินใจข้อ 3)
  4. `generating` diffusion loop ใน `TryOnPipeline._sample` (`tqdm` loop, `num_timesteps=STEPS`, default 30)
  5. `uploading` อัปโหลด `result/<id>.jpg`
  6. `advice` สไตลิสต์ AI (`advise()`) หลัง `status='done'` แล้ว

  ชื่อ stage ยืนยันแล้วใน phase 2 (ใช้ตามนี้ใน `design.md`)
- **Step**: รอบที่เสร็จแล้วของ diffusion loop แสดงเป็น `step/total`
- **Progress record**: field `progress` ใน job: `{ stage, step, total, updatedAt }` (รายละเอียดใน `design.md`)
- **Queue position**: จำนวนงานที่รออยู่ก่อนงานนี้ (marker ที่เก่ากว่า) + งานที่ worker กำลังทำอยู่ (ถ้ามี)
  marker กำพร้า (job หมดอายุแล้ว) ถูกนับด้วย ยอมรับความคลาดเคลื่อนนี้ (การตัดสินใจข้อ 6)
- **Heartbeat**: สัญญาณว่า worker ยังทำงานอยู่ (เวลาล่าสุดที่ worker ส่งสัญญาณ) ใช้ตัดสินว่า worker "ออนไลน์" หรือไม่
  เก็บที่ `status/worker.json` (aws) หรือ `data/worker.json` (local)
- **Error code**: field `errorCode` ของ job ที่ `failed` (เช่น `classify_failed`, `sample_image`, `generate_failed`)
  ให้หน้าเว็บเลือกวิธีกู้คืนจาก code ไม่ใช่จากข้อความไทย
- **Determinate / indeterminate bar**: progress bar ที่บอกสัดส่วนจริง / bar ที่แสดงแค่ว่า "กำลังทำงาน" โดยไม่บอกสัดส่วน
- **Fitting view**: หน้าจอรอ `#viewFitting` ใน `public/tryon.html`

---

# Part A: ความคืบหน้าจริงจาก worker

## Requirement 1: Worker รายงาน stage และ step จริง

**User Story:** ในฐานะลูกค้า ฉันอยากรู้ว่าระบบกำลังทำขั้นไหนจริง ๆ เพื่อจะได้ไม่สงสัยว่าระบบค้างหรือเปล่า

### Acceptance Criteria

1.1 WHEN worker เริ่มแต่ละ stage (`loading`, `classifying`, `preparing`, `generating`, `uploading`) THE SYSTEM SHALL บันทึก stage นั้นลง progress record ของ job
1.2 WHILE stage เป็น `generating` THE SYSTEM SHALL บันทึก `step` ที่เสร็จแล้วและ `total` ของ diffusion loop โดย `total` คือจำนวนสมาชิกจริงของ iterable ที่ตัวแทน `tqdm` ได้รับ (นับจาก iterable ไม่ใช่ค่า `STEPS` และไม่ใช่ค่าคงที่ในหน้าเว็บ)
1.3 WHEN `category` ไม่ใช่ `auto` THE SYSTEM SHALL ข้าม stage `classifying` และไม่แสดง stage นี้ให้ลูกค้า
1.4 WHEN job เปลี่ยนเป็น `status='done'` THE SYSTEM SHALL ตั้ง stage เป็น `advice` จนกว่า `adviceStatus` จะเป็น `done` หรือ `failed`
1.5 THE SYSTEM SHALL ทำให้ `src/mockWorker.js` บันทึก progress record รูปแบบเดียวกัน (stage ครบลำดับ และ step จำลองหลายค่า) เพื่อให้ local mode และ `npm test` ทดสอบหน้าจอนี้ได้
1.6 THE SYSTEM SHALL เก็บ progress record ไว้ใน job record เดิม (`jobs/<id>.json` หรือ `data/jobs.json`) โดยไม่สร้าง AWS resource ใหม่
1.7 THE SYSTEM SHALL อ่าน step โดยให้ worker แทน `fashn_vton.pipeline.tqdm` ด้วยตัวห่อของตัวเองตอน runtime โดยไม่แก้ไฟล์ใน package `fashn_vton`
1.8 THE SYSTEM SHALL รายงานการตรวจท่าทาง (DWPose) และการแยกส่วนร่างกาย (`FashnHumanParser`) รวมเป็น stage เดียว `preparing`
1.9 WHEN worker เริ่มงาน (`status='processing'`) THE SYSTEM SHALL บันทึกเวลาเริ่ม (`startedAt`) ลง job เพื่อใช้กับ timeout ตาม Requirement 7

## Requirement 2: การเขียน progress ต้องไม่ทำให้สร้างภาพช้าลง

**User Story:** ในฐานะเจ้าของระบบ ฉันอยากให้การรายงาน progress ไม่ทำให้ลูกค้ารอนานขึ้น เพราะแต่ละครั้งที่เขียน S3 ใช้ AWS CLI ~0.5-1 วินาที

### Acceptance Criteria

2.1 WHILE diffusion loop ทำงาน THE SYSTEM SHALL ไม่ให้ loop รอการเขียน S3 (การเขียน progress ทำนอก thread ที่รัน loop หรือแบบไม่ block)
2.2 WHILE stage เป็น `generating` THE SYSTEM SHALL เขียน progress record ไม่บ่อยกว่า 1 ครั้งต่อ 3 วินาที ยกเว้นเมื่อ stage เปลี่ยน (เขียนทันทีโดยไม่รอครบ 3 วินาที) และเขียนเฉพาะค่าล่าสุด (ค่าที่ค้างอยู่ถูกแทนด้วยค่าใหม่ ไม่เข้าคิวสะสม)
2.3 IF การเขียน progress ล้มเหลว (network, credentials หมดอายุ) THEN THE SYSTEM SHALL log ข้อผิดพลาดแล้วสร้างภาพต่อ โดยไม่ทำให้ job เป็น `failed`
2.4 WHEN worker เขียนสถานะสุดท้าย (`status='done'` หรือ `failed`) THE SYSTEM SHALL รอให้การเขียน progress ที่ค้างอยู่จบก่อน หรือยกเลิกมัน เพื่อไม่ให้ progress เก่าเขียนทับสถานะสุดท้าย
2.5 THE SYSTEM SHALL ทำให้เวลาสร้างภาพเฉลี่ย (จาก log `done <id> in Xs` ของ worker) เพิ่มขึ้นไม่เกิน 5% เทียบกับก่อนมี progress เมื่อวัดด้วย `STEPS` เดียวกัน
2.6 THE SYSTEM SHALL ไม่ติดตั้ง package ใหม่ใน ComfyUI Python และยังเรียก S3 ผ่าน AWS CLI เหมือนเดิม

## Requirement 3: API ส่ง progress และลำดับคิวให้หน้าเว็บ

**User Story:** ในฐานะลูกค้า ฉันอยากรู้ว่ามีกี่งานรออยู่ก่อนฉัน เพื่อตัดสินใจว่าจะรอหรือกลับมาใหม่

### Acceptance Criteria

3.1 WHEN client เรียก `GET /api/tryon/:id` และ job มี progress record THE SYSTEM SHALL ตอบ stage, step, total และอายุของ progress ล่าสุด (เทียบเวลาที่ server ตอบ) เพิ่มจาก field เดิม พร้อม `createdAt` และ `startedAt` (ถ้ามี)
3.2 WHILE job เป็น `status='pending'` THE SYSTEM SHALL ตอบ queue position (aws: นับ marker ใน `queue/` ที่เก่ากว่า marker ของ job นี้ รวม marker กำพร้า; local: นับ job `pending` ที่ `createdAt` น้อยกว่า)
3.3 WHILE job เป็น `status='pending'` และ worker กำลังทำงานอื่นอยู่ THE SYSTEM SHALL นับงานที่กำลังทำนั้นรวมใน queue position ด้วย
3.4 THE SYSTEM SHALL list `queue/` ไม่บ่อยกว่า 1 ครั้งต่อ 5 วินาทีต่อ server process (ใช้ cache ร่วมกันทุก request) เพื่อไม่ให้ polling ทุก 1.5 วินาทีของลูกค้าหลายคนเรียก S3 มากเกินไป
3.5 THE SYSTEM SHALL คง field เดิม (`id`, `status`, `category`, `resultUrl`, `error`, `adviceStatus`, `advice`) ด้วยชื่อและความหมายเดิม เพื่อให้หน้าเว็บเวอร์ชันเก่ายังใช้ได้
3.6 THE SYSTEM SHALL ไม่ส่ง S3 key, ชื่อ bucket, ข้อความ error ภายใน หรือข้อมูลของ job อื่น (เช่น id ของงานที่อยู่ก่อนหน้า) ใน response
3.7 IF การนับคิวหรืออ่าน heartbeat ล้มเหลว THEN THE SYSTEM SHALL ตอบ status ของ job ตามปกติโดยไม่มี field นั้น แทนการตอบ 500
3.8 THE SYSTEM SHALL รองรับทั้ง `STORE=local` และ `STORE=aws` ผ่าน store interface ที่ export ชุดเดียวกันทั้ง `src/store/local.js` และ `src/store/aws.js`
3.9 WHEN job เป็น `failed` THE SYSTEM SHALL ตอบ `errorCode` คู่กับ `error` (ถ้า job มี) และ worker, `src/mockWorker.js` ต้องเขียน `errorCode` ทุกครั้งที่ตั้ง `status='failed'`
3.10 WHEN job เป็น `cancelled` THE SYSTEM SHALL ตอบ `status='cancelled'` โดยไม่มี `resultUrl`

## Requirement 4: รู้ว่า worker ออนไลน์อยู่หรือไม่

**User Story:** ในฐานะลูกค้า ถ้าเครื่องสร้างภาพปิดอยู่ ฉันอยากรู้ทันที แทนที่จะรอจนครบ 4 นาทีแล้วได้ข้อความ timeout

### Acceptance Criteria

4.1 WHILE worker รันอยู่ (ทั้งตอนว่างและตอนทำงาน) THE SYSTEM SHALL ส่ง heartbeat อย่างน้อย 1 ครั้งต่อ 30 วินาที โดยไม่เพิ่มการเรียก AWS CLI ในทุกรอบ poll ของ queue (`POLL_SECONDS` = 2)
4.2 THE SYSTEM SHALL เก็บ heartbeat เป็น object เดียวที่เขียนทับ `status/worker.json` ใน bucket เดิม (aws; ไม่อยู่ใต้ `queue/` เพราะ worker ถือว่าทุก key ใน `queue/` เป็น marker ของงาน, ไม่ต้องเพิ่ม lifecycle rule, EC2 อ่านด้วย `LabInstanceProfile` เหมือน key อื่น) หรือ `data/worker.json` (local) และให้ `src/mockWorker.js` ส่ง heartbeat ด้วยเมื่อ `start()` ถูกเรียก
4.3 WHEN client เรียก `GET /api/tryon/:id` THE SYSTEM SHALL ตอบว่า worker ออนไลน์หรือไม่ โดยถือว่า "ออฟไลน์" เมื่อไม่มี heartbeat หรือ heartbeat ล่าสุดเก่ากว่า 90 วินาที
4.4 IF ไม่เคยมี heartbeat เลย (old worker หรือ worker ไม่เคยรัน) THEN THE SYSTEM SHALL ตอบสถานะ worker เป็น "ไม่ทราบ" แยกจาก "ออฟไลน์" เพื่อให้หน้าเว็บไม่เตือนผิดกับ old worker ที่ยังทำงานได้
4.5 THE SYSTEM SHALL ไม่เปิด inbound port ที่เครื่อง worker และไม่ทำให้ object ใน bucket เป็น public

## Requirement 5: ห้องลองชุดแสดงความคืบหน้าตามจริง

**User Story:** ในฐานะลูกค้า ฉันอยากเห็นคิว ขั้นตอน และ progress ที่ตรงกับความจริง เพื่อจะเชื่อตัวเลขที่เห็นบนจอ

### Acceptance Criteria

5.1 WHILE job เป็น `pending` และมี queue position THE SYSTEM SHALL แสดงลำดับคิวเป็นภาษาไทย เช่น "รอคิวอยู่ มีอีก 2 งานก่อนหน้า" หรือ "ถึงคิวคุณแล้ว กำลังเริ่ม" เมื่อไม่มีงานก่อนหน้า
5.2 WHILE job เป็น `processing` และมี progress record THE SYSTEM SHALL แสดงข้อความของ stage ปัจจุบันจาก progress record แทนข้อความที่เปลี่ยนตามเวลา (`STAGES` เดิม)
5.3 WHILE stage เป็น `generating` THE SYSTEM SHALL แสดง step เป็น "ขั้นที่ x จาก total" (เช่น "ขั้นที่ 12 จาก 30")
5.4 WHILE มี progress record THE SYSTEM SHALL แสดง determinate bar ที่คำนวณจาก stage และ step จริงเท่านั้น โดย bar ไม่ถอยหลังภายใน job เดียว และไม่เต็ม 100% จนกว่า `status='done'`
5.5 WHILE ไม่มีข้อมูลจริงให้คำนวณสัดส่วน (เช่น `pending`, หรือ old worker) THE SYSTEM SHALL แสดง indeterminate bar แทนการเดาเปอร์เซ็นต์จากเวลา
5.6 WHEN step ใน `generating` เสร็จแล้วอย่างน้อย 3 step THE SYSTEM SHALL แสดงเวลาที่เหลือโดยประมาณจากความเร็ว step ที่วัดได้จริงใน job นี้ ก่อนหน้านั้นแสดงเฉพาะเวลาที่ผ่านไป
5.7 WHILE job ยังรอคิว THE SYSTEM SHALL ไม่แสดงข้อความ "ปกติใช้เวลาประมาณ 1 นาที" เพราะเวลารอขึ้นกับคิว
5.8 THE SYSTEM SHALL ให้ bar มี `role="progressbar"` พร้อม `aria-valuenow`/`aria-valuemin`/`aria-valuemax` เมื่อเป็น determinate และไม่มี `aria-valuenow` เมื่อเป็น indeterminate
5.9 WHEN stage หรือลำดับคิวเปลี่ยน THE SYSTEM SHALL ประกาศผ่าน `aria-live="polite"` แต่ THE SYSTEM SHALL ไม่ประกาศทุก step เพื่อไม่ให้ screen reader พูดถี่เกินไป
5.10 WHILE ผู้ใช้ตั้ง `prefers-reduced-motion: reduce` THE SYSTEM SHALL แสดง bar และข้อความโดยไม่มี animation ต่อเนื่อง (ตาม media query เดิมใน `public/css/style.css`)

## Requirement 6: กรณี worker ออฟไลน์ ไม่รับงาน ค้าง หรือเป็นเวอร์ชันเก่า

**User Story:** ในฐานะลูกค้า เมื่อระบบสร้างภาพมีปัญหา ฉันอยากได้คำอธิบายที่ตรงและรู้ว่าควรทำอะไรต่อ

### Acceptance Criteria

6.1 WHILE job เป็น `pending` และ API ตอบว่า worker ออฟไลน์ THE SYSTEM SHALL แสดงข้อความว่าเครื่องสร้างภาพยังไม่เปิด (เช่น "ตอนนี้ระบบลองชุดยังไม่พร้อม งานของคุณยังอยู่ในคิว") พร้อมให้เลือกรอต่อหรือกด "ยกเลิก"
6.2 WHILE job เป็น `pending`, worker ออนไลน์ และ queue position เป็น 0 นานกว่า 30 วินาที THE SYSTEM SHALL แสดงข้อความว่าระบบกำลังเริ่มงานช้ากว่าปกติ โดยยังรอต่อ
6.3 WHILE job เป็น `processing` และ progress record ไม่เปลี่ยนนานกว่า 60 วินาที THE SYSTEM SHALL แสดงข้อความว่าใช้เวลานานกว่าปกติ และคง bar ไว้ที่ค่าล่าสุด (ไม่ขยับเอง)
6.4 IF job เป็น `processing` แต่ไม่มี progress record เลย (old worker) THEN THE SYSTEM SHALL แสดงข้อความกลาง "กำลังลองชุดให้" กับ indeterminate bar และเวลาที่ผ่านไป โดยไม่แสดง stage หรือเปอร์เซ็นต์ที่เดาขึ้นเอง
6.5 IF API ไม่ส่ง queue position หรือสถานะ worker (server เก่า หรือ 3.7) THEN THE SYSTEM SHALL แสดง "กำลังรอคิว" แบบไม่มีตัวเลข และทำงานต่อได้ตามปกติ
6.6 WHEN worker กลับมาออนไลน์และเริ่มงาน THE SYSTEM SHALL ซ่อนข้อความเตือนจาก 6.1-6.3 และกลับไปแสดงตาม Requirement 5 เองโดยผู้ใช้ไม่ต้องรีเฟรช
6.7 IF poll ล้มเหลวจาก network THEN THE SYSTEM SHALL รอและ poll ต่อจนถึง timeout เหมือนเดิม และแสดงข้อความ "การเชื่อมต่อสะดุด กำลังลองใหม่" เมื่อล้มเหลวติดกันตั้งแต่ 3 ครั้ง

## Requirement 7: polling, timeout และปุ่มยกเลิก

**User Story:** ในฐานะลูกค้า ฉันอยากให้หน้าจอรอไม่ค้างตลอดไป ไม่ตัดงานของฉันทิ้งเพียงเพราะคิวยาว และออกจากหน้ารอได้ทุกเมื่อ

### Acceptance Criteria

7.1 THE SYSTEM SHALL poll `GET /api/tryon/:id` ทุก 1.5 วินาที (`POLL_MS`) เหมือนเดิม
7.2 WHEN job เป็น `processing` นานเกิน 4 นาที (`TIMEOUT_MS`) นับจากที่หน้าเว็บเห็น `processing` ครั้งแรก และยังไม่ได้รูป THE SYSTEM SHALL หยุด poll และแสดงข้อความว่าการสร้างภาพใช้เวลานานเกินไป ไม่ว่าจะมี progress record หรือไม่
7.3 WHEN ได้รูปแล้วและ advice ยังไม่มาภายใน 2 นาที (`ADVICE_TIMEOUT_MS`) THE SYSTEM SHALL แสดงข้อความ "ตอนนี้สไตลิสต์ AI ไม่ว่าง แต่รูปลองชุดใช้ได้ตามปกติ" เหมือนเดิม
7.4 WHEN ผู้ใช้กด "ยกเลิก" ใน fitting view THE SYSTEM SHALL หยุด poll และตัวนับเวลาทั้งหมด แล้วกลับไปที่ฟอร์มทันทีโดยรูปคนและชุดที่เลือกไว้ยังอยู่
7.5 WHEN ผู้ใช้กด "ยกเลิก" THE SYSTEM SHALL เรียก `POST /api/tryon/:id/cancel` แบบ best effort (ไม่รอผล และไม่แสดง error ถ้าเรียกไม่สำเร็จ) ตาม Requirement 16
7.6 WHEN job เป็น `failed` THE SYSTEM SHALL แสดง `error` ภาษาไทยจาก API ตรง ๆ เหมือนเดิม
7.7 WHEN job ยังเป็น `pending` นานเกิน 10 นาที (`QUEUE_TIMEOUT_MS`) นับจากส่งงาน THE SYSTEM SHALL หยุด poll และแสดงข้อความว่ารอคิวนานเกินไป แยกจากข้อความของ 7.2 เพื่อให้ลูกค้ารู้ว่าเกิดกรณีไหน
7.8 THE SYSTEM SHALL ใช้นาฬิกาของ browser จับเวลา timeout ทั้งสองแบบ (ไม่เทียบกับ `startedAt` ที่มาจากนาฬิกาเครื่อง worker โดยตรง)

## Requirement 16: ยกเลิกงานฝั่ง server (should)

> เพิ่มใน phase 2 (การตัดสินใจข้อ 7) ใช้เลข 16 เพื่อไม่ให้เลข Requirement เดิมเปลี่ยน

**User Story:** ในฐานะเจ้าของระบบ ฉันอยากให้งานที่ลูกค้ายกเลิกแล้วไม่กินคิวและ GPU ของลูกค้าคนถัดไป

### Acceptance Criteria

16.1 WHEN client เรียก `POST /api/tryon/:id/cancel` และ job เป็น `pending` หรือ `processing` THE SYSTEM SHALL ตั้ง `status='cancelled'` และบันทึกเวลายกเลิก (`cancelledAt`) แล้วตอบ `200 { id, status: 'cancelled' }`
16.2 WHEN job ที่ถูกยกเลิกยังเป็น `pending` THE SYSTEM SHALL ลบ marker ของ job นั้นใน `queue/` (aws) เพื่อไม่ให้ถูกนับใน queue position ของคนอื่น
16.3 WHEN worker อ่าน job จาก marker แล้วพบ `status='cancelled'` THE SYSTEM SHALL ลบ marker และข้ามงานนั้นโดยไม่เขียน job
16.4 WHEN worker กำลังจะเริ่มสร้างภาพ (ก่อนเรียก pipeline) THE SYSTEM SHALL อ่าน job จาก storage อีกครั้ง และถ้าเป็น `cancelled` ให้หยุดงานนั้นโดยไม่เขียนทับ job
16.5 IF job เป็น `done` หรือ `failed` แล้ว THEN THE SYSTEM SHALL ตอบ `409` พร้อมข้อความไทย และไม่แก้ job; IF job เป็น `cancelled` อยู่แล้ว THEN THE SYSTEM SHALL ตอบ `200` (เรียกซ้ำได้)
16.6 IF id ไม่ใช่ UUID หรือไม่พบ job THEN THE SYSTEM SHALL ตอบ `404 { error: 'ไม่พบงานที่ค้นหา' }`
16.7 THE SYSTEM SHALL ทำให้ `src/mockWorker.js` ข้ามงานที่ `cancelled` ด้วยกฎเดียวกัน (16.3, 16.4)

---

# Part B: UX/UI ของ flow ลองชุด

ลำดับตาม impact ต่อผู้ใช้ครั้งแรกบนมือถือ ทุกข้อคงชื่อแอป สี font และสไตล์เดิม ใช้ class และ token ที่มีอยู่ใน
`public/css/style.css` ก่อนสร้างใหม่ และข้อความจาก API/ร้านค้าต้องผ่าน `esc()` ก่อนใส่ `innerHTML`

| # | Requirement | Priority |
|---|-------------|----------|
| 8 | สถานะโหลด/ว่าง/ผิดพลาดของรายการชุด | must |
| 9 | คำแนะนำรูปก่อนอัปโหลด | must |
| 10 | บอกขั้นตอนและสิ่งที่ยังขาดก่อนกด "ลองชุดเลย" | must |
| 11 | กู้คืนจาก error และ timeout ได้ในแตะเดียว | must |
| 12 | Focus และ label สำหรับ keyboard / screen reader | should |
| 13 | หน้าผลลัพธ์: เทียบก่อน/หลัง และบันทึกรูปที่ลื่นขึ้น | should |
| 14 | ปุ่ม layering ที่เข้าใจง่าย | should |
| 15 | ฟอร์มร้านค้า: ตรวจไฟล์และ error รายช่อง | could |

## Requirement 8: สถานะโหลด ว่าง และผิดพลาดของรายการชุด (must)

**User Story:** ในฐานะลูกค้าครั้งแรก ฉันอยากรู้ว่ารายการชุดกำลังโหลด ว่างจริง หรือโหลดไม่ได้ เพื่อไม่เข้าใจผิดว่าร้านไม่มีชุด

ปัญหาที่พบ: `public/index.html` และ `public/js/tryon.js` ไม่ตรวจ `res.ok` เมื่อ `GET /api/items` ตอบ 500 (`{ error }`)
`items.length` เป็น `undefined` หน้าเว็บจึงแสดง "ยังไม่มีชุดในร้าน" แทนข้อความผิดพลาด และระหว่างโหลด grid ว่างเปล่า (มีแค่ `aria-busy`)

ขอบเขต `index.html`: แก้เฉพาะ Requirement นี้ ไม่ปรับส่วนอื่นของหน้าแรก (การตัดสินใจข้อ 11)

### Acceptance Criteria

8.1 WHILE กำลังโหลด `GET /api/items` THE SYSTEM SHALL แสดง skeleton card ใน `#itemGrid` ของ `index.html`, `tryon.html` และ `shop.html`
8.2 IF `GET /api/items` ตอบ status ที่ไม่ใช่ 2xx หรือ body ไม่ใช่ array THEN THE SYSTEM SHALL แสดงข้อความโหลดไม่สำเร็จ (ไม่ใช่ข้อความ "ยังไม่มีชุด") พร้อมปุ่ม "ลองอีกครั้ง" ที่โหลดใหม่โดยไม่รีเฟรชหน้า
8.3 WHEN `GET /api/items` ตอบ array ว่าง THE SYSTEM SHALL แสดงข้อความว่างเดิมของแต่ละหน้า และใน `tryon.html` ให้มีปุ่มสลับไป "อัปรูปชุดเอง"
8.4 IF เปิด `tryon.html?itemId=<id>` แต่ไม่พบ id นั้นในรายการ THEN THE SYSTEM SHALL บอกว่า "ไม่พบชุดที่เลือก กรุณาเลือกใหม่" ที่ขั้นที่ 2
8.5 WHEN เปิด `tryon.html?itemId=<id>` และพบชุด THE SYSTEM SHALL แสดงชุดที่เลือกให้เห็นในขั้นที่ 2 (เช่น scroll card เข้ามาในจอเมื่อผู้ใช้ไปถึงขั้นที่ 2) โดยไม่ข้ามขั้นที่ 1

## Requirement 9: คำแนะนำรูปก่อนอัปโหลด (must)

**User Story:** ในฐานะลูกค้าครั้งแรก ฉันอยากรู้ว่ารูปแบบไหนให้ผลดี ก่อนจะเลือกรูปและรอเป็นนาที

ปัญหาที่พบ: ขั้นที่ 1 มีคำแนะนำ 1 บรรทัด (`.tip`) ส่วนรูปชุดที่อัปเองบอกแค่ "รูปชุดชัด ๆ เห็นทั้งตัวชุด"
แต่ worker ตั้ง `GARMENT_PHOTO_TYPE` ครั้งเดียวทั้งระบบ (default `model` = รูปที่มีคนใส่ชุด) รูปวางราบจึงอาจได้ผลแย่กว่าโดยลูกค้าไม่รู้

### Acceptance Criteria

9.1 THE SYSTEM SHALL แสดงคำแนะนำรูปคนในขั้นที่ 1 ก่อน dropzone เป็นรายการสั้นที่อ่านได้ในไม่กี่วินาที: เห็นเต็มตัวหรืออย่างน้อยครึ่งตัวบน, หันหน้าตรง, มีคนเดียวในรูป, แสงสว่าง, ไม่มีของบังตัว (เช่นกระเป๋า แขนกอดอก)
9.2 THE SYSTEM SHALL แสดงคำแนะนำแต่ละข้อด้วยไอคอน SVG แบบ inline ("ควร" / "ไม่ควร") พร้อมข้อความไทยสั้น ๆ เท่านั้น ไม่ใช้รูปถ่ายตัวอย่าง และไม่สื่อความหมายด้วยสีอย่างเดียว
9.3 WHEN ผู้ใช้เลือก "อัปรูปชุดเอง" THE SYSTEM SHALL แนะนำให้ใช้รูปที่มีคนใส่ชุดและเห็นทั้งชิ้น ให้ตรงกับค่า `GARMENT_PHOTO_TYPE` ที่ worker ใช้
9.4 THE SYSTEM SHALL ให้คำแนะนำพับเก็บได้บนจอเล็ก (เช่น `<details>`) โดยเปิดไว้เป็นค่าเริ่มต้นจนกว่าผู้ใช้จะเลือกรูปแรก
9.5 THE SYSTEM SHALL คงข้อความ "รูปจะถูกลบอัตโนมัติภายใน 24 ชั่วโมง" ไว้ใกล้ dropzone ของรูปคน

## Requirement 10: บอกขั้นตอนและสิ่งที่ยังขาดก่อนกด "ลองชุดเลย" (must)

**User Story:** ในฐานะลูกค้าบนมือถือ ฉันอยากรู้ว่าทำครบหรือยังโดยไม่ต้องเลื่อนขึ้นลง

ปัญหาที่พบ: ขั้นที่ 1 เปลี่ยนเป็น `.is-done` เมื่อมีรูป แต่ขั้นที่ 2 ไม่มีสถานะนี้; thumbnail ใน actionbar (`.picks`) เป็น `aria-hidden`
และผู้ใช้รู้ว่าขาดอะไรก็ต่อเมื่อกดปุ่มแล้วหน้าเลื่อนไปหา error

### Acceptance Criteria

10.1 WHEN เลือกชุดได้ครบ (เลือกจากร้าน หรืออัปรูปชุดพร้อมประเภท) THE SYSTEM SHALL แสดงขั้นที่ 2 เป็นสถานะเสร็จแบบเดียวกับขั้นที่ 1 (`.step.is-done`)
10.2 WHILE ยังขาดรูปคนหรือชุด THE SYSTEM SHALL แสดงข้อความสั้นใน actionbar ว่าขาดอะไร (เช่น "ยังไม่ได้เลือกรูปคน") และเชื่อมกับปุ่ม "ลองชุดเลย" ด้วย `aria-describedby`
10.3 WHEN ครบทั้ง 2 ขั้น THE SYSTEM SHALL เปลี่ยนข้อความใน actionbar เป็นพร้อมลอง (เช่น "พร้อมแล้ว ใช้เวลาประมาณ 1 นาทีหลังถึงคิว")
10.4 WHEN ผู้ใช้กด "ลองชุดเลย" ขณะยังขาดข้อมูล THE SYSTEM SHALL เลื่อนไปขั้นที่ขาดและแสดง error เดิม (พฤติกรรม `showFieldError()` เดิม) โดยปุ่มยังกดได้ ไม่ใช้ `disabled` ซ่อนเหตุผล
10.5 WHILE กำลังส่งงาน (`POST /api/tryon`) THE SYSTEM SHALL แสดงสถานะกำลังส่งบนปุ่ม (เช่น "กำลังส่งรูป...") และป้องกันการกดซ้ำ
10.6 THE SYSTEM SHALL ทำให้ actionbar ไม่บังเนื้อหาส่วนท้ายของฟอร์มบนจอสูง 640px ขึ้นไป และเคารพ `env(safe-area-inset-bottom)` เหมือนเดิม

## Requirement 11: กู้คืนจาก error และ timeout ได้ในแตะเดียว (must)

**User Story:** ในฐานะลูกค้า เมื่อลองชุดไม่สำเร็จ ฉันอยากลองใหม่ได้ทันทีโดยไม่ต้องเลือกรูปและชุดใหม่

ปัญหาที่พบ: เมื่อ job `failed` หรือ timeout หน้าเว็บกลับไปฟอร์มแล้วแสดง `#pageError` ด้านบน (สถานะที่เลือกไว้ยังอยู่)
แต่ไม่มีปุ่มลองใหม่ และบนมือถือ error อยู่ด้านบนขณะที่ปุ่มอยู่ใน actionbar ด้านล่าง

### Acceptance Criteria

11.1 WHEN job เป็น `failed` หรือ timeout THE SYSTEM SHALL แสดงข้อความ error พร้อมปุ่ม "ลองอีกครั้ง" ที่ส่งงานใหม่ด้วยรูปคนและชุดเดิม
11.2 IF job `failed` มี `errorCode='classify_failed'` (ระบบดูประเภทชุดไม่ออก) THEN THE SYSTEM SHALL พาไปขั้นที่ 2 และเน้นตัวเลือกประเภทชุด แทนปุ่ม "ลองอีกครั้ง" แบบเดิม; หน้าเว็บเลือกวิธีกู้คืนจาก `errorCode` เท่านั้น ไม่เทียบข้อความไทย
11.3 IF ลุคก่อนหน้า (`baseJobId`) หมดอายุ (`POST /api/tryon` ตอบ `400` พร้อม `errorCode='base_expired'` และข้อความ "ไม่พบลุคก่อนหน้าแล้ว กรุณาอัปโหลดรูปคนใหม่") THEN THE SYSTEM SHALL ล้างรูปคนแบบ `base` และพาไปขั้นที่ 1
11.4 WHEN timeout เกิดขณะที่ worker ออฟไลน์ (Requirement 4) THE SYSTEM SHALL บอกว่าระบบลองชุดยังไม่เปิดและแนะนำให้ลองใหม่ภายหลัง แทนข้อความ timeout ทั่วไป; มิฉะนั้นข้อความต้องบอกว่าเป็นการรอคิวนานเกิน (7.7) หรือสร้างภาพนานเกิน (7.2)
11.5 WHEN แสดง error ระดับหน้า THE SYSTEM SHALL ย้าย focus ไปที่ข้อความ error (`#pageError` มี `role="alert"` อยู่แล้ว) เพื่อให้ผู้ใช้ keyboard และ screen reader รู้ทันที
11.6 THE SYSTEM SHALL แสดงข้อความ error ภาษาไทยจาก API ผ่าน `textContent` หรือ `esc()` เท่านั้น

## Requirement 12: Focus และ label สำหรับ keyboard / screen reader (should)

**User Story:** ในฐานะผู้ใช้ที่ใช้ keyboard หรือ screen reader ฉันอยากรู้ว่าหน้าจอเปลี่ยนไปที่ไหนและแต่ละปุ่มทำอะไร

ปัญหาที่พบ: `showView()` เลื่อนหน้าไปบนสุดแต่ย้าย focus เฉพาะหน้าผลลัพธ์ (`#result-title`); fitting view และการกลับฟอร์มไม่ย้าย focus;
`showFieldError()` เลื่อนจอแต่ไม่ย้าย focus; slider เทียบก่อน/หลังไม่มี `aria-valuetext`

### Acceptance Criteria

12.1 WHEN เปลี่ยนไป fitting view THE SYSTEM SHALL ย้าย focus ไปที่หัวข้อ `#fitting-title` (ตั้ง `tabindex="-1"`)
12.2 WHEN กลับไปฟอร์มจาก fitting view หรือผลลัพธ์ THE SYSTEM SHALL ย้าย focus ไปยังขั้นที่ผู้ใช้ต้องทำต่อ (ขั้นที่ 1 หรือ 2) หรือไปที่ error ถ้ามี
12.3 WHEN `showFieldError()` แสดง error ของขั้นใด THE SYSTEM SHALL ย้าย focus ไปที่ control แรกที่ต้องแก้ของขั้นนั้น (input รูป, ปุ่มเลือกชุด หรือ chip ประเภท)
12.4 THE SYSTEM SHALL ให้ slider `.compare` มี `aria-valuetext` ที่อ่านได้เป็นภาษาไทย (เช่น "เห็นรูปหลังลองชุด 50 เปอร์เซ็นต์") และอัปเดตเมื่อเลื่อน
12.5 THE SYSTEM SHALL ให้ทุกปุ่มและ control ที่แตะได้มีขนาดอย่างน้อย 44x44 px และมี `:focus-visible` outline ตาม style เดิม
12.6 THE SYSTEM SHALL ให้รูปที่มีความหมาย (รูปคนที่เลือก, รูปผลลัพธ์, รูปชุดในผลลัพธ์) มี `alt` ภาษาไทยที่บอกว่าเป็นรูปอะไร และให้รูปตกแต่งคง `alt=""`
12.7 THE SYSTEM SHALL ไม่ใช้สีเป็นสิ่งเดียวที่บอกสถานะ (เช่น คะแนน advice, ขั้นที่เสร็จ, ชุดที่เลือก) และคงอัตราส่วน contrast ของข้อความอย่างน้อย 4.5:1 ตาม token เดิม

## Requirement 13: หน้าผลลัพธ์ เทียบก่อน/หลัง และบันทึกรูปที่ลื่นขึ้น (should)

**User Story:** ในฐานะลูกค้า ฉันอยากเห็นผลลัพธ์ทันทีที่เสร็จ เทียบกับรูปเดิมได้ง่าย และเก็บรูปไว้ส่งให้คนอื่นดูได้

ปัญหาที่พบ: `showResult()` ตั้ง `aspect-ratio` ของ `#resultCompare` ใน `onload` ของรูปผลลัพธ์ กล่องจึงเปลี่ยนขนาดหลังรูปโหลด;
ปุ่ม "บันทึกรูป" ไม่มีสถานะระหว่างทำ และเมื่อ fetch ข้าม origin ไม่ได้จะเปิด tab ใหม่โดยไม่บอกผู้ใช้ว่าต้องทำอะไรต่อ

### Acceptance Criteria

13.1 WHILE รูปผลลัพธ์ยังโหลดไม่เสร็จ THE SYSTEM SHALL แสดง placeholder ใน `.compare` ที่ใช้สัดส่วนของรูปก่อนลองชุด เพื่อลดการกระโดดของ layout
13.2 IF รูปผลลัพธ์โหลดไม่สำเร็จ (เช่น presigned URL หมดอายุหลัง 3600 วินาที) THEN THE SYSTEM SHALL แสดงข้อความว่าโหลดรูปไม่สำเร็จ พร้อมปุ่มโหลดใหม่ที่ขอ `GET /api/tryon/:id` อีกครั้งเพื่อรับ URL ใหม่
13.3 THE SYSTEM SHALL บอกวิธีใช้ slider ทั้งแบบแตะ/ลาก และแบบ keyboard (ลูกศรซ้าย/ขวา) โดยใช้ native range input เดิม
13.4 WHEN ผู้ใช้กด "บันทึกรูป" THE SYSTEM SHALL แสดงสถานะระหว่างบันทึก แล้วแจ้งผลว่าบันทึกแล้ว
13.5 IF บันทึกผ่าน `fetch` ไม่ได้และต้องเปิดรูปใน tab ใหม่ THEN THE SYSTEM SHALL แจ้งเป็นภาษาไทยก่อนเปิดว่า "กดค้างที่รูปแล้วเลือกบันทึกรูป"
13.6 THE SYSTEM SHALL แสดงรูปผลลัพธ์และปุ่ม "บันทึกรูป" ทันทีที่ `status='done'` โดยไม่รอ advice (พฤติกรรมเดิม) และ skeleton ของ advice ไม่ดันปุ่มลงจนพ้นจอแรกบนมือถือ

## Requirement 14: ปุ่ม layering ที่เข้าใจง่าย (should)

**User Story:** ในฐานะลูกค้า ฉันอยากรู้ว่า "ใส่ชิ้นต่อไปบนลุคนี้" ต่างจาก "ลองชิ้นอื่นแทน" อย่างไร เพื่อจัดลุคทั้งชุดได้ถูก

ปัญหาที่พบ: `.result-actions` มี 4 ปุ่ม ("บันทึกรูป", "ใส่ชิ้นต่อไปบนลุคนี้", "ลองชิ้นอื่นแทน", "เปลี่ยนรูปคน") โดยไม่มีคำอธิบาย;
`#layerBtn` ล้าง `state.item` แต่ไม่เปลี่ยน mode กลับเป็น "ชุดในร้าน" และไม่ล้างรูปชุดที่อัปไว้; `#againBtn` ยังเลือกชุดเดิมค้างไว้

### Acceptance Criteria

14.1 THE SYSTEM SHALL แสดงคำอธิบายสั้นใต้ปุ่ม layering แต่ละปุ่ม เช่น "ใส่ทับลุคนี้ เช่น เสื้อแล้วต่อด้วยกางเกง" และ "เริ่มจากรูปเดิม เปลี่ยนเป็นชิ้นอื่น"
14.2 WHEN ผู้ใช้กด "ใส่ชิ้นต่อไปบนลุคนี้" THE SYSTEM SHALL กลับไปขั้นที่ 2 โดยไม่มีชุดค้างเลือกไว้ (ทั้งชุดในร้านและรูปที่อัปเอง) และแสดง `#baseNote` ว่ากำลังใส่ต่อบนลุคล่าสุด
14.3 WHEN ผู้ใช้กด "ลองชิ้นอื่นแทน" THE SYSTEM SHALL กลับไปขั้นที่ 2 โดยไม่เลือกชุดเดิมค้างไว้ เพื่อไม่ส่งชุดเดิมซ้ำโดยไม่ตั้งใจ
14.4 WHEN ผู้ใช้เลือกชุดในขั้นที่ 2 ขณะใช้ลุคล่าสุดเป็นฐาน THE SYSTEM SHALL บอกล่วงหน้าตามกฎ `layersOn()` ว่าชิ้นนี้จะ "ใส่ทับ" หรือ "ใส่แทน" ชิ้นเดิม
14.5 THE SYSTEM SHALL ให้ "บันทึกรูป" เป็นปุ่มหลักปุ่มเดียวใน `.result-actions` (`.btn-primary`) และปุ่มอื่นในกลุ่มนี้เป็น `.btn-ghost` ตาม style เดิม
14.6 IF ชุดที่อัปเองยังเป็น `category=auto` THEN THE SYSTEM SHALL บอกว่าจะรู้ว่าใส่ทับหรือใส่แทนหลัง AI ดูประเภทชุดแล้ว (ไม่เดาล่วงหน้า)

## Requirement 15: ฟอร์มร้านค้า ตรวจไฟล์และ error รายช่อง (could)

**User Story:** ในฐานะร้านค้า ฉันอยากรู้ทันทีว่ารูปหรือข้อมูลไหนใช้ไม่ได้ ก่อนกด "เพิ่มชุด"

ปัญหาที่พบ: `public/shop.html` ไม่ตรวจชนิดและขนาดไฟล์ฝั่ง client (รู้ผลเมื่อ server ตอบ `400`/`413`), dropzone รับการลากรูปไม่ได้
(ต่างจาก `tryon.html`) และ error ทุกช่องแสดงรวมที่ `#formNotice` ด้านบนฟอร์ม

### Acceptance Criteria

15.1 WHEN ร้านเลือกรูป THE SYSTEM SHALL ตรวจชนิด (`image/jpeg`, `image/png`, `image/webp`) และขนาด (≤ 8 MB) ทันที ด้วยข้อความเดียวกับหน้า `tryon.html`
15.2 THE SYSTEM SHALL ให้ dropzone ของ `shop.html` รับการลากรูปมาวางได้เหมือน `tryon.html`
15.3 IF ช่องใดไม่ผ่าน (รูป, ชื่อ, ประเภท, ราคา) THEN THE SYSTEM SHALL แสดง error ใต้ช่องนั้น เชื่อมด้วย `aria-describedby` และย้าย focus ไปช่องแรกที่ผิด
15.4 WHEN พิมพ์ชื่อชุด THE SYSTEM SHALL แสดงจำนวนตัวอักษรที่เหลือจาก 80 (`maxlength="80"`)
15.5 WHEN เพิ่มชุดสำเร็จ THE SYSTEM SHALL คงข้อความสำเร็จเดิม และล้าง preview กับ object URL ของรูปเดิม

---

## การตัดสินใจหลังรีวิว (phase 2)

ผู้รีวิวตอบคำถามทั้ง 11 ข้อจาก phase 1 แล้ว ข้อกำหนดที่ได้รับผลกระทบถูกแก้ในเนื้อหาด้านบนแล้ว (อ้างเลขไว้ท้ายแต่ละข้อ)

1. **อ่าน step จาก FASHN**: worker แทน `fashn_vton.pipeline.tqdm` ตอน runtime ไม่แก้ package (→ 1.7)
2. **`total`**: ใช้จำนวนรอบจริง โดยนับสมาชิกของ iterable ที่ตัวห่อ `tqdm` ได้รับ ไม่ใช้ `STEPS` (→ 1.2)
3. **`preparing`**: การตรวจท่าทาง + human parsing เป็น stage เดียว `preparing` (→ Glossary, 1.8)
4. **ตัวเลขเวลา** ยอมรับตามที่เสนอ: เขียน progress ไม่บ่อยกว่าทุก 3 วินาที (และเขียนทุกครั้งที่ stage เปลี่ยน),
   heartbeat ทุก 30 วินาที, ออฟไลน์เมื่อเกิน 90 วินาที, cache จำนวนคิว 5 วินาที, เตือน "ยังไม่รับงาน" หลัง 30 วินาที,
   เตือน "ค้าง" หลัง 60 วินาที, ช้าลงได้ไม่เกิน 5% (→ 2.2, 2.5, 3.4, 4.1, 4.3, 6.2, 6.3)
5. **ที่เก็บ heartbeat**: `status/worker.json` เป็น object เดียวที่เขียนทับ ไม่ต้องมี lifecycle rule;
   ห้ามอยู่ใต้ `queue/` (worker ถือว่าทุก key ใน `queue/` เป็น marker ของงาน); EC2 อ่านด้วย `LabInstanceProfile` เหมือน key อื่น (→ 4.2)
6. **marker กำพร้า** ที่ถูกนับใน queue position: ยอมรับ (ผลกระทบเล็กและชั่วคราว) (→ Glossary, 3.2)
7. **ยกเลิกฝั่ง server** อยู่ในขอบเขต (priority should): `POST /api/tryon/:id/cancel` ตั้ง `status='cancelled'` และลบ marker
   ถ้ายัง `pending`; worker ข้ามงานที่ยกเลิก (ตรวจหลังอ่าน job และอีกครั้งก่อนสร้างภาพ); ปุ่ม "ยกเลิก" เรียก endpoint นี้แบบ best effort
   และหน้าเว็บกลับฟอร์มทันที (→ 7.4, 7.5, Requirement 16)
8. **Timeout**: 4 นาทีนับจากที่ worker เริ่มงาน (`processing`) และแยก limit 10 นาทีสำหรับการรอคิว หน้าเว็บบอกว่าเกิดกรณีไหน (→ 1.9, 7.2, 7.7, 7.8, 11.4)
9. **`errorCode`** ใน job ที่ `failed` (เช่น `classify_failed`, `sample_image`, `generate_failed`) ทั้งใน worker, response ของ server
   และ `src/mockWorker.js`; หน้าเว็บใช้ code เลือกวิธีกู้คืน ไม่ใช้ข้อความไทย (→ Glossary, 3.9, 11.2, 11.3)
10. **Photo tips**: ไอคอน SVG แบบ inline + ข้อความไทยสั้นเท่านั้น ไม่มีรูปถ่าย (→ 9.2)
11. **`index.html`**: ไม่เปลี่ยนนอกจาก Requirement 8 (→ Requirement 8)
