# Design: Outfit Layering

## ภาพรวม

Layering ไม่มี endpoint ใหม่ ใช้ `POST /api/tryon` เดิมโดยส่ง `baseJobId` แทนไฟล์ `person`
server แปลง `baseJobId` เป็น `personKey = baseJob.resultKey` แล้วสร้าง job ตามปกติ worker จึงไม่ต้องรู้ว่าเป็นการ layer
(ยกเว้นตอนหาชิ้นที่ใส่อยู่ใน `worn_item_ids()` ของ spec `ai-stylist`) การตัดสินใส่ทับหรือใส่แทนอยู่ใน client

```mermaid
flowchart TD
  R["ผลลัพธ์ job A (done, resultKey)"] --> L{"ผู้ใช้เลือก"}
  L -- "layerBtn: ใส่ชิ้นต่อไปบนลุคนี้" --> B["input = latestLook(A) kind=base"]
  L -- "againBtn: ลองชิ้นอื่นแทน" --> I["input = A.input (ไฟล์เดิม หรือ base เดิม)"]
  L -- "suggestBtn" --> D{"layersOn(A.garment.category, item.category)"}
  D -- true --> B
  D -- false --> I
  L -- "newPersonBtn" --> N["input = null, lastScore = null"]
  B --> P["POST /api/tryon baseJobId=A.id"]
  I --> Q["POST /api/tryon person=file หรือ baseJobId เดิม"]
  P --> S["server.js: getJob(A) ตรวจ done + resultKey"]
  S --> J["createJob personKey=A.resultKey, baseJobId=A.id"]
```

## กฎ `layersOn(currentCategory, nextCategory)`

```js
currentCategory !== nextCategory && currentCategory !== 'one-piece' && nextCategory !== 'one-piece'
```

| ปัจจุบัน \ ถัดไป | `top` | `bottom` | `one-piece` |
|------------------|-------|----------|-------------|
| `top` | แทน | ทับ | แทน |
| `bottom` | ทับ | แทน | แทน |
| `one-piece` | แทน | แทน | แทน |

`currentCategory` มาจาก `job.garment.category` ซึ่ง `poll()` อัปเดตจาก `data.category` เมื่อ job `done`
ดังนั้นชุดที่ส่งเป็น `auto` ใช้ category ที่ worker จำแนกแล้ว

ที่ใช้ `layersOn()`:
- `renderAdvice()`: เลือกข้อความปุ่ม `suggestBtn` ("ใส่เพิ่มบนลุคนี้" / "ลองใส่แทน")
- `trySuggestion(item)`: เลือก input ระหว่าง `latestLook(job)` กับ `job.input`

ปุ่ม `layerBtn` ไม่เรียก `layersOn()` ผู้ใช้เลือกใส่ทับเองโดยตรง

## API

### `POST /api/tryon` (ส่วนที่เกี่ยวกับ layering)
| field | ค่า |
|-------|-----|
| `baseJobId` | id ของ job ที่ `done` ใช้เมื่อไม่มีไฟล์ `person` |
| `category`, `itemId` / `garment` | เหมือน job ปกติ |

ลำดับใน `server.js`:
1. ถ้าไม่มี `person` และมี `baseJobId` → `store.getJob(baseJobId)`
2. ถ้า `!baseJob || baseJob.status !== 'done' || !baseJob.resultKey` → 400 "ไม่พบลุคก่อนหน้าแล้ว กรุณาอัปโหลดรูปคนใหม่"
3. ตรวจ category และชุดตามปกติ
4. `personKey = baseJob.resultKey` (ไม่เรียก `saveImage('person')`)
5. `createJob({ ..., baseJobId: baseJob.id })`

ในโหมด aws `getJob()` คืน `null` ถ้า `baseJobId` ไม่ใช่ UUID จึงตกข้อ 2

## Data model

Job ใหม่ที่ layer บน job A:
```json
{
  "id": "B",
  "status": "pending",
  "personKey": "result/A.jpg",
  "garmentKey": "item/<uuid>.jpg",
  "category": "bottom",
  "itemId": "<item id>",
  "garmentName": "<ชื่อสินค้า>",
  "baseJobId": "A",
  "createdAt": 0,
  "updatedAt": 0
}
```
- ลุคที่ layer หลายชั้นเป็น chain ผ่าน `baseJobId` (C → B → A)
- โหมด local: `personKey` เป็น key ของไฟล์ใน `data/results/` (mockWorker หาเจอผ่าน `imagePath()`)
- อายุ: `jobs/` และ `result/` หมดอายุ 1 วัน หลังจากนั้นลุคเดิมใช้ต่อไม่ได้

### Client state (`public/js/tryon.js`)
| field | ความหมาย |
|-------|---------|
| `state.input` | `{ kind: 'file', file, url }` หรือ `{ kind: 'base', jobId, url }` |
| `state.job.input` | input ที่ใช้กับ job บนหน้าจอ (ใช้เป็นรูป "ก่อน") |
| `state.job.garment.category` | category ของชิ้นปัจจุบัน (หลังจำแนก) |
| `state.job.resultUrl` | presigned URL ของลุคล่าสุด ใช้เป็น `url` ของ `latestLook()` |

## Components

| ไฟล์ | ฟังก์ชัน | หน้าที่ |
|------|---------|--------|
| `server.js` | `POST /api/tryon` (ส่วน `baseJob`) | ตรวจและแปลง `baseJobId` |
| `src/store/aws.js`, `src/store/local.js` | `getJob`, `createJob` | อ่าน base job, เก็บ `baseJobId` |
| `public/js/tryon.js` | `layersOn`, `latestLook`, `trySuggestion` | กฎและการเลือก input |
| `public/js/tryon.js` | `setInput`, `isInUse` | ตั้ง input, แสดง `baseNote`, revoke URL อย่างปลอดภัย |
| `public/js/tryon.js` | `submit` | ส่ง `baseJobId` หรือ `person` |
| `public/js/tryon.js` | handler ของ `layerBtn`, `againBtn`, `newPersonBtn` | ปุ่มหลังผลลัพธ์ |
| `public/tryon.html` | `#baseNote`, `.result-actions` | markup |

## Error handling

- Base job หาย/ยังไม่เสร็จ/ไม่มีผลลัพธ์ → 400 ข้อความในข้อ 2 แสดงเป็น `pageError` บนหน้าฟอร์ม
- รูป `result/` ของ base job หายแต่ job ยังอยู่ → worker `s3_get` ล้มเหลว → `failed` "สร้างภาพไม่สำเร็จ กรุณาลองใหม่อีกครั้ง"
- `latestLook().url` เป็น presigned URL อายุ 3600 วินาที ถ้าเปิดหน้าทิ้งไว้นานกว่านั้น preview ของลุคอาจโหลดไม่ขึ้น
  (โค้ดไม่ได้จัดการกรณีนี้แยก)

## Security

- `baseJobId` มาจาก client: aws store รับเฉพาะ UUID และ server ใช้แค่ `resultKey` ที่อ่านจาก job จริง ไม่รับ key จาก client
- ไม่มีการผูก job กับผู้ใช้ ใครรู้ `baseJobId` ก็ใช้ลุคนั้นต่อได้ (job id เป็น UUID สุ่ม)

## Testing

- ไม่มี automated test สำหรับ `baseJobId` หรือ `layersOn()` ใน `test/api.test.js`
- ตรวจด้วยมือ: ลองเสื้อ → "ใส่ชิ้นต่อไปบนลุคนี้" → เลือกกางเกง → ผลลัพธ์มีทั้งสองชิ้น และรูป "ก่อน" เป็นลุคแรก;
  ส่ง `baseJobId` ที่ไม่มีอยู่ → 400
