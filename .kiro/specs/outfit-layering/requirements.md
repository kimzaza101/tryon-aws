> Spec เขียนย้อนหลังจากโค้ดที่ทำเสร็จแล้ว (2026-11-25)

# Requirements: Outfit Layering (ใส่ชิ้นต่อไปบนลุคล่าสุด)

## บทนำ

หลังได้ผลลองชุดแล้ว ลูกค้าใส่ชิ้นต่อไปบนภาพผลลัพธ์นั้นได้ (เช่น ใส่เสื้อแล้วต่อด้วยกางเกง) โดยส่ง `baseJobId`
แทนรูปคน server ใช้ `resultKey` ของ job ก่อนหน้าเป็นรูปคนของ job ใหม่ ฝั่งหน้าเว็บมีกฎ `layersOn()` ใน
`public/js/tryon.js` ตัดสินว่าชิ้นที่ AI แนะนำควรใส่ทับลุคเดิมหรือใส่แทน

## Glossary

- **Look (ลุค)**: ภาพผลลัพธ์ของ job ที่ `done`
- **Base job**: job ก่อนหน้าที่ใช้เป็นรูปคน อ้างด้วย `baseJobId`
- **Layer (ใส่ทับ)**: ใช้ลุคล่าสุดเป็นรูปคน
- **Replace (ใส่แทน)**: ใช้รูปคน (input) เดียวกับ job ปัจจุบัน

## Requirement 1: ใส่ชิ้นต่อไปบนลุคนี้

**User Story:** ในฐานะลูกค้า ฉันอยากใส่ชิ้นต่อไปบนลุคที่เพิ่งได้ เพื่อจัดชุดทั้งตัวทีละชิ้น

### Acceptance Criteria

1.1 WHEN ผู้ใช้กด "ใส่ชิ้นต่อไปบนลุคนี้" (`layerBtn`) THE SYSTEM SHALL ตั้งรูปคนเป็นลุคล่าสุด `{ kind: 'base', jobId, url: resultUrl }`
1.2 WHEN กด `layerBtn` THE SYSTEM SHALL ล้างสินค้าที่เลือกไว้ กลับไปหน้าฟอร์ม และเลื่อนไปขั้นตอนที่ 2
1.3 WHILE รูปคนเป็นลุคล่าสุด THE SYSTEM SHALL แสดงข้อความ "ใส่ต่อบนลุคล่าสุดของคุณ · แตะรูปถ้าจะเริ่มจากรูปใหม่" และ preview เป็นภาพผลลัพธ์
1.4 WHEN ผู้ใช้เลือกรูปคนใหม่ขณะที่รูปคนเป็นลุคล่าสุด THE SYSTEM SHALL เปลี่ยนกลับเป็นรูปไฟล์ใหม่และซ่อนข้อความใน 1.3
1.5 WHEN ส่งงานด้วยลุคล่าสุด THE SYSTEM SHALL ส่ง field `baseJobId` แทนไฟล์ `person`

## Requirement 2: Server รับ `baseJobId`

**User Story:** ในฐานะระบบ ฉันต้องใช้ภาพผลลัพธ์เดิมเป็นรูปคนโดยไม่ต้องให้ client อัปโหลดซ้ำ

### Acceptance Criteria

2.1 WHEN `POST /api/tryon` ไม่มีไฟล์ `person` แต่มี `baseJobId` THE SYSTEM SHALL อ่าน job นั้นจาก store
2.2 IF base job ไม่พบ หรือ `status` ไม่ใช่ `done` หรือไม่มี `resultKey` THEN THE SYSTEM SHALL ตอบ 400 "ไม่พบลุคก่อนหน้าแล้ว กรุณาอัปโหลดรูปคนใหม่"
2.3 WHEN base job ใช้ได้ THE SYSTEM SHALL ตั้ง `personKey` ของ job ใหม่เป็น `resultKey` ของ base job โดยไม่บันทึกรูปคนใหม่
2.4 WHEN สร้าง job ใหม่จาก base job THE SYSTEM SHALL บันทึก `baseJobId` เป็น id ของ base job (กรณีอื่นเป็น `null`)
2.5 WHEN มีทั้งไฟล์ `person` และ `baseJobId` THE SYSTEM SHALL ใช้ไฟล์ `person` และไม่สนใจ `baseJobId`
2.6 การตรวจ category และชุดของ job ที่ใช้ base job SHALL เหมือน job ปกติ (spec `virtual-tryon` Requirement 4)

## Requirement 3: กฎใส่ทับหรือใส่แทน (`layersOn`)

**User Story:** ในฐานะลูกค้า ฉันอยากให้ระบบรู้ว่าชิ้นใหม่ควรใส่ทับของเดิมหรือแทนที่ เพื่อไม่ให้ใส่ของประเภทเดียวกันซ้อนกัน

### Acceptance Criteria

3.1 THE SYSTEM SHALL ถือว่าชิ้นใหม่ "ใส่ทับ" ลุคเดิมได้ เมื่อ category ของชิ้นปัจจุบันและชิ้นใหม่ต่างกัน และไม่มีชิ้นใดเป็น `one-piece`
3.2 WHEN category เหมือนกัน (เช่น `top` ต่อ `top`) THE SYSTEM SHALL ถือว่าเป็น "ใส่แทน"
3.3 WHEN ชิ้นปัจจุบันหรือชิ้นใหม่เป็น `one-piece` THE SYSTEM SHALL ถือว่าเป็น "ใส่แทน"
3.4 WHEN ชิ้นปัจจุบันถูกส่งเป็น `auto` THE SYSTEM SHALL ใช้ category ที่ worker จำแนกได้ (จาก `GET /api/tryon/:id`) ในการตัดสิน
3.5 กฎนี้ทำงานฝั่ง client เท่านั้น server ไม่ตรวจว่าการ layer ถูกต้องตามกฎหรือไม่

## Requirement 4: ลองชิ้นที่ AI แนะนำตามกฎ

**User Story:** ในฐานะลูกค้า ฉันอยากกดลองชิ้นที่สไตลิสต์ AI แนะนำได้ทันทีในแบบที่ถูกต้อง

### Acceptance Criteria

4.1 WHEN มีชิ้นแนะนำ THE SYSTEM SHALL แสดงปุ่ม "ใส่เพิ่มบนลุคนี้" ถ้า `layersOn()` เป็นจริง ไม่เช่นนั้นแสดง "ลองใส่แทน"
4.2 WHEN ผู้ใช้กดปุ่มชิ้นแนะนำ และ `layersOn()` เป็นจริง THE SYSTEM SHALL ใช้ลุคล่าสุดเป็นรูปคน
4.3 WHEN ผู้ใช้กดปุ่มชิ้นแนะนำ และ `layersOn()` เป็นเท็จ THE SYSTEM SHALL ใช้รูปคน (input) เดียวกับ job ปัจจุบัน
4.4 WHEN กดปุ่มชิ้นแนะนำ THE SYSTEM SHALL เลือกสินค้านั้นในโหมด `catalog` แล้วส่งงานทันทีโดยไม่ต้องกด "ลองชุดเลย"

## Requirement 5: ลองชิ้นอื่นแทน และเปลี่ยนรูปคน

**User Story:** ในฐานะลูกค้า ฉันอยากเปลี่ยนชิ้นที่ลองบนรูปเดิม หรือเริ่มใหม่ด้วยรูปคนอื่น

### Acceptance Criteria

5.1 WHEN ผู้ใช้กด "ลองชิ้นอื่นแทน" (`againBtn`) THE SYSTEM SHALL ตั้งรูปคนเป็น input ของ job ปัจจุบัน (รูปไฟล์เดิม หรือลุคก่อนหน้าถ้า job นี้ใช้ base job) แล้วกลับไปขั้นตอนที่ 2
5.2 WHEN ผู้ใช้กด "เปลี่ยนรูปคน" (`newPersonBtn`) THE SYSTEM SHALL ล้างรูปคน ล้าง `state.lastScore` และกลับไปขั้นตอนที่ 1
5.3 WHILE input แบบไฟล์ยังเป็นรูป "ก่อน" ของ job บนหน้าจอ THE SYSTEM SHALL ไม่ revoke object URL ของรูปนั้น

## Requirement 6: รูป "ก่อน" ของการ layer

### Acceptance Criteria

6.1 WHEN job ที่ใช้ base job เสร็จ THE SYSTEM SHALL แสดงลุคก่อนหน้า (`resultUrl` ของ base job) เป็นรูป "ก่อน" ใน compare slider
6.2 WHILE รอผล THE SYSTEM SHALL แสดงลุคก่อนหน้าเป็นรูปคนในห้องลองชุด

## Requirement 7: อายุของลุคและการไล่ย้อน

### Acceptance Criteria

7.1 THE SYSTEM SHALL เก็บ `baseJobId` ใน job JSON เพื่อให้ไล่ย้อนชั้นของลุคได้ (ใช้ใน spec `ai-stylist`)
7.2 IF base job หรือ `result/` ของมันหมดอายุตาม lifecycle 1 วัน THEN การ layer ต่อ SHALL ล้มเหลวด้วยข้อความใน 2.2 (job หาย) หรือ worker ตั้ง `failed` (รูปหาย)
