# Design: Virtual Try-On

## ภาพรวม

เว็บ Express บน EC2 รับรูปและสร้าง job เก็บทุกอย่างใน S3 bucket เดียว (lab สร้าง SQS/DynamoDB/IAM ไม่ได้)
worker บนเครื่องที่บ้านต่อออกไป S3 ผ่าน AWS CLI อย่างเดียว ไม่มี inbound port หน้าเว็บ poll สถานะจน job เสร็จ
ในโหมด `local` ใช้ไฟล์ใน `data/` และ `src/mockWorker.js` แทน S3 และ GPU

```mermaid
flowchart LR
  subgraph Browser
    T["tryon.html + js/tryon.js"]
    S["shop.html"]
  end
  subgraph EC2["EC2 t3.small (tryon-web)"]
    API["server.js (Express 5 + multer)"]
    ST["src/store/aws.js"]
  end
  subgraph S3["S3 tryon-images-{AccountId} (private)"]
    IMG["item/ person/ garment/ result/"]
    CAT["catalog/items/{id}.json"]
    JOB["jobs/{id}.json"]
    Q["queue/{ms}-{id}"]
  end
  subgraph Home["Home PC (RTX 5060 Ti)"]
    W["worker/tryon_worker_s3.py"]
    F["FASHN VTON v1.5"]
    O["Ollama qwen3.5:9b"]
  end
  T -- "POST /api/tryon, GET /api/tryon/:id" --> API
  S -- "GET/POST /api/items" --> API
  API --> ST --> S3
  T -- "presigned URL (3600 s)" --> IMG
  W -- "AWS CLI (HTTPS out)" --> S3
  W --> F
  W -- "classify() เมื่อ category=auto" --> O
```

### ลำดับการทำงานของ 1 job

```mermaid
sequenceDiagram
  participant B as Browser
  participant A as server.js
  participant S as S3
  participant W as Worker
  B->>A: POST /api/tryon (person, garment|itemId, category)
  A->>S: put person/{uuid}.{ext}, garment/{uuid}.{ext}
  A->>S: put jobs/{id}.json (pending)
  A->>S: put queue/{ms15}-{id} (ว่าง)
  A-->>B: 202 {id, status: "pending"}
  loop ทุก 1500 ms
    B->>A: GET /api/tryon/:id
  end
  W->>S: list queue/ (oldest), get jobs/{id}.json
  W->>S: put job (processing), rm marker
  W->>W: classify() ถ้า auto, FASHN generate
  W->>S: put result/{id}.jpg, put job (done, resultKey, adviceStatus=pending)
  B->>A: GET /api/tryon/:id
  A-->>B: {status: "done", resultUrl, category, adviceStatus}
```

## API

ทุก error ตอบเป็น `{ "error": "<ข้อความไทย>" }`

### `GET /api/items`
- 200: `[{ id, name, category, price, imageKey, createdAt?, imageUrl }]` (`createdAt` มีเฉพาะ aws store)
- 500: "เกิดข้อผิดพลาดภายในเซิร์ฟเวอร์"

### `POST /api/items` (multipart)
| field | ชนิด | กฎ |
|-------|------|----|
| `image` | file | จำเป็น, `image/jpeg`, `image/png` หรือ `image/webp`, ≤ 8 MB |
| `name` | text | ไม่ว่างหลัง trim (ฟอร์มจำกัด `maxlength="80"` ฝั่ง client) |
| `category` | text | `top` \| `bottom` \| `one-piece` |
| `price` | text | `parseFloat` ได้และ ≥ 0 |

- 201: `{ id, name, category, price, imageKey, createdAt?, imageUrl }`
- 400: ข้อความตาม Requirement 9.2-9.6; 413: ไฟล์เกิน 8 MB

### `POST /api/tryon` (multipart)
| field | กฎ |
|-------|----|
| `person` | file รูปคน (ใช้ `baseJobId` แทนได้ ดู spec `outfit-layering`) |
| `baseJobId` | ใช้เมื่อไม่มี `person` |
| `garment` | file รูปชุด (ถ้ามี จะใช้ก่อน `itemId`) |
| `itemId` | id สินค้าในแคตตาล็อก |
| `category` | `top` \| `bottom` \| `one-piece`; หรือ `auto` เฉพาะเมื่อมีไฟล์ `garment` |

ลำดับตรวจใน `server.js`: person/baseJobId → MIME ของ person → category → garment MIME หรือ item → บันทึกรูป → `createJob`
เมื่อใช้ `itemId` server เขียนทับ `category` ด้วย category ของสินค้า แต่ client ยังต้องส่ง category ที่ถูกต้อง เพราะตรวจ category ก่อนดูสินค้า

- 202: `{ id, status: "pending" }`
- 400: "กรุณาอัปโหลดรูปคน", "รูปคนต้องเป็นไฟล์รูปภาพเท่านั้น (JPEG, PNG, WebP)", "ประเภทเสื้อผ้าไม่ถูกต้อง (top, bottom, one-piece)",
  "รูปเสื้อผ้าต้องเป็นไฟล์รูปภาพเท่านั้น (JPEG, PNG, WebP)", "ไม่พบสินค้าที่เลือก", "กรุณาเลือกชุด (อัปโหลดรูปหรือเลือกจากแคตตาล็อก)"
- 413 / 500 ตาม error handler

### `GET /api/tryon/:id`
- 200: `{ id, status, category, resultUrl?, error?, adviceStatus?, advice? }`
  - `resultUrl` เมื่อ `status=done` และมี `resultKey`
  - `error` เมื่อ `status=failed`
  - `adviceStatus` (default `pending`) และ `advice` เมื่อ `status=done` (ดู spec `ai-stylist`)
- 404: "ไม่พบงานที่ค้นหา"

### `GET /img/:key` (local เท่านั้น)
- ส่งไฟล์จาก `data/uploads/` หรือ `data/results/`; 404 "ไม่พบรูปภาพ" ถ้าไม่พบ (aws store คืน `imagePath() = null` เสมอ)

## Data model

### S3 key layout (aws)
| key | เนื้อหา | lifecycle (`deploy/infra.yaml`) |
|-----|---------|------|
| `item/<uuid>.<ext>` | รูปสินค้า | ถาวร |
| `person/<uuid>.<ext>` | รูปคน | 1 วัน |
| `garment/<uuid>.<ext>` | รูปชุดที่ลูกค้าอัป | 1 วัน |
| `result/<jobId>.jpg` | ผลลัพธ์ (worker เขียน) | 1 วัน |
| `catalog/items/<id>.json` | ข้อมูลสินค้า | ถาวร |
| `jobs/<id>.json` | สถานะ job | 1 วัน |
| `queue/<Date.now() pad 15 หลัก>-<id>` | marker ว่าง | 1 วัน |

โหมด local: รูปเป็น `<uuid>.<ext>` ไม่มี prefix ใน `data/uploads/` (ผลลัพธ์อยู่ `data/results/`), สินค้าใน `data/items.json`, job ใน `data/jobs.json`

### Item JSON
```json
{ "id": "uuid", "name": "string", "category": "top|bottom|one-piece", "price": 0, "imageKey": "item/<uuid>.jpg", "createdAt": 0 }
```
`createdAt` (ms) มีเฉพาะ aws; aws เรียงสินค้าตาม `createdAt` ส่วน local คืนตามลำดับในไฟล์

### Job JSON
| field | ผู้เขียน | ความหมาย |
|-------|---------|---------|
| `id` | store | UUID |
| `status` | store / worker | `pending` → `processing` → `done` \| `failed` |
| `personKey` | server | รูปคน (หรือ `resultKey` ของ base job) |
| `garmentKey` | server | รูปชุดที่อัป หรือ `imageKey` ของสินค้า |
| `category` | server / worker | `top`, `bottom`, `one-piece` หรือ `auto` จนกว่า worker จำแนก |
| `itemId` | server | id สินค้า หรือ `null` ถ้าอัปรูปชุดเอง |
| `garmentName` | server | ชื่อสินค้า หรือ `null` |
| `baseJobId` | server | job ก่อนหน้าสำหรับ layering หรือ `null` |
| `createdAt`, `updatedAt` | store / worker | ms |
| `resultKey` | worker | `result/<id>.jpg` |
| `error` | worker | ข้อความไทยเมื่อ `failed` |
| `adviceStatus`, `advice` | worker | ดู spec `ai-stylist` |

## Components

| ไฟล์ | ฟังก์ชัน / ส่วน | หน้าที่ |
|------|----------------|--------|
| `server.js` | `upload` (multer `memoryStorage`, 8 MB), `ALLOWED_MIMES`, `VALID_CATEGORIES`, `getExt()` | รับไฟล์และตรวจ |
| `server.js` | `GET/POST /api/items`, `POST /api/tryon`, `GET /api/tryon/:id`, `GET /img/:key`, error handler | routes |
| `src/store/index.js` | เลือก `./${STORE || 'local'}` | |
| `src/store/aws.js` | `saveImage`, `imageUrl` (presigned 3600 s), `listItems`/`ensureSeeded`, `getItem`, `addItem`, `createJob`, `getJob`, `updateJob`, `UUID_RE` | S3 store |
| `src/store/local.js` | interface เดียวกัน + `seedIfEmpty`, `imagePath`, `getOldestPendingJob` | file store |
| `src/store/seed.js` | `SAMPLE_ITEMS` (8 ชิ้น), `sampleImage()` | seed |
| `src/mockWorker.js` | `processJob`, `start` (ทุก 2000 ms), `stop` | worker จำลอง |
| `worker/tryon_worker_s3.py` | `main`, `oldest_marker`, `process`, `open_image`, `load_model`, `classify`, `ask_vision`, `save_job`, `aws`, `s3_get`, `s3_put` | worker จริง |
| `public/js/tryon.js` | `checkFile`, `setPersonFile`, `setGarmentFile`, `wireDropzone`, `setMode`, `loadItems`, `selectItem`, `currentGarment`, `renderPicks`, `submit`, `startFitting`, `tick`, `poll`, `stopJob`, `showResult`, ปุ่ม `saveBtn`/`cancelBtn` | หน้าลองชุด |
| `public/js/ui.js` | `esc`, `CATEGORY_LABEL`, `formatPrice`, `initCompare` | helper ร่วม |
| `public/tryon.html` | `viewForm`, `viewFitting`, `viewResult`, `actionbar` | markup 3 view |
| `public/shop.html` | inline script: `loadItems`, submit ของ `addItemForm` | หน้าร้าน |

### ค่าคงที่ที่ใช้จริง
| ค่า | ที่มา |
|-----|------|
| ไฟล์ ≤ 8 MB | `server.js` `limits.fileSize`, `tryon.js` `MAX_BYTES` |
| poll ทุก 1500 ms | `tryon.js` `POLL_MS` |
| timeout รูป 4 นาที | `tryon.js` `TIMEOUT_MS` |
| progress bar `min(0.95, 1 - exp(-s/35))` | `tryon.js` `tick()` |
| ข้อความขั้นตอนที่ 0/8/20/40/90 วินาที | `tryon.js` `STAGES` |
| worker poll ทุก 2 วินาที | `POLL_SECONDS` default 2 |
| AWS CLI timeout 120 วินาที, พักหลัง loop error 10 วินาที | `aws()`, `main()` |
| FASHN `num_timesteps=30`, `seed=42`, `garment_photo_type=model` | `STEPS`, `GARMENT_PHOTO_TYPE` |
| `classify()` timeout 120 วินาที, รูปย่อเหลือ 768 px | `ask_vision()` |
| presigned URL 3600 วินาที | `aws.js` `imageUrl()` |
| lifecycle 1 วัน | `deploy/infra.yaml` |

## Error handling

- Server: ตรวจ input ก่อนเขียน storage, ตอบ 400 ข้อความไทย; multer `LIMIT_FILE_SIZE` → 413; อื่น ๆ → 500 ข้อความกลาง
- Worker: `UserError` (รูป `.svg`, จำแนกชุดไม่ได้) ส่งข้อความจริง; error อื่นใน `process()` → "สร้างภาพไม่สำเร็จ กรุณาลองใหม่อีกครั้ง"
  marker ที่ไม่มี job ถูกลบ; error ใน loop หลักพิมพ์ log แล้วพัก 10 วินาที
- Client: network error ตอน poll ถูกข้ามจนถึง timeout; `failed` และ timeout กลับหน้าฟอร์มพร้อม `pageError`;
  ตอนส่งงาน `Failed to fetch` แปลงเป็น "เชื่อมต่อไม่ได้ ตรวจอินเทอร์เน็ตแล้วลองอีกครั้ง"
- ปุ่ม "ยกเลิก" หยุดแค่ฝั่ง client job ยังทำงานต่อใน worker

## Security

- S3: block public access ทั้งหมด, SSE AES256, เปิดรูปผ่าน presigned URL เท่านั้น
- Credentials: SDK default provider chain (`LabInstanceProfile` บน EC2, `AWS_PROFILE` บนเครื่องบ้าน) ไม่มีคีย์ในโค้ด
- EC2 security group: port 80 จากทุกที่, port 22 เฉพาะ `SshCidr`
- Worker: ไม่มี inbound port, Ollama เรียกที่ localhost
- `getItem`/`getJob` ใน aws store รับเฉพาะ UUID กัน key หลุด prefix; `/img/:key` ใช้ `path.basename`
- Client: ทุกข้อความจาก API ผ่าน `esc()` ก่อนใส่ `innerHTML`
- MIME whitelist ตรวจจาก `mimetype` ที่ multer ได้จาก request (ไม่ได้ตรวจ magic bytes)
- `POST /api/items` ไม่มี authentication ใครเรียกก็เพิ่มสินค้าได้ (สภาพปัจจุบันของโค้ด)
- ความเป็นส่วนตัว: รูปลูกค้าและ job หมดอายุ 1 วันในโหมด aws; โหมด local ไม่ลบอัตโนมัติ

## Testing

- `test/api.test.js` (`node:test`, local mode + mockWorker, ล้าง `data/jobs.json` ก่อนรัน):
  - `items list works`: `GET /api/items` 200, array ≥ 4 ชิ้น
  - `invalid upload rejected`: `POST /api/tryon` ไม่มีรูป → 400 พร้อม `error`
  - `upload -> job pending -> eventually done`: 202 `pending` แล้ว poll ทุก 1 วินาทีสูงสุด 30 ครั้งจนได้ `done` และ `resultUrl`
- ไม่มี automated test สำหรับ `aws.js`, worker Python และหน้าเว็บ ตรวจด้วยมือบน AWS (ดู README)
