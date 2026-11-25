# Design: AI Stylist

## ภาพรวม

Advice เป็นขั้นที่สองของ `process()` ใน `worker/tryon_worker_s3.py` ทำหลังจากบันทึกรูปผลลัพธ์และ `status: "done"` แล้ว
จึงไม่ทำให้รูปช้าลงหรือล้ม server แค่ส่ง `adviceStatus` / `advice` ที่ worker เขียนไว้ใน job JSON ส่วนหน้าเว็บ poll ต่อหลังได้รูป
AI รันบนเครื่องบ้านทั้งหมด (Bedrock ใช้ไม่ได้ใน lab) ผ่าน Ollama ที่ `OLLAMA_URL` (ค่าเริ่มต้น `http://localhost:11434`)

```mermaid
sequenceDiagram
  participant W as Worker process()
  participant S3 as S3
  participant O as Ollama (ADVICE_MODEL)
  participant A as server.js
  participant B as Browser poll()
  W->>S3: put job (done, resultKey, adviceStatus=pending)
  B->>A: GET /api/tryon/:id
  A-->>B: status=done, resultUrl, adviceStatus=pending
  Note over B: showResult() + renderAdvice('pending')
  W->>S3: worn_item_ids(): get jobs/{baseJobId}.json (สูงสุด 10 ชั้น)
  W->>S3: catalog(): list + get catalog/items/*.json (cache 300 s)
  W->>O: POST /api/chat (format=json, prompt ไทย, รูปผลลัพธ์)
  O-->>W: JSON scores + ข้อความ + suggest
  W->>S3: put job (adviceStatus=done, advice) หรือ (adviceStatus=failed)
  B->>A: GET /api/tryon/:id
  A-->>B: adviceStatus=done, advice
  Note over B: renderAdvice('done', advice) + delta จาก state.lastScore
```

## การเรียกโมเดล (`ask_vision`)

`POST {OLLAMA_URL}/api/chat` body:
```json
{
  "model": "qwen3.5:9b",
  "stream": false,
  "think": false,
  "format": "json",
  "keep_alive": "30m",
  "options": { "temperature": 0.2, "num_ctx": 4096 },
  "messages": [{ "role": "user", "content": "<prompt>", "images": ["<base64 JPEG ≤768px, quality 88>"] }]
}
```
- timeout ของ `advise()` = 180 วินาที (ค่าเริ่มต้นของ `ask_vision`)
- ผลคือ `json.loads(r.json()['message']['content'])`

### คำตอบที่ prompt ขอจากโมเดล (snake_case)
```json
{ "overall": 1, "body": 1, "match": 1, "shoes": 1,
  "verdict": "", "good": [], "improve": [], "shoes_tip": "", "better": "", "occasions": [],
  "suggest": 0, "suggest_reason": "" }
```

## Data model

### `job.advice` (camelCase หลังแปลงใน `advise()`)
| field | ชนิด | การแปลง |
|-------|------|--------|
| `scores.overall` / `body` / `match` / `shoes` | int 1-10 หรือ `null` | `clamp()` ปัดและบีบช่วง; `overall` เป็น `null` → `ValueError` |
| `verdict` | string | `str().strip()` |
| `good` | string[] ≤ 3 | `strings(v, 3)` |
| `improve` | string[] ≤ 2 | `strings(v, 2)` |
| `shoesTip` | string | จาก `shoes_tip` |
| `better` | string | |
| `occasions` | string[] ≤ 3 | `strings(v, 3)` |
| `suggestion` | object หรือ `null` | `{ itemId, name, category, reason }` จาก `suggest` (เลข 1..n) และ `suggest_reason` |

### Job fields ที่เกี่ยวข้อง
| field | ค่า |
|-------|-----|
| `adviceStatus` | `pending` (ตอน `done`) → `done` \| `failed` |
| `advice` | object ด้านบน มีเมื่อ `adviceStatus=done` |
| `itemId`, `baseJobId` | ใช้ใน `worn_item_ids()` |
| `garmentName`, `category` | ใส่ใน prompt |

### `GET /api/tryon/:id` (ส่วน advice)
```json
{ "id": "...", "status": "done", "category": "top", "resultUrl": "...", "adviceStatus": "done", "advice": { "...": "..." } }
```
`adviceStatus` และ `advice` ส่งเฉพาะเมื่อ `status === 'done'`; ถ้า job ไม่มี `adviceStatus` server ตอบ `pending`

## Components

| ไฟล์ | ฟังก์ชัน | หน้าที่ |
|------|---------|--------|
| `worker/tryon_worker_s3.py` | `process()` (ส่วนหลัง `done`) | เรียก `advise()` และบันทึก `adviceStatus` |
| | `advise(result, job)` | สร้าง prompt, เรียกโมเดล, ตรวจและแปลงผล |
| | `worn_item_ids(job)` | `{job.itemId}` + `itemId` ของ chain `baseJobId` (≤ 10 ชั้น), ทิ้ง `None` |
| | `catalog()` | อ่าน `catalog/items/` ผ่าน AWS CLI, cache 300 วินาทีใน `_catalog` |
| | `ask_vision(prompt, img, timeout=180)` | เรียก Ollama |
| | `clamp()`, `strings()` | ทำความสะอาดค่า |
| | `OLLAMA`, `ADVICE_MODEL`, `CATEGORY_TH` | config / ชื่อประเภทภาษาไทยใน prompt |
| `server.js` | `GET /api/tryon/:id` | ส่ง `adviceStatus`, `advice` |
| `src/mockWorker.js` | `processJob()` | advice ตัวอย่างในโหมด local |
| `public/js/tryon.js` | `poll()` | poll ต่อหลังได้รูป, `ADVICE_TIMEOUT_MS` 2 นาทีนับจาก `job.resultAt` |
| | `renderAdvice(status, a)` | render pending / failed / done, delta, การ์ดแนะนำ |
| | `scoreTone(n)`, `SCORE_PARTS` | สีและป้ายคะแนน |
| | `trySuggestion(item)` | ลองชิ้นแนะนำ (spec `outfit-layering`) |
| | `state.lastScore`, `newPersonBtn` | เก็บ/ล้างคะแนนลุคก่อน |
| `public/tryon.html` | `#advice` (`aria-live="polite"`), `#adviceBody` | markup |

## Error handling

- ทุก exception ใน `advise()` ถูกจับใน `process()` (`except Exception  # noqa: BLE001`) → `adviceStatus='failed'` job ยัง `done`
- `worn_item_ids()`: อ่าน job ก่อนหน้าไม่ได้ (`RuntimeError`) → หยุดไล่
- `pick` นอกช่วง 0..len(items) ถูกบีบด้วย `clamp(v, 0, len(items))`; ค่าที่แปลงไม่ได้เป็น `None` → ไม่มี `suggestion`
- Client: `adviceStatus='failed'` หรือเกิน 2 นาที → ข้อความ "ตอนนี้สไตลิสต์ AI ไม่ว่าง แต่รูปลองชุดใช้ได้ตามปกติ"
- Client แสดงการ์ดแนะนำเฉพาะเมื่อพบ `suggestion.itemId` ใน `state.items` ที่โหลดตอนเปิดหน้า

## Security

- Ollama เรียกที่ localhost ของเครื่อง worker ไม่มี port เปิดออกนอก
- ผลจากโมเดลเป็น untrusted text: ทุกฟิลด์ผ่าน `esc()` ก่อนใส่ `innerHTML`; ค่าตัวเลขผ่าน `clamp()` ก่อนบันทึก
- `suggestion` อ้างได้เฉพาะสินค้าจากรายการที่ worker ส่งให้โมเดล (เลือกด้วยเลขลำดับ ไม่ใช่ id ที่โมเดลพิมพ์เอง)
- Advice อยู่ใน `jobs/<id>.json` จึงหมดอายุตาม lifecycle 1 วัน

## Testing

- `test/api.test.js` ไม่ตรวจ `adviceStatus` / `advice` (ตรวจแค่ `done` + `resultUrl`)
- โหมด local: mockWorker ใส่ advice ตัวอย่างหลังรูป 2 วินาที ใช้ตรวจ UI `renderAdvice()` ด้วยมือ
- โหมด aws: ตรวจด้วยมือว่าปิด Ollama แล้วรูปยังขึ้นและข้อความ "สไตลิสต์ AI ไม่ว่าง" แสดง; ลอง layer แล้วชิ้นแนะนำไม่ซ้ำชิ้นที่ใส่อยู่
