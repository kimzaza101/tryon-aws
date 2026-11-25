> Spec เขียนย้อนหลังจากโค้ดที่ทำเสร็จแล้ว (2026-11-25)

# Requirements: AI Stylist (ความเห็นสไตลิสต์ AI)

## บทนำ

หลัง worker สร้างภาพลองชุดเสร็จ จะส่งภาพผลลัพธ์ให้ vision model ใน Ollama (ค่าเริ่มต้น `qwen3.5:9b`) ให้คะแนนลุค
เขียนคำแนะนำภาษาไทย และแนะนำสินค้าในร้าน 1 ชิ้นที่ยังไม่ได้ใส่อยู่ในลุค ผลเก็บเป็น `job.advice`
หน้าเว็บแสดงรูปก่อน แล้วแสดงคำแนะนำเมื่อมาถึง พร้อมคะแนนที่เปลี่ยนจากลุคก่อนหน้า

## Glossary

- **Advice**: object ใน `job.advice` (`scores`, `verdict`, `good`, `improve`, `shoesTip`, `better`, `occasions`, `suggestion`)
- **`adviceStatus`**: `pending` | `done` | `failed` มีเมื่อ job `done`
- **Worn items**: สินค้าในร้านที่อยู่ในลุคแล้ว (ชิ้นของ job นี้ + ชิ้นของ job ที่ layer อยู่ข้างใต้)

## Requirement 1: สร้าง advice หลังได้รูป

**User Story:** ในฐานะลูกค้า ฉันอยากเห็นรูปลองชุดทันที แล้วค่อยได้ความเห็นสไตลิสต์ตามมา

### Acceptance Criteria

1.1 WHEN worker บันทึก job เป็น `done` THE SYSTEM SHALL ตั้ง `adviceStatus: "pending"` พร้อมกัน
1.2 WHEN job เป็น `done` แล้ว THE SYSTEM SHALL เรียก `advise()` กับภาพผลลัพธ์ แล้วบันทึก `adviceStatus: "done"` และ `advice`
1.3 IF การสร้าง advice ล้มเหลวด้วยเหตุใดก็ตาม (Ollama ไม่เปิด, timeout, JSON ผิด, ไม่มีคะแนน `overall`) THEN THE SYSTEM SHALL ตั้ง `adviceStatus: "failed"` โดย job ยังเป็น `done` และรูปยังใช้ได้
1.4 THE SYSTEM SHALL ส่งภาพให้โมเดลเป็น JPEG ย่อไม่เกิน 768x768 และรอคำตอบไม่เกิน 180 วินาที

## Requirement 2: เนื้อหาของ advice

**User Story:** ในฐานะลูกค้า ฉันอยากรู้ว่าลุคนี้เข้ากับฉันแค่ไหน และควรปรับอะไร

### Acceptance Criteria

2.1 THE SYSTEM SHALL ให้คะแนน `overall`, `body`, `match`, `shoes` เป็นจำนวนเต็ม 1-10 (ปัดและบีบค่าเข้าช่วง; ค่าที่แปลงไม่ได้เป็น `null`)
2.2 IF `overall` เป็น `null` THEN THE SYSTEM SHALL ถือว่า advice ล้มเหลว (Requirement 1.3)
2.3 THE SYSTEM SHALL ใส่ `verdict` (1 ประโยค), `good` (สูงสุด 3 ข้อ), `improve` (สูงสุด 2 ข้อ), `shoesTip`, `better` และ `occasions` (สูงสุด 3 ข้อ) โดยตัดช่องว่างและทิ้งรายการว่าง
2.4 THE SYSTEM SHALL ใช้ prompt ภาษาไทย ระบุชื่อชิ้นที่ลอง (`garmentName` หรือ "ชุดที่ลูกค้าอัปโหลด") และประเภท และสั่งให้ประเมินเฉพาะสิ่งที่เห็นในรูป
2.5 THE SYSTEM SHALL แปลง key จากโมเดลแบบ snake_case (`shoes_tip`, `suggest_reason`) เป็น camelCase ใน `advice` (`shoesTip`, `suggestion.reason`)

## Requirement 3: แนะนำสินค้าที่ยังไม่ได้ใส่

**User Story:** ในฐานะลูกค้า ฉันอยากได้คำแนะนำชิ้นจากร้านที่ช่วยให้ลุคดีขึ้น และไม่ใช่ชิ้นที่ใส่อยู่แล้ว

### Acceptance Criteria

3.1 WHEN สร้าง advice THE SYSTEM SHALL รวบรวม worn items จาก `itemId` ของ job นี้ และไล่ `baseJobId` ย้อนกลับสูงสุด 10 ชั้น
3.2 IF job ก่อนหน้าใน chain อ่านไม่ได้ (หมดอายุ) THEN THE SYSTEM SHALL หยุดไล่และใช้รายการที่มีอยู่
3.3 THE SYSTEM SHALL ส่งรายการสินค้าให้โมเดลเฉพาะชิ้นที่ไม่อยู่ใน worn items เป็นรายการมีเลขลำดับ
3.4 WHEN โมเดลตอบเลขลำดับที่อยู่ในรายการ THE SYSTEM SHALL ใส่ `suggestion: { itemId, name, category, reason }`
3.5 WHEN โมเดลตอบ 0 หรือค่าที่ใช้ไม่ได้ THE SYSTEM SHALL ตั้ง `suggestion: null`
3.6 THE SYSTEM SHALL cache แคตตาล็อกใน worker 5 นาที (300 วินาที)

## Requirement 4: API ส่ง advice

### Acceptance Criteria

4.1 WHEN client เรียก `GET /api/tryon/:id` และ job เป็น `done` THE SYSTEM SHALL ส่ง `adviceStatus` (ค่าเริ่มต้น `pending` ถ้า job ไม่มี field นี้)
4.2 WHEN job มี `advice` และเป็น `done` THE SYSTEM SHALL ส่ง `advice` ใน response
4.3 WHILE job ยังไม่ `done` THE SYSTEM SHALL ไม่ส่ง `adviceStatus` และ `advice`

## Requirement 5: แสดง advice บนหน้าเว็บ

**User Story:** ในฐานะลูกค้า ฉันอยากเห็นคะแนนและคำแนะนำอ่านง่ายใต้รูปผลลัพธ์

### Acceptance Criteria

5.1 WHEN แสดงผลลัพธ์ครั้งแรก THE SYSTEM SHALL แสดงสถานะรอ "กำลังดูลุคนี้ อีกไม่กี่วินาที" พร้อม skeleton
5.2 WHILE `adviceStatus` เป็น `pending` THE SYSTEM SHALL poll ต่อทุก 1500 ms ไม่เกิน 2 นาทีนับจากได้รูป
5.3 IF `adviceStatus` เป็น `failed` หรือเกิน 2 นาที THEN THE SYSTEM SHALL แสดง "ตอนนี้สไตลิสต์ AI ไม่ว่าง แต่รูปลองชุดใช้ได้ตามปกติ"
5.4 WHEN `adviceStatus` เป็น `done` THE SYSTEM SHALL แสดงคะแนน `overall` /10, `verdict`, แถบคะแนน `body` ("เข้ากับตัวคุณ"), `match` ("เข้ากับชิ้นอื่นที่ใส่อยู่"), `shoes` ("รองเท้า") เฉพาะที่ไม่เป็น `null`, รายการ `good`/`improve`, และ `shoesTip`/`better`/`occasions` เมื่อมีค่า
5.5 THE SYSTEM SHALL ให้สีคะแนนตามช่วง: ≥ 8 `good`, ≥ 5 `ok`, น้อยกว่านั้น `low`
5.6 THE SYSTEM SHALL escape ข้อความทุกส่วนของ advice ด้วย `esc()` ก่อนแสดง
5.7 THE SYSTEM SHALL ประกาศการเปลี่ยนแปลงของส่วน advice ให้ screen reader (`aria-live="polite"`) และให้แถบคะแนนมี `aria-label`

## Requirement 6: คะแนนเทียบกับลุคก่อน

**User Story:** ในฐานะลูกค้า ฉันอยากรู้ว่าชิ้นใหม่ทำให้ลุคดีขึ้นหรือแย่ลง

### Acceptance Criteria

6.1 WHEN มีคะแนนของลุคก่อนหน้าใน session (`state.lastScore`) THE SYSTEM SHALL แสดง "ดีขึ้นจากลุคก่อน X → Y" ถ้าเพิ่ม, "ลุคก่อนได้ X ลุคนี้ได้ Y" ถ้าลด, หรือ "เท่ากับลุคก่อน (X)" ถ้าเท่ากัน
6.2 WHEN แสดง advice เสร็จ THE SYSTEM SHALL บันทึก `overall` เป็น `state.lastScore`
6.3 WHEN ผู้ใช้กด "เปลี่ยนรูปคน" THE SYSTEM SHALL ล้าง `state.lastScore`
6.4 WHEN ยังไม่มีลุคก่อนใน session THE SYSTEM SHALL ไม่แสดงข้อความเทียบคะแนน

## Requirement 7: การ์ดชิ้นที่แนะนำ

### Acceptance Criteria

7.1 WHEN `suggestion.itemId` ตรงกับสินค้าที่หน้าเว็บโหลดไว้ THE SYSTEM SHALL แสดงการ์ด "แนะนำจากร้าน" พร้อมรูป ชื่อ เหตุผล และปุ่มลอง
7.2 IF `suggestion` เป็น `null` หรือหาสินค้าไม่เจอใน `state.items` THEN THE SYSTEM SHALL ไม่แสดงการ์ด
7.3 WHEN ผู้ใช้กดปุ่มในการ์ด THE SYSTEM SHALL ลองชิ้นนั้นตามกฎ `layersOn()` (spec `outfit-layering` Requirement 4)

## Requirement 8: Advice ในโหมด local

### Acceptance Criteria

8.1 WHEN mockWorker ตั้ง job เป็น `done` THE SYSTEM SHALL ตั้ง `adviceStatus: "pending"` แล้วรอ 2 วินาทีก่อนใส่ advice ตัวอย่างที่มีข้อความ "(ตัวอย่าง)"
8.2 THE SYSTEM SHALL ให้ mockWorker แนะนำสินค้าชิ้นแรกที่ `id` ไม่ใช่ `itemId` ของ job และ category ต่างจาก job (หรือ `null` ถ้าไม่มี)
