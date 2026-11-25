> Spec เขียนย้อนหลังจากโค้ดที่ทำเสร็จแล้ว (2026-11-25)

# Requirements: Virtual Try-On (ลองชุดเสมือนจริง)

## บทนำ

ลูกค้าอัปโหลดรูปคน แล้วเลือกชุดจากแคตตาล็อกของร้านหรืออัปรูปชุดเอง ระบบสร้าง try-on job เก็บไว้ใน S3
worker GPU ที่บ้านดึงงานไปรัน FASHN VTON แล้วส่งผลกลับ หน้าเว็บแสดง "ห้องลองชุด" ระหว่างรอ และแสดงผลแบบเทียบก่อน/หลัง
ร้านค้าเพิ่มสินค้าเข้าแคตตาล็อกได้ผ่าน `POST /api/items`

## Glossary

- **Job**: งานลองชุด 1 งาน เก็บเป็น `jobs/<id>.json` (aws) หรือใน `data/jobs.json` (local)
- **Marker**: ไฟล์ว่าง `queue/<ms>-<id>` บอกว่ามีงานรอ
- **Category**: `top` | `bottom` | `one-piece` หรือ `auto` (ให้ vision model จำแนก ใช้ได้กับรูปชุดที่อัปเท่านั้น)
- **Worker**: `worker/tryon_worker_s3.py` (aws) หรือ `src/mockWorker.js` (local)

## Requirement 1: ดูแคตตาล็อกสินค้า

**User Story:** ในฐานะลูกค้า ฉันอยากเห็นชุดทั้งหมดในร้าน เพื่อเลือกชุดที่จะลอง

### Acceptance Criteria

1.1 WHEN client เรียก `GET /api/items` THE SYSTEM SHALL ตอบ JSON array ของสินค้า โดยแต่ละชิ้นมี `imageUrl` ที่เปิดดูรูปได้
1.2 WHEN แคตตาล็อกว่าง THE SYSTEM SHALL ใส่สินค้าตัวอย่าง 8 ชิ้นจาก `src/store/seed.js` (aws: ครั้งแรกที่ `listItems()` เจอแคตตาล็อกว่าง ทำครั้งเดียวต่อ process; local: ตอนโหลดโมดูล)
1.3 WHEN หน้า `tryon.html` เปิดด้วย query `?itemId=<id>` THE SYSTEM SHALL เลือกสินค้านั้นไว้ให้ล่วงหน้า
1.4 IF โหลดรายการสินค้าไม่สำเร็จ THEN THE SYSTEM SHALL แสดงข้อความให้รีเฟรชหรืออัปรูปชุดเองแทน
1.5 WHEN ข้อความจาก API (เช่นชื่อสินค้า) ถูกแสดงบนหน้า THE SYSTEM SHALL escape HTML ก่อนเสมอ

## Requirement 2: เลือกรูปคน

**User Story:** ในฐานะลูกค้า ฉันอยากอัปรูปตัวเอง เพื่อดูว่าใส่ชุดแล้วเป็นอย่างไร

### Acceptance Criteria

2.1 WHEN ผู้ใช้เลือกหรือลากรูปมาวางใน dropzone THE SYSTEM SHALL แสดง preview ของรูป
2.2 IF ไฟล์ไม่ใช่ `image/jpeg`, `image/png` หรือ `image/webp` THEN THE SYSTEM SHALL แสดงข้อความ "รองรับเฉพาะรูป JPG, PNG หรือ WEBP" และไม่รับไฟล์
2.3 IF ไฟล์ใหญ่เกิน 8 MB THEN THE SYSTEM SHALL แสดงข้อความ "รูปใหญ่เกิน 8 MB ลองย่อรูปก่อน" และไม่รับไฟล์
2.4 WHEN ผู้ใช้กด "ลองชุดเลย" โดยยังไม่มีรูปคน THE SYSTEM SHALL แสดงข้อความ "เลือกรูปคนที่จะลองชุดก่อน" ที่ขั้นตอนที่ 1

## Requirement 3: เลือกชุด

**User Story:** ในฐานะลูกค้า ฉันอยากเลือกชุดจากร้านหรืออัปรูปชุดเอง เพื่อลองชุดที่สนใจ

### Acceptance Criteria

3.1 THE SYSTEM SHALL มีสองโหมดให้เลือก: "ชุดในร้าน" (`catalog`) และ "อัปรูปชุดเอง" (`upload`)
3.2 WHEN ผู้ใช้อยู่โหมด `upload` THE SYSTEM SHALL ให้เลือก category เป็น `auto` (ค่าเริ่มต้น "ให้ AI ดูให้"), `top`, `bottom` หรือ `one-piece`
3.3 WHEN ผู้ใช้อยู่โหมด `catalog` THE SYSTEM SHALL ใช้ category ของสินค้าที่เลือก
3.4 IF ผู้ใช้กดส่งโดยยังไม่ได้เลือกชุด THEN THE SYSTEM SHALL แสดง "เลือกชุดจากร้าน 1 ชุด" (catalog) หรือ "เลือกรูปชุดที่จะลอง" (upload)
3.5 รูปชุดที่อัปต้องผ่านเงื่อนไขชนิดไฟล์และขนาดเดียวกับข้อ 2.2 และ 2.3

## Requirement 4: สร้าง try-on job

**User Story:** ในฐานะลูกค้า ฉันอยากส่งรูปคนกับชุดเข้าระบบ เพื่อให้ AI สร้างภาพให้

### Acceptance Criteria

4.1 WHEN client ส่ง `POST /api/tryon` (multipart) ที่ข้อมูลถูกต้อง THE SYSTEM SHALL บันทึกรูป สร้าง job สถานะ `pending` และตอบ `202 {"id", "status": "pending"}`
4.2 IF ไม่มีไฟล์ `person` และไม่มี `baseJobId` THEN THE SYSTEM SHALL ตอบ 400 "กรุณาอัปโหลดรูปคน"
4.3 IF `category` ไม่อยู่ใน `top|bottom|one-piece` และไม่ใช่กรณี `auto` ที่มีไฟล์ `garment` THEN THE SYSTEM SHALL ตอบ 400 "ประเภทเสื้อผ้าไม่ถูกต้อง (top, bottom, one-piece)"
4.4 IF ไฟล์ `person` หรือ `garment` มี MIME นอก JPEG/PNG/WebP THEN THE SYSTEM SHALL ตอบ 400 พร้อมข้อความภาษาไทยที่ระบุว่าเป็นรูปคนหรือรูปเสื้อผ้า
4.5 WHEN ส่ง `itemId` (ไม่มีไฟล์ `garment`) THE SYSTEM SHALL ใช้ `imageKey`, `name` และ `category` ของสินค้านั้นใน job
4.6 IF `itemId` ไม่พบในแคตตาล็อก THEN THE SYSTEM SHALL ตอบ 400 "ไม่พบสินค้าที่เลือก"
4.7 IF ไม่มีทั้งไฟล์ `garment` และ `itemId` THEN THE SYSTEM SHALL ตอบ 400 "กรุณาเลือกชุด (อัปโหลดรูปหรือเลือกจากแคตตาล็อก)"
4.8 WHEN มีทั้งไฟล์ `garment` และ `itemId` THE SYSTEM SHALL ใช้ไฟล์ `garment` และบันทึก `itemId` เป็น `null`

## Requirement 5: คิวงานใน S3

**User Story:** ในฐานะผู้ดูแลระบบ ฉันอยากให้งานรอคิวใน S3 bucket เดียว เพราะ lab สร้าง SQS/DynamoDB/IAM ไม่ได้

### Acceptance Criteria

5.1 WHEN สร้าง job ในโหมด aws THE SYSTEM SHALL เขียน `jobs/<id>.json` ก่อน แล้วจึงเขียน marker `queue/<ms 15 หลัก>-<id>` ที่ว่างเปล่า
5.2 WHEN worker หาและหยิบงาน THE SYSTEM SHALL เลือก marker ที่เก่าที่สุด (เรียงตามชื่อ key)
5.3 WHEN worker รับงาน THE SYSTEM SHALL ตั้งสถานะเป็น `processing` แล้วลบ marker
5.4 IF มี marker แต่ไม่มีไฟล์ job THEN THE SYSTEM SHALL ลบ marker นั้นทิ้งโดยไม่ retry
5.5 THE SYSTEM SHALL รองรับ worker ได้ตัวเดียว (S3 ไม่มี atomic claim)

## Requirement 6: ประมวลผลด้วย worker

**User Story:** ในฐานะลูกค้า ฉันอยากได้ภาพลองชุดที่สร้างด้วย AI

### Acceptance Criteria

6.1 WHEN worker ได้งาน THE SYSTEM SHALL ดาวน์โหลดรูปคนและรูปชุด แล้วรัน FASHN VTON (`TryOnPipeline`) ด้วย category ที่แปลงเป็น `tops|bottoms|one-pieces`
6.2 WHEN `category` ของ job เป็น `auto` THE SYSTEM SHALL ให้ vision model (Ollama) จำแนกรูปชุดเป็น `top|bottom|one-piece` และบันทึกค่าลง job ก่อนสร้างภาพ
6.3 IF vision model จำแนกไม่ได้หรือเรียกไม่สำเร็จ THEN THE SYSTEM SHALL ปิด job เป็น `failed` พร้อมข้อความ "ระบบดูประเภทชุดไม่ออก กรุณาเลือกเองว่าเป็นเสื้อ กางเกง/กระโปรง หรือชุดเดรส"
6.4 WHEN สร้างภาพสำเร็จ THE SYSTEM SHALL อัปโหลด `result/<jobId>.jpg` (JPEG quality 92) และตั้ง `status: "done"`, `resultKey`, `adviceStatus: "pending"`
6.5 IF เกิดข้อผิดพลาดอื่นระหว่างสร้างภาพ THEN THE SYSTEM SHALL ตั้ง `status: "failed"` และ `error: "สร้างภาพไม่สำเร็จ กรุณาลองใหม่อีกครั้ง"`
6.6 IF รูปชุดเป็นไฟล์ `.svg` THEN THE SYSTEM SHALL ตั้ง `failed` พร้อมข้อความว่าชุดนี้เป็นรูปตัวอย่าง ลองด้วย AI ไม่ได้
6.7 IF เกิดข้อผิดพลาดระดับ loop (เครือข่าย, credentials หมดอายุ) THEN THE SYSTEM SHALL พิมพ์ error รอ 10 วินาที แล้วทำงานต่อ

## Requirement 7: ห้องลองชุด (ระหว่างรอ)

**User Story:** ในฐานะลูกค้า ฉันอยากรู้ว่าระบบกำลังทำงานอยู่และต้องรออีกนานแค่ไหน

### Acceptance Criteria

7.1 WHEN ส่งงานสำเร็จ THE SYSTEM SHALL สลับไปหน้า "กำลังลองชุดให้" ที่แสดงรูปคนกับรูปชุด เวลาที่ผ่านไป และข้อความ "ปกติใช้เวลาประมาณ 1 นาที"
7.2 WHILE รอผล THE SYSTEM SHALL อัปเดตเวลาและ progress bar ทุก 1 วินาที โดย bar ไม่เกิน 95% และเปลี่ยนข้อความขั้นตอนที่วินาที 0, 8, 20, 40 และ 90
7.3 WHILE รอผล THE SYSTEM SHALL เรียก `GET /api/tryon/:id` ทุก 1500 ms
7.4 IF รอเกิน 4 นาทีนับจากเริ่ม THEN THE SYSTEM SHALL กลับไปหน้าฟอร์มและแสดง "ใช้เวลานานเกินไป ระบบลองชุดอาจไม่ว่าง ลองอีกครั้งในอีกสักครู่"
7.5 IF job เป็น `failed` THEN THE SYSTEM SHALL กลับไปหน้าฟอร์มและแสดง `error` จาก API (หรือ "ลองชุดไม่สำเร็จ ลองใหม่อีกครั้ง")
7.6 IF การ poll ล้มเหลวทางเครือข่าย THEN THE SYSTEM SHALL รอต่อจนกว่าจะถึง timeout
7.7 WHEN ผู้ใช้กด "ยกเลิก" THE SYSTEM SHALL หยุด poll และตัวจับเวลา แล้วกลับไปหน้าฟอร์ม (job ฝั่ง server ไม่ถูกยกเลิก)
7.8 IF `POST /api/tryon` ล้มเหลว THEN THE SYSTEM SHALL แสดง error จาก API หรือ "เชื่อมต่อไม่ได้ ตรวจอินเทอร์เน็ตแล้วลองอีกครั้ง" เมื่อเชื่อมต่อไม่ได้

## Requirement 8: แสดงผลลองชุด

**User Story:** ในฐานะลูกค้า ฉันอยากเทียบรูปก่อนและหลังใส่ชุด และเก็บรูปไว้ได้

### Acceptance Criteria

8.1 WHEN job เป็น `done` THE SYSTEM SHALL แสดงหน้า "ใส่แล้วเป็นแบบนี้" พร้อม slider เทียบก่อน/หลัง เริ่มที่ 50%
8.2 WHEN job ที่ส่งเป็น `auto` เสร็จ THE SYSTEM SHALL แสดง category ที่ AI จำแนกได้ (จาก `category` ใน response)
8.3 THE SYSTEM SHALL แสดงรูป ชื่อ ประเภท และราคา (ถ้ามี) ของชุดที่ลอง
8.4 WHEN ผู้ใช้กด "บันทึกรูป" THE SYSTEM SHALL ดาวน์โหลดเป็น `tryon-result.jpg` และถ้าดาวน์โหลดแบบ blob ไม่ได้ ให้เปิดรูปในแท็บใหม่แทน
8.5 THE SYSTEM SHALL ให้ slider ใช้งานด้วยคีย์บอร์ดได้ (native `input[type=range]`)

## Requirement 9: ร้านค้าเพิ่มสินค้า

**User Story:** ในฐานะเจ้าของร้าน ฉันอยากเพิ่มชุดเข้าแคตตาล็อก เพื่อให้ลูกค้ากดลองได้ทันที

### Acceptance Criteria

9.1 WHEN client ส่ง `POST /api/items` (multipart: `image`, `name`, `category`, `price`) ที่ถูกต้อง THE SYSTEM SHALL บันทึกรูปไว้ใต้ `item/` และตอบ 201 พร้อมสินค้าและ `imageUrl`
9.2 IF ไม่มีรูป THEN THE SYSTEM SHALL ตอบ 400 "กรุณาอัปโหลดรูปสินค้า"
9.3 IF รูปไม่ใช่ JPEG/PNG/WebP THEN THE SYSTEM SHALL ตอบ 400 "รูปสินค้าต้องเป็นไฟล์รูปภาพเท่านั้น (JPEG, PNG, WebP)"
9.4 IF `name` ว่างหลัง trim THEN THE SYSTEM SHALL ตอบ 400 "กรุณากรอกชื่อสินค้า"
9.5 IF `category` ไม่อยู่ใน `top|bottom|one-piece` THEN THE SYSTEM SHALL ตอบ 400 "ประเภทเสื้อผ้าไม่ถูกต้อง (top, bottom, one-piece)"
9.6 IF `price` ไม่ใช่ตัวเลขหรือติดลบ THEN THE SYSTEM SHALL ตอบ 400 "ราคาไม่ถูกต้อง"
9.7 WHEN เพิ่มสำเร็จ THE SYSTEM SHALL ล้างฟอร์ม แสดงข้อความสำเร็จ และโหลดรายการสินค้าใหม่ โดยแต่ละการ์ดลิงก์ไป `/tryon.html?itemId=<id>`
9.8 หน้า `shop.html` SHALL ตรวจฝั่ง client ก่อนส่ง: มีรูป, มีชื่อ, เลือกประเภท, ราคาเป็นตัวเลข 0 ขึ้นไป

## Requirement 10: ขนาดไฟล์และข้อผิดพลาดของ server

### Acceptance Criteria

10.1 IF ไฟล์ที่อัปใหญ่เกิน 8 MB THEN THE SYSTEM SHALL ตอบ 413 "ขนาดไฟล์ใหญ่เกินไป (สูงสุด 8 MB)"
10.2 IF multer เกิดข้อผิดพลาดอื่น THEN THE SYSTEM SHALL ตอบ 400 "การอัปโหลดผิดพลาด"
10.3 IF เกิดข้อผิดพลาดที่ไม่คาดไว้ THEN THE SYSTEM SHALL ตอบ 500 "เกิดข้อผิดพลาดภายในเซิร์ฟเวอร์" โดยไม่เปิดเผยรายละเอียดภายใน
10.4 IF `GET /api/tryon/:id` ไม่พบ job THEN THE SYSTEM SHALL ตอบ 404 "ไม่พบงานที่ค้นหา"

## Requirement 11: ความเป็นส่วนตัวและการเข้าถึงรูป

### Acceptance Criteria

11.1 THE SYSTEM SHALL ไม่เปิด bucket เป็น public และเปิดรูปผ่าน presigned URL อายุ 3600 วินาที (aws)
11.2 THE SYSTEM SHALL ให้ S3 lifecycle ลบ object ใต้ `person/`, `garment/`, `result/`, `jobs/`, `queue/` หลัง 1 วัน โดย `item/` และ `catalog/` เก็บถาวร
11.3 THE SYSTEM SHALL รับ id ของ job/item ใน aws store เฉพาะรูปแบบ UUID
11.4 WHEN เสิร์ฟรูปผ่าน `GET /img/:key` (local) THE SYSTEM SHALL ใช้แค่ `path.basename` ของ key และตอบ 404 "ไม่พบรูปภาพ" ถ้าไม่มีไฟล์
11.5 THE SYSTEM SHALL ใช้ credentials จาก AWS SDK default provider chain โดยไม่มีคีย์ในโค้ด

## Requirement 12: โหมด local สำหรับพัฒนาและทดสอบ

### Acceptance Criteria

12.1 WHEN `STORE` ไม่ได้ตั้งหรือเป็น `local` THE SYSTEM SHALL เก็บข้อมูลใน `data/` และเริ่ม `mockWorker` เมื่อรัน `server.js` โดยตรง
12.2 WHILE mockWorker ทำงาน THE SYSTEM SHALL ตรวจ job `pending` ที่เก่าสุดทุก 2 วินาที ตั้ง `processing` รอ 3 วินาที แล้วใช้สำเนารูปคนเป็นผลลัพธ์
12.3 WHEN mockWorker เจอ category `auto` THE SYSTEM SHALL ตั้งเป็น `one-piece`
12.4 IF mockWorker หารูปคนไม่เจอ THEN THE SYSTEM SHALL ตั้ง `failed` พร้อม `error: "ไม่พบรูปคน"`
