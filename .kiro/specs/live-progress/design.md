# Design: Live fitting-room progress + UX/UI upgrade

> Spec phase 2 (design) · อ้างอิง `requirements.md` (ฉบับปรับตาม "การตัดสินใจหลังรีวิว (phase 2)")
> เอกสารนี้อธิบายเฉพาะสิ่งที่ต่อยอดจากโค้ดที่มีอยู่จริง ทุกจุดอ้างไฟล์และชื่อฟังก์ชันที่อ่านแล้ว ยังไม่มีการแก้โค้ดใน phase นี้

## สารบัญ

1. ภาพรวมและเป้าหมาย
2. สถาปัตยกรรม
3. Data model
4. Worker design (`worker/tryon_worker_s3.py`)
5. API และ store design (`server.js`, `src/store/*.js`)
6. Front-end Part A: ห้องลองชุด (`public/js/tryon.js`, `public/tryon.html`)
7. Front-end Part B: UX/UI (R8-R15)
8. Local mode (`src/mockWorker.js`)
9. Error handling
10. Security
11. Performance
12. Testing strategy
13. ข้อจำกัดที่ยอมรับและลำดับการ deploy

---

## 1. ภาพรวมและเป้าหมาย

### 1.1 ปัญหาเดิม

- `tick()` ใน `public/js/tryon.js` เดาความคืบหน้าจากเวลา: ข้อความจาก `STAGES` และ bar จาก `1 - exp(-s/35)` (สูงสุด 0.95)
- `process()` ใน `worker/tryon_worker_s3.py` เขียน job แค่ 4 จังหวะ: `processing`, `category` หลัง `classify()`, `done`/`failed`, advice
- ลูกค้าไม่รู้ว่างานรอคิว กำลังทำ หรือ worker ที่บ้านปิดอยู่ และ timeout 4 นาทีนับจากตอนส่งงาน ทำให้งานที่รอคิวนานถูกตัดทิ้ง
- ปุ่ม "ยกเลิก" (`#cancelBtn`) หยุดแค่ฝั่งหน้าเว็บ งานยังกินคิวและ GPU

### 1.2 เป้าหมาย

| # | เป้าหมาย | วัดผลด้วย |
|---|----------|-----------|
| G1 | หน้าเว็บแสดงคิว, stage และ step จริงจาก worker | R1, R3, R5 |
| G2 | การรายงาน progress ไม่ทำให้สร้างภาพช้าลงเกิน 5% | R2.5 (log `done {id} in Xs`) |
| G3 | ลูกค้ารู้ทันทีเมื่อ worker ออฟไลน์ ไม่รับงาน หรือค้าง | R4, R6 |
| G4 | timeout ที่ยุติธรรม (แยกรอคิว 10 นาที / สร้างภาพ 4 นาที) และยกเลิกงานได้จริง | R7, R16 |
| G5 | ผู้ใช้ครั้งแรกบนมือถือทำครบได้โดยไม่สับสน และกู้คืนจาก error ได้ในแตะเดียว | R8-R15 |
| G6 | ทำงานได้ในข้อจำกัด AWS Academy: ใช้ S3 bucket เดิมเท่านั้น ไม่มี SQS/DynamoDB/IAM ใหม่ | ทุกข้อ |

### 1.3 สิ่งที่ไม่ทำ (non-goals)

- ไม่รองรับหลาย worker (shortcut เดิมใน `src/store/aws.js`: S3 ไม่มี atomic claim)
- ไม่หยุด diffusion loop กลางทางเมื่อถูกยกเลิกหลังเริ่ม generate แล้ว (ดู §4.6 และ §13)
- ไม่ resume ห้องลองชุดหลังรีเฟรชหน้า
- ไม่แก้ `public/index.html` นอกจาก Requirement 8 (การตัดสินใจข้อ 11)
- ไม่แก้ไฟล์ใน package `fashn_vton` (การตัดสินใจข้อ 1)

### 1.4 ตาราง Requirement → design section

| Requirement | หัวข้อ | Section |
|-------------|--------|---------|
| R1 Worker รายงาน stage และ step จริง | stage list, tqdm wrapper, `startedAt` | §3.1, §4.1, §4.2 |
| R2 การเขียน progress ไม่ทำให้ช้า | background writer, latest-value, close ก่อนเขียนสถานะสุดท้าย | §4.3, §11 |
| R3 API ส่ง progress และลำดับคิว | response ใหม่ของ `GET /api/tryon/:id`, การนับคิว + cache | §5.1, §5.2, §5.3 |
| R4 worker ออนไลน์หรือไม่ | heartbeat thread, `status/worker.json`, `workerOnline` | §3.2, §4.4, §5.2 |
| R5 ห้องลองชุดแสดงความคืบหน้าตามจริง | fitting states, bar, ETA, aria | §6.1-§6.4 |
| R6 ออฟไลน์ / ไม่รับงาน / ค้าง / old worker | ข้อความเตือนและ fallback | §6.5 |
| R7 polling, timeout, ยกเลิก | timeout 2 แบบ, cancel best effort | §6.6 |
| R16 ยกเลิกฝั่ง server | `POST /api/tryon/:id/cancel`, worker ข้ามงาน | §4.6, §5.4 |
| R8 สถานะโหลด/ว่าง/ผิดพลาดของรายการชุด | `fetchItems()`, skeleton, retry | §7.1 |
| R9 คำแนะนำรูป | `<details>` + SVG icons | §7.2 |
| R10 ขั้นตอนและสิ่งที่ยังขาด | `.step.is-done`, `#submitHint` | §7.3 |
| R11 กู้คืนจาก error | `errorCode` → recovery action | §7.4 |
| R12 Focus และ label | focus map, `aria-valuetext` | §7.5 |
| R13 หน้าผลลัพธ์ | placeholder, reload URL, save status | §7.6 |
| R14 ปุ่ม layering | hints, ล้างชุด, ใส่ทับ/ใส่แทน | §7.7 |
| R15 ฟอร์มร้านค้า | ตรวจไฟล์, error รายช่อง, ตัวนับ | §7.8 |
| R1.5, R4.2, R16.7 (local mode) | `src/mockWorker.js` จำลอง progress, heartbeat, cancel | §8 |
| R3.6, R4.5, R11.6 | ความปลอดภัย | §10 |

---

## 2. สถาปัตยกรรม

> สัญลักษณ์: ใน design นี้เขียนตัวแปรใน key เป็น `{id}`, `{ms15}` (แทน `<id>`, `<ms 15 หลัก>` ใน steering) เพื่อให้ mermaid แสดงผลได้

### 2.1 Component diagram

ไม่มี component ใหม่ มีแค่ key ใหม่ 1 ตัวใน bucket เดิม (`status/worker.json`), endpoint ใหม่ 1 ตัว และ thread เพิ่ม 2 ตัวใน worker

```mermaid
flowchart LR
  subgraph Browser["Browser (มือถือ / desktop)"]
    TJ["public/js/tryon.js<br/>poll ทุก 1.5 s"]
    UI["public/js/ui.js<br/>esc, fetchItems, initCompare"]
  end

  subgraph EC2["EC2 t3.small (stack tryon-web)"]
    SRV["server.js (Express 5)<br/>GET /api/tryon/:id<br/>POST /api/tryon/:id/cancel"]
    ST["src/store/aws.js<br/>cache คิว + heartbeat 5 s"]
  end

  subgraph S3["S3 bucket tryon-images-{AccountId} (private)"]
    JOBS["jobs/{id}.json<br/>+ progress, startedAt, errorCode"]
    QUEUE["queue/{ms15}-{id}<br/>marker ว่าง"]
    HB["status/worker.json<br/>heartbeat (ใหม่)"]
    IMG["person/ garment/ result/ item/"]
  end

  subgraph Home["เครื่องบ้าน (ไม่มี inbound port)"]
    W["tryon_worker_s3.py<br/>main thread"]
    PW["ProgressWriter thread"]
    HT["Heartbeat thread"]
    F["FASHN VTON v1.5<br/>fashn_vton.pipeline.tqdm ถูกแทน"]
    O["Ollama localhost:11434<br/>qwen3.5:9b"]
  end

  TJ -- "HTTPS fetch" --> SRV
  SRV --> ST
  ST -- "AWS SDK v3 (LabInstanceProfile)" --> JOBS
  ST -- "ListObjectsV2 / DeleteObject" --> QUEUE
  ST -- "GetObject" --> HB
  ST -- "presigned URL 3600 s" --> IMG
  W -- "AWS CLI (HTTPS ออกอย่างเดียว)" --> QUEUE
  W --> JOBS
  PW -- "AWS CLI s3 cp" --> JOBS
  HT -- "AWS CLI s3 cp" --> HB
  W --> F
  W -- "classify / advise" --> O
```

### 2.2 Sequence: งาน 1 งานตั้งแต่อัปโหลดจนได้ผล

```mermaid
sequenceDiagram
  autonumber
  participant B as Browser (tryon.js)
  participant S as EC2 server.js + aws.js
  participant S3 as S3 bucket
  participant W as Worker main thread
  participant PW as ProgressWriter thread
  participant HB as Heartbeat thread
  participant F as FASHN pipeline

  loop ทุก 30 s (และทันทีที่ busy เปลี่ยน)
    HB->>S3: put status/worker.json {updatedAt, busy}
  end

  B->>S: POST /api/tryon (person, itemId|garment, category)
  S->>S3: put person/{uuid}.jpg, put jobs/{id}.json {status: pending}
  S->>S3: put queue/{ms15}-{id} (job ก่อน marker)
  S-->>B: 202 {id, status: pending}

  loop poll ทุก 1.5 s
    B->>S: GET /api/tryon/:id
    S->>S3: get jobs/{id}.json
    S->>S3: list queue/ + get status/worker.json (cache 5 s)
    S-->>B: {status: pending, queuePosition, workerOnline}
  end

  W->>S3: list queue/ (oldest marker)
  W->>S3: get jobs/{id}.json
  Note over W: ถ้า status = cancelled → rm marker, ข้าม (R16.3)
  W->>S3: put jobs/{id}.json {status: processing, startedAt, progress: loading}
  W->>S3: rm queue/{ms15}-{id}
  W->>HB: set_busy(true) → เขียน heartbeat ทันที
  W->>S3: get person/…, garment/… (open_image)
  opt category = auto
    W->>PW: set(classifying)
    W->>W: classify() ผ่าน Ollama
  end
  W->>PW: set(preparing) + เริ่ม cancel probe (อ่าน job อีกครั้ง)
  PW-->>S3: put jobs/{id}.json (stage เปลี่ยน → เขียนทันที)
  W->>F: pipe(person, garment, …)
  F->>F: DWPose + human parsing (stage preparing)
  F->>W: tqdm wrapper รับ iterable → total = len(list(iterable))
  Note over W: step 0: ตรวจผล cancel probe ถ้า cancelled → หยุด (R16.4)
  loop ทุก step ของ diffusion loop
    F->>PW: set(generating, step, total) (ไม่ block)
    PW-->>S3: put jobs/{id}.json อย่างมาก 1 ครั้ง / 3 s (ค่าล่าสุดเท่านั้น)
  end
  B->>S: GET /api/tryon/:id
  S-->>B: {status: processing, progress: {stage, step, total, ageMs}, workerOnline}
  W->>PW: set(uploading)
  W->>S3: put result/{id}.jpg
  W->>PW: close() (ทิ้งค่าค้าง, รอ write ที่กำลังส่งจบ)
  W->>S3: put jobs/{id}.json {status: done, resultKey, adviceStatus: pending, progress: advice}
  B->>S: GET /api/tryon/:id
  S-->>B: {status: done, resultUrl (presigned), adviceStatus: pending}
  W->>W: advise() ผ่าน Ollama
  W->>S3: put jobs/{id}.json {adviceStatus: done, advice}
  W->>HB: set_busy(false)
  B->>S: GET /api/tryon/:id
  S-->>B: {status: done, adviceStatus: done, advice}
```

ข้อสังเกตจากลำดับนี้:

- การเขียนที่ main thread ทำเองแบบ sync มีเท่าเดิม (`processing`, `done`/`failed`, advice) ส่วน progress ระหว่างทางไปอยู่ใน `ProgressWriter`
- การเขียน `category` หลัง `classify()` ซึ่งเดิมเป็น `save_job(job, category=...)` แบบ sync ย้ายไปรวมกับการเขียน stage `preparing`
  ของ `ProgressWriter` เพื่อไม่ให้มี 2 thread เขียน `jobs/{id}.json` พร้อมกันด้วยข้อมูลคนละชุด (ดู §4.3)

---

## 3. Data model

### 3.1 Job record (เพิ่ม field)

Field เดิมทั้งหมดคงชื่อและความหมายเดิม (`personKey`, `garmentKey`, `category`, `itemId`, `garmentName`, `baseJobId`,
`resultKey`, `status`, `error`, `adviceStatus`, `advice`, `createdAt`, `updatedAt`) field ใหม่เป็น optional ทั้งหมด
job เก่าที่ไม่มี field ใหม่จึงยังอ่านได้

| Field | Type | เขียนโดย | ความหมาย |
|-------|------|----------|----------|
| `status` | เพิ่มค่า `'cancelled'` | server (`cancelJob`) | ลูกค้ายกเลิก (R16) |
| `startedAt` | number (ms) | worker ตอนตั้ง `processing` | เวลาที่ worker เริ่มงาน (R1.9) ใช้แสดงผลและ debug, หน้าเว็บไม่ใช้จับเวลา (R7.8) |
| `progress` | object \| ไม่มี | worker / mockWorker | `{ stage, step, total, updatedAt }` ดูด้านล่าง |
| `errorCode` | string \| ไม่มี | worker / mockWorker เมื่อ `failed` | code ให้หน้าเว็บเลือกวิธีกู้คืน (R3.9, R11) |
| `cancelledAt` | number (ms) \| ไม่มี | server | เวลาที่ยกเลิก (R16.1) |

`progress`:

| Field | Type | ค่า |
|-------|------|-----|
| `stage` | string | `loading` \| `classifying` \| `preparing` \| `generating` \| `uploading` \| `advice` |
| `step` | number \| null | step ที่เสร็จแล้ว `0..total` เฉพาะ `generating`; `uploading` ตั้งเป็น `total`; stage อื่นเป็น `null` |
| `total` | number \| null | `len(list(iterable))` ที่ตัวห่อ `tqdm` ได้รับ (R1.2) ตั้งครั้งแรกที่เข้า `generating` |
| `updatedAt` | number (ms) | เวลาที่ worker สร้างค่านี้ (นาฬิกาเครื่อง worker) |

ตัวอย่าง job ระหว่างสร้างภาพ:

```json
{
  "id": "6f1c2d3e-0000-4000-8000-000000000001",
  "status": "processing",
  "personKey": "person/1b2c….jpg",
  "garmentKey": "item/9a8b….jpg",
  "category": "top",
  "itemId": "0d4e…",
  "garmentName": "เสื้อเชิ้ตขาว",
  "baseJobId": null,
  "createdAt": 1795600000000,
  "updatedAt": 1795600031000,
  "startedAt": 1795600012000,
  "progress": { "stage": "generating", "step": 12, "total": 30, "updatedAt": 1795600031000 }
}
```

`errorCode` ที่กำหนด (ค่าอื่นในอนาคตหน้าเว็บต้องถือเป็น "ไม่รู้จัก" → ปุ่มลองอีกครั้ง):

| `errorCode` | ที่มา | `error` (ข้อความไทยเดิม) |
|-------------|-------|---------------------------|
| `classify_failed` | `classify()` ได้ประเภทที่ไม่อยู่ใน `CATEGORY` | "ระบบดูประเภทชุดไม่ออก กรุณาเลือกเองว่าเป็นเสื้อ กางเกง/กระโปรง หรือชุดเดรส" |
| `sample_image` | `open_image()` เจอ key ที่ลงท้าย `.svg` | "ชุดนี้ยังเป็นรูปตัวอย่าง ลองชุดด้วย AI ไม่ได้ กรุณาเลือกชุดที่มีรูปจริง" |
| `generate_failed` | exception อื่นทั้งหมดใน `process()` (รวมโหลดรูปจาก S3 ไม่ได้) และ mockWorker หาไฟล์รูปคนไม่เจอ | "สร้างภาพไม่สำเร็จ กรุณาลองใหม่อีกครั้ง" (mock: "ไม่พบรูปคน") |
| `base_expired` | **ไม่ใช่ job**: response `400` ของ `POST /api/tryon` เมื่อ `baseJobId` ใช้ไม่ได้ | "ไม่พบลุคก่อนหน้าแล้ว กรุณาอัปโหลดรูปคนใหม่" |

`base_expired` อยู่ในตารางนี้เพราะหน้าเว็บใช้ตารางเดียวกันเลือกวิธีกู้คืน (R11.3) ส่วน error อื่นของ API ยังเป็น `{ error }` ตาม convention เดิม
การเพิ่ม `errorCode` ลงใน body `400` นี้ไม่ทำให้ client เดิมพัง เพราะ client เดิมอ่านแค่ `error`

### 3.2 Heartbeat: `status/worker.json`

Object เดียวที่ worker เขียนทับทุกครั้ง (การตัดสินใจข้อ 5):

```json
{ "updatedAt": 1795600030000, "busy": true, "startedAt": 1795590000000, "steps": 30 }
```

| Field | ความหมาย |
|-------|----------|
| `updatedAt` | เวลาที่เขียน heartbeat (ms) ใช้ตัดสิน online/offline |
| `busy` | worker กำลังทำงานอยู่ (ตั้งแต่ตั้ง `processing` จนจบ advice) ใช้นับใน queue position (R3.3) |
| `startedAt` | เวลาที่ process worker เริ่ม (debug เท่านั้น) |
| `steps` | ค่า `STEPS` ที่ worker ใช้ (debug เท่านั้น ไม่ใช้เป็น `total`) |

- **ไม่อยู่ใต้ `queue/`** เพราะ `oldest_marker()` ใน worker list `queue/` แล้วถือว่า key แรกเป็น marker (`process()` ตัด 36 ตัวท้ายเป็น job id)
- ไม่ต้องเพิ่ม lifecycle rule ใน `deploy/infra.yaml`: เป็น object เดียว ไม่สะสม และไม่มีข้อมูลส่วนตัว
- server ส่งให้ client แค่ `workerOnline` (boolean หรือ `null`) ไม่ส่ง object นี้ตรง ๆ

### 3.3 S3 key layout (หลังเปลี่ยน)

| Prefix / key | เขียนโดย | อ่านโดย | Lifecycle (`deploy/infra.yaml`) | เปลี่ยนใน spec นี้ |
|--------------|----------|---------|-------------------------------|--------------------|
| `item/{uuid}.{ext}` | server | server (presigned), worker | ถาวร | - |
| `person/`, `garment/`, `result/` | server / worker | server (presigned), worker | 1 วัน | - |
| `catalog/items/{id}.json` | server | server, worker (`catalog()`) | ถาวร | - |
| `jobs/{id}.json` | server, worker | server, worker | 1 วัน | เพิ่ม field (§3.1) |
| `queue/{ms15}-{id}` | server (`createJob`) | server (นับคิว), worker | 1 วัน | server ลบเมื่อยกเลิกงาน `pending` |
| `status/worker.json` | worker | server | ไม่มี (object เดียว) | **ใหม่** |

ชื่อ marker คำนวณได้จาก job เสมอ: `createJob()` ใน `src/store/aws.js` ใช้ `now` ค่าเดียวกันทั้ง `createdAt` และ marker
ดังนั้น marker key = `queue/${String(job.createdAt).padStart(15, '0')}-${job.id}` server จึงลบ marker ได้โดยไม่ต้อง list (§5.4)

### 3.4 Local mode (`data/`)

| aws | local |
|-----|-------|
| `jobs/{id}.json` | 1 แถวใน `data/jobs.json` (field เดียวกัน) |
| `queue/{ms15}-{id}` | ไม่มี marker: ใช้ `status === 'pending'` + `createdAt` (เหมือน `getOldestPendingJob()`) |
| `status/worker.json` | `data/worker.json` (รูปร่างเดียวกัน) เขียนโดย `src/mockWorker.js` |

`data/worker.json` ถูกสร้างเมื่อ `mockWorker.start()` ถูกเรียกครั้งแรก ถ้าไม่มีไฟล์ `getWorkerStatus()` คืน `null` (= "ไม่ทราบ", R4.4)

---

## 4. Worker design (`worker/tryon_worker_s3.py`)

ยังเป็นไฟล์เดียว ใช้ AWS CLI ผ่าน `aws()` เหมือนเดิม ไม่ติดตั้ง package ใหม่ (R2.6) ใช้แค่ `threading` จาก standard library
docstring ด้านบนไฟล์ต้องเพิ่มขั้นตอน progress/heartbeat/cancel ลงใน "Loop:" และคง comment "shortcut:" เรื่อง worker ตัวเดียวไว้

### 4.1 Stage และจังหวะที่รายงาน

| Stage | เริ่มเมื่อ (ใน `process()`) | เขียนโดย | step / total |
|-------|-----------------------------|----------|--------------|
| `loading` | พร้อมกับ `save_job(job, status='processing', startedAt=…)` ก่อน `open_image()` | main thread (sync, เหมือนเดิม) | `null` |
| `classifying` | ก่อนเรียก `classify(garment)` เฉพาะ `job['category'] == 'auto'` (R1.3) | `ProgressWriter` | `null` |
| `preparing` | ก่อนเรียก `generate()` (DWPose + `FashnHumanParser` อยู่ใน `TryOnPipeline.__call__` ก่อน `_sample`) | `ProgressWriter` | `null` |
| `generating` | ตัวห่อ `tqdm` ถูกเรียก (step 0) และหลังจบแต่ละรอบ | `ProgressWriter` | `0..total` |
| `uploading` | หลัง `generate()` คืนภาพ ก่อน `s3_put(result_key, …)` | `ProgressWriter` | `total / total` |
| `advice` | ใน `save_job(job, status='done', …)` | main thread (sync) | `null` |

ทุก stage เปลี่ยนแล้วเขียนทันที (การตัดสินใจข้อ 4) แต่ `ProgressWriter` เก็บแค่ค่าล่าสุด ถ้า stage สั้นมากจนจบก่อน write ก่อนหน้าส่งเสร็จ
(เช่น `preparing` ที่เร็วกว่า 1 write) stage นั้นอาจถูกข้ามไปบนหน้าเว็บ ซึ่งยอมรับได้เพราะหน้าเว็บไม่ต้องเห็นทุก stage แค่ต้องเห็น stage ปัจจุบัน

### 4.2 ตัวห่อ `tqdm` (อ่าน step โดยไม่แก้ package)

จาก `E:\fashn-vton-1.5\src\fashn_vton\pipeline.py`:
- ระดับโมดูล: `from tqdm.auto import tqdm`
- ใน `TryOnPipeline._sample`: `for step_idx, (t_curr, t_prev) in enumerate(tqdm(zip(timesteps[:-1], timesteps[1:]), desc="Sampling", total=len(timesteps) - 1, disable=not use_tqdm))`

`_sample` หา `tqdm` จาก global ของโมดูล `fashn_vton.pipeline` ตอนเรียก การแทน attribute ของโมดูลจึงมีผลทันที
`load_model()` จะติดตั้งตัวห่อหลัง `from fashn_vton import TryOnPipeline`:

```python
import fashn_vton.pipeline as fashn_pipeline

_step_hook = {'fn': None}  # set by generate() for the current job only


def reporting_tqdm(iterable, *args, **kwargs):
    """Stand-in for fashn_vton.pipeline.tqdm: counts the real loop and reports each finished step."""
    items = list(iterable)  # zip of a few dozen timestep pairs: cheap, and gives the real length
    total = len(items)
    hook = _step_hook['fn']

    def steps():
        if hook:
            hook(0, total)            # entering the loop = end of "preparing"
        for i, item in enumerate(items, 1):
            yield item                # the loop body runs between two yields
            if hook:
                hook(i, total)        # step i has finished

    return steps()


fashn_pipeline.tqdm = reporting_tqdm
```

- `total` มาจาก `len(list(iterable))` ตามการตัดสินใจข้อ 2 ไม่ใช้ kwarg `total` และไม่ใช้ `STEPS`
  (`zip` ไม่มี `len()` จึงต้อง materialize; ข้อมูลเป็นคู่ค่า timestep ไม่กี่สิบคู่)
- `hook` ต้องเร็วและไม่ block: เรียก `ProgressWriter.set()` ซึ่งแค่เก็บค่าใต้ lock แล้ว `notify` (§4.3)
- `generate(person, garment, category, on_step)` ตั้ง `_step_hook['fn'] = on_step` ก่อนเรียก `pipe(...)` และคืนค่า `None` ใน `finally`
  เพื่อไม่ให้ hook ของ job เก่าค้างไปถึง job ถัดไป
- ผลข้างเคียง: log `Sampling` bar ของ tqdm หายจาก console ของ worker (ยอมรับได้ เพราะ log `done {id} in Xs` ยังอยู่)
- ถ้าอนาคต FASHN เปลี่ยนการ import `tqdm` ตัวห่อจะไม่ถูกเรียก ผลคือไม่มี stage `generating` หน้าเว็บจะค้างที่ `preparing`
  จนได้ผล (ไม่พัง) และคำเตือน "ใช้เวลานานกว่าปกติ" จะขึ้นหลัง 60 วินาที วิธีตรวจ: ดู §12.3

### 4.3 `ProgressWriter`: background writer ที่เก็บแค่ค่าล่าสุด

1 instance ต่อ 1 job สร้างหลัง `save_job(job, status='processing', …)` และปิดก่อนเขียนสถานะสุดท้าย

```python
PROGRESS_EVERY_S = 3      # decision 4: at most one progress write per 3 s, plus every stage change
JOB_LOCK = threading.Lock()  # guards the job dict shared by the main thread and the writer


class ProgressWriter:
    """Writes job.progress to S3 on its own thread. Keeps only the newest value, never blocks generation."""

    def __init__(self, job: dict): ...
    def set(self, stage: str, step: int | None = None, total: int | None = None, **job_patch): ...
    def close(self): ...
```

พฤติกรรม:

| เมธอด | ทำอะไร | block main thread? |
|-------|--------|--------------------|
| `set(stage, step, total, **job_patch)` | ใต้ `threading.Condition`: แทน `self._latest` ด้วยค่าใหม่ (ค่าค้างเดิมถูกทิ้ง R2.2), ถ้า stage ต่างจากที่เขียนล่าสุดตั้ง `self._urgent = True`, เก็บ `job_patch` (เช่น `category=cat`) แล้ว `notify()` | ไม่ (แค่ lock สั้น ๆ) |
| thread loop | รอจนมีค่า; ถ้าไม่ urgent และเขียนล่าสุดไม่ถึง 3 วินาที → `wait(เวลาที่เหลือ)`; หยิบค่าล่าสุดออก (ตั้ง `_latest = None`); ใต้ `JOB_LOCK` ใส่ `job['progress']` + `job_patch` + `updatedAt` แล้ว `json.dumps(job)`; นอก lock เรียก `s3_put('jobs/{id}.json', …)` | - |
| `close()` | ตั้ง `_closed`, ทิ้ง `_latest` ที่ยังไม่เขียน, `notify()`, แล้ว `join()` รอ write ที่กำลังส่งอยู่ (ถ้ามี) ให้จบ | รอได้สูงสุด 1 write (~0.5-1 s) |

ข้อกำหนดที่ได้:

- **R2.1**: loop ของ FASHN เรียกแค่ `set()` ไม่เคยรอ AWS CLI
- **R2.2**: เขียนอย่างมาก 1 ครั้งต่อ 3 วินาที ยกเว้น stage เปลี่ยน; ไม่มีคิวสะสม
- **R2.3**: write ล้มเหลว (`RuntimeError` จาก `aws()`, timeout 120 s ของ `subprocess.run`) → `print('progress write failed:', e, flush=True)`
  แล้ววนต่อ ด้วย `except Exception:  # noqa: BLE001 - progress is optional: generation goes on`
- **R2.4**: main thread เรียก `writer.close()` ก่อน `save_job(status='done' | 'failed')` เสมอ ไม่มี write เก่าที่ landing ทีหลังเขียนทับสถานะสุดท้าย
- **ไม่มี 2 thread เขียน job คนละชุด**: ระหว่าง `processing` main thread ไม่เรียก `save_job()` เอง การเปลี่ยน `category` หลัง `classify()`
  ส่งผ่าน `writer.set('preparing', category=cat)` (job dict ถูกแก้ใต้ `JOB_LOCK` ทันที เพื่อให้ `generate()` ใช้ค่าที่ถูก)
- `save_job()` เดิมต้องแก้ dict ใต้ `JOB_LOCK` ด้วย เพื่อให้ snapshot ของ writer สอดคล้องเสมอ

### 4.4 Heartbeat thread

```python
HEARTBEAT_S = 30


class Heartbeat:
    """Overwrites status/worker.json every HEARTBEAT_S, and at once when busy changes. Never stops the worker."""

    def start(self): ...
    def set_busy(self, busy: bool): ...
```

- เริ่มใน `main()` หลัง `load_model()` สำเร็จ (ก่อน print `ready: polling …`) เพื่อให้ "online" แปลว่ารับงานได้จริง
- daemon thread: เขียน `{"updatedAt", "busy", "startedAt", "steps"}` ด้วย `s3_put('status/worker.json', …, 'application/json')`
  แล้ว `threading.Event.wait(HEARTBEAT_S)`; `set_busy()` ตั้งค่าและ `event.set()` เพื่อเขียนทันที
- **R4.1**: ไม่เพิ่ม AWS CLI call ใน loop ของ `main()` ที่ poll `queue/` ทุก `POLL_S` (2 s) heartbeat อยู่ใน thread ของตัวเอง
- error → log แล้ววนต่อ ถ้า credentials หมดอายุ ทั้ง main loop และ heartbeat ล้มเหลว server จึงเห็น offline หลัง 90 s ซึ่งตรงกับความจริง
- `set_busy(True)` หลังตั้ง `processing`, `set_busy(False)` หลังจบ advice (สำเร็จหรือ `adviceStatus='failed'`), หลัง `failed` และหลังข้ามงาน cancelled

### 4.5 `process()` ใหม่ (ลำดับงาน)

```python
def process(marker: str, generate, heartbeat: Heartbeat):
    job_id = marker[-36:]
    job = read job (orphan marker → rm marker, return)              # unchanged
    if job.get('status') == 'cancelled':                            # cancel check 1 (R16.3)
        print(f'skip cancelled {job_id}', flush=True); rm marker; return
    save_job(job, status='processing', startedAt=now_ms(), progress=stage('loading'))
    rm marker                                                        # unchanged order: status first, marker second
    heartbeat.set_busy(True)
    writer = ProgressWriter(job)
    t0 = time.time()
    try:
        person = open_image(job['personKey']); garment = open_image(job['garmentKey'])
        patch = {}
        if job['category'] == 'auto':
            writer.set('classifying')
            patch['category'] = classify(garment)
        probe = CancelProbe(job_id)                                  # cancel check 2 runs while FASHN prepares
        writer.set('preparing', **patch)
        result = generate(person, garment, job['category'],
                          on_step=lambda i, n: (i == 0 and probe.raise_if_cancelled(),
                                                writer.set('generating', i, n)))
        writer.set('uploading', step=…, total=…)
        s3_put(result_key, …)
        writer.close()
        save_job(job, status='done', resultKey=result_key, adviceStatus='pending', progress=stage('advice'))
        print(f'done {job_id} in {time.time() - t0:.1f}s', flush=True)   # unchanged: R2.5 measures this line
    except JobCancelled:
        writer.close(); heartbeat.set_busy(False)
        print(f'cancelled {job_id}', flush=True)                     # no job write: keep status 'cancelled'
        return
    except Exception as e:  # noqa: BLE001 - any failure closes the job so the page stops waiting
        writer.close()
        code = e.code if isinstance(e, UserError) else 'generate_failed'
        msg = str(e) if isinstance(e, UserError) else 'สร้างภาพไม่สำเร็จ กรุณาลองใหม่อีกครั้ง'
        save_job(job, status='failed', error=msg, errorCode=code); heartbeat.set_busy(False)
        return
    advice block unchanged, then heartbeat.set_busy(False)
```

(pseudocode ใช้อธิบายลำดับ ไม่ใช่โค้ดจริง)

### 4.6 การตรวจยกเลิก (R16.3, R16.4)

| จุด | วิธี | เวลาที่เพิ่มให้ main thread |
|-----|------|----------------------------|
| 1. หลังอ่าน job จาก marker | ดู `job['status'] == 'cancelled'` จาก object ที่อ่านมาอยู่แล้ว → `aws s3 rm` marker แล้วข้าม (กรณี server ลบ marker ไม่ทัน หรือลบไม่สำเร็จ) | 0 |
| 2. ก่อนสร้างภาพ | `CancelProbe(job_id)` เป็น thread ที่อ่าน `jobs/{id}.json` 1 ครั้ง เริ่มพร้อม stage `preparing`; ตัวห่อ `tqdm` ที่ step 0 (ก่อน diffusion รอบแรก) เรียก `probe.raise_if_cancelled()` ซึ่ง `join(timeout=5)` แล้ว raise `JobCancelled` ถ้า `status == 'cancelled'` | ~0: การอ่านซ้อนกับ DWPose + human parsing ที่ใช้เวลาหลายวินาทีอยู่แล้ว |

- probe อ่านไม่สำเร็จหรือเกิน 5 วินาที → ถือว่าไม่ถูกยกเลิก (log แล้วทำต่อ) เพราะการทำงานที่ไม่จำเป็นเสียหายน้อยกว่าการทิ้งงานที่ลูกค้ายังรอ
- `JobCancelled` เป็น exception แยกจาก `UserError` และถูก raise ออกจาก `pipe(...)` ผ่าน generator ของตัวห่อ; FASHN ไม่ได้ catch exception ใน `_sample`
  จึงหลุดออกมาที่ `process()` ตรง ๆ หน่วยความจำ GPU ถูกคืนตามปกติเมื่อ tensor หลุด scope
- worker **ไม่เขียน** job เมื่อพบ cancelled (คง `status='cancelled'` ที่ server เขียน)
- ยกเลิกหลัง step 0: worker ทำต่อจนจบและเขียน `done` ทับ (FASHN ไม่มีจุดหยุดกลาง loop ที่ปลอดภัยโดยไม่แก้ package) ดู §13

### 4.7 Error codes ใน worker

- `class UserError(Exception)` รับ `code` เพิ่ม: `UserError(message, code)` และเก็บเป็น `self.code` (docstring เดิมคงไว้)
- `open_image()` → `UserError('ชุดนี้ยังเป็นรูปตัวอย่าง …', 'sample_image')`
- `classify()` → `UserError('ระบบดูประเภทชุดไม่ออก …', 'classify_failed')`
- exception อื่น → `errorCode='generate_failed'` ข้อความกลางเดิม (กฎ steering: `UserError` เท่านั้นที่ส่งข้อความจริง)
- advice ล้มเหลวยังเป็นแค่ `adviceStatus='failed'` ไม่มี `errorCode` (advice เป็นของเสริม)

---

## 5. API และ store design

### 5.1 Store interface (เพิ่มใน `src/store/local.js` และ `src/store/aws.js` พร้อมกัน, R3.8)

ทุกฟังก์ชันเป็น `async` ตาม convention; ทั้งสองไฟล์ต้อง export ชุดเดียวกัน (test parity ใน §12.1)

| ฟังก์ชัน | คืนค่า | `local.js` | `aws.js` |
|----------|--------|------------|----------|
| `getQueuePosition(job)` | `number` (จำนวน marker/งานที่อยู่ก่อน) | นับ `jobs.filter(j => j.status === 'pending' && j.createdAt < job.createdAt)` | นับ key จาก `listQueueCached()` ที่ `<` marker key ของ job (§5.3) |
| `getWorkerStatus()` | heartbeat object หรือ `null` | อ่าน `data/worker.json` (ไม่มีไฟล์ → `null`) | `getJson('status/worker.json')` ผ่าน cache 5 s (`NoSuchKey` → `null`) |
| `saveWorkerStatus(status)` | `void` | เขียน `data/worker.json` (ใช้โดย `src/mockWorker.js`) | `putJson('status/worker.json', status)` (มีเพื่อให้ interface ตรงกัน; ใน aws worker Python เขียนเอง) |
| `cancelJob(id)` | `{ job, outcome }` หรือ `null` | ดูตารางด้านล่าง | ดูตารางด้านล่าง + ลบ marker |

`cancelJob(id)`:

| สถานะ job ตอนเรียก | ผล | `outcome` |
|--------------------|----|-----------|
| ไม่พบ / id ไม่ใช่ UUID (aws: `UUID_RE` ใน `getJob`) | คืน `null` | - |
| `pending` | `updateJob(id, { status: 'cancelled', cancelledAt: Date.now() })`; aws: `DeleteObjectCommand` ที่ `queue/${String(job.createdAt).padStart(15, '0')}-${job.id}` แล้วล้าง cache คิว | `'cancelled'` |
| `processing` | `updateJob(...)` แบบเดียวกัน ไม่มี marker ให้ลบ (worker ลบไปแล้ว) | `'cancelled'` |
| `cancelled` | ไม่แก้อะไร | `'already'` |
| `done` / `failed` | ไม่แก้อะไร | `'finished'` |

- `aws.js` ต้อง import `DeleteObjectCommand` เพิ่มจาก `@aws-sdk/client-s3` (มีอยู่ใน dependency เดิม ไม่ต้องติดตั้งใหม่)
- ถ้าลบ marker ล้มเหลว (network) ยังถือว่ายกเลิกสำเร็จ เพราะ worker ตรวจ cancel จุดที่ 1 แล้วลบ marker เอง (§4.6)
- `getOldestPendingJob()` เดิมของ local กรอง `status === 'pending'` อยู่แล้ว งาน cancelled จึงไม่ถูกหยิบ

### 5.2 `GET /api/tryon/:id` (response ใหม่)

Handler เดิมใน `server.js` สร้าง `response` จาก field ที่ whitelist ไว้ (`id`, `status`, `category`, `resultUrl`, `error`, `adviceStatus`, `advice`)
design นี้คงวิธี whitelist เดิมและเพิ่ม field ดังนี้ (R3.5: field เดิมไม่เปลี่ยน)

| Field | มีเมื่อ | ค่า |
|-------|---------|-----|
| `createdAt` | เสมอ | ms จาก job |
| `startedAt` | job มีค่า | ms จาก job |
| `progress` | `status` เป็น `processing` และ job มี `progress` | `{ stage, step, total, ageMs }` โดย `ageMs = max(0, Date.now() - progress.updatedAt)` (R3.1) |
| `queuePosition` | `status === 'pending'` และนับสำเร็จ | `await store.getQueuePosition(job) + (worker && worker.busy && workerOnline ? 1 : 0)` (R3.2, R3.3) |
| `workerOnline` | `status` เป็น `pending` หรือ `processing` และอ่าน heartbeat สำเร็จ | `null` = ไม่เคยมี heartbeat (R4.4), `false` = เก่ากว่า `WORKER_OFFLINE_MS` (90 000), `true` = อื่น ๆ (R4.3) |
| `errorCode` | `status === 'failed'` และ job มีค่า | string (R3.9) |
| `status: 'cancelled'` | job ถูกยกเลิก | ไม่มี `resultUrl` (R3.10) |

ตัวอย่าง:

```json
{ "id": "6f1c…", "status": "pending", "category": "top", "createdAt": 1795600000000,
  "queuePosition": 2, "workerOnline": true }
```

```json
{ "id": "6f1c…", "status": "processing", "category": "top", "createdAt": 1795600000000,
  "startedAt": 1795600012000, "workerOnline": true,
  "progress": { "stage": "generating", "step": 12, "total": 30, "ageMs": 1400 } }
```

```json
{ "id": "6f1c…", "status": "failed", "category": "auto", "createdAt": 1795600000000,
  "error": "ระบบดูประเภทชุดไม่ออก กรุณาเลือกเองว่าเป็นเสื้อ กางเกง/กระโปรง หรือชุดเดรส", "errorCode": "classify_failed" }
```

การคำนวณข้อมูลสด (`liveInfo(job)` ใน `server.js`):

```js
// ── live info: queue position + worker heartbeat (optional, never fails the request) ──
async function liveInfo(job) {
  const info = {};
  let worker;
  try {
    worker = await store.getWorkerStatus();
    info.workerOnline = worker ? Date.now() - worker.updatedAt <= WORKER_OFFLINE_MS : null;
  } catch { /* R3.7: leave the field out */ }
  if (job.status === 'pending') {
    try {
      const busy = worker && worker.busy && info.workerOnline ? 1 : 0;
      info.queuePosition = (await store.getQueuePosition(job)) + busy;
    } catch { /* R3.7 */ }
  }
  return info;
}
```

- เรียก `liveInfo()` เฉพาะ `pending`/`processing` เพื่อไม่อ่าน S3 เพิ่มเมื่องานจบแล้ว (ระหว่างรอ advice)
- `try/catch` แยกแต่ละส่วน: ถ้านับคิวหรืออ่าน heartbeat ไม่สำเร็จ ตอบ status ได้ตามปกติ ไม่เป็น 500 (R3.7)
- ไม่ส่ง S3 key, ชื่อ bucket, id ของงานอื่น หรือ heartbeat object (R3.6) client เห็นแค่ตัวเลขและ boolean
- นับ busy เฉพาะเมื่อ worker online: ถ้า heartbeat ค้าง `busy: true` จาก worker ที่ดับไป ไม่ควรนับงานผีเพิ่ม

### 5.3 การนับคิวและ cache (R3.2, R3.4)

`aws.js` มี cache ระดับโมดูล (ต่อ server process) ร่วมกันทุก request:

```js
// ── live cache: queue/ listing + heartbeat, shared by every poll (decision 4: 5 s) ──
const LIVE_CACHE_MS = 5000;
const queueCache = { at: 0, promise: null };

function listQueueCached() {
  if (!queueCache.promise || Date.now() - queueCache.at > LIVE_CACHE_MS) {
    queueCache.at = Date.now();
    queueCache.promise = listKeys('queue/').catch((err) => { queueCache.promise = null; throw err; });
  }
  return queueCache.promise;
}
```

- เก็บ **promise** ไม่ใช่ผลลัพธ์ request ที่มาพร้อมกันจึงใช้ `ListObjectsV2` ครั้งเดียวกัน; error ไม่ถูก cache
- `getQueuePosition(job)`: `own = 'queue/' + String(job.createdAt).padStart(15, '0') + '-' + job.id`, ผล = จำนวน key ใน list ที่ `key < own`
  - เทียบ string ได้ถูกลำดับเวลาเพราะเลข ms เติม 0 ครบ 15 หลัก และ S3 list เรียงตาม UTF-8 binary order ซึ่งตรงกับลำดับที่ worker หยิบใน `oldest_marker()`
  - marker กำพร้าถูกนับด้วย (การตัดสินใจข้อ 6) จนกว่า worker จะเจอแล้วลบ (`skip orphan marker`) หรือ lifecycle ลบใน 1 วัน
  - ถ้า marker ของ job นี้หายจาก list แล้ว (worker เพิ่งหยิบ, cache ยังเก่า) ผลยังถูกต้องพอ: นับเฉพาะที่อยู่ก่อน
- heartbeat ใช้ cache แบบเดียวกัน (`workerCache`) ต่อ process
- `cancelJob()` ตั้ง `queueCache.promise = null` หลังลบ marker เพื่อให้คนอื่นเห็นคิวสั้นลงใน poll ถัดไป
- local mode อ่าน `data/jobs.json` ตรง ๆ ทุกครั้ง (ไฟล์เล็ก ไม่มีค่าใช้จ่าย) ไม่ต้องมี cache

### 5.4 `POST /api/tryon/:id/cancel` (ใหม่, R16)

```js
// ── POST /api/tryon/:id/cancel ──────────────────────────────────
app.post('/api/tryon/:id/cancel', async (req, res) => {
  try {
    const r = await store.cancelJob(req.params.id);
    if (!r) return res.status(404).json({ error: 'ไม่พบงานที่ค้นหา' });
    if (r.outcome === 'finished') return res.status(409).json({ error: 'งานนี้เสร็จแล้ว ยกเลิกไม่ได้' });
    res.json({ id: r.job.id, status: 'cancelled' });
  } catch {
    res.status(500).json({ error: 'เกิดข้อผิดพลาดภายในเซิร์ฟเวอร์' });
  }
});
```

| กรณี | Status | Body |
|------|--------|------|
| ยกเลิกสำเร็จ หรือยกเลิกไว้แล้ว (เรียกซ้ำได้) | `200` | `{ id, status: 'cancelled' }` |
| ไม่พบ job หรือ id ไม่ใช่ UUID | `404` | `{ error: 'ไม่พบงานที่ค้นหา' }` (ข้อความเดียวกับ GET) |
| job `done` / `failed` แล้ว | `409` | `{ error: 'งานนี้เสร็จแล้ว ยกเลิกไม่ได้' }` |
| error อื่น | `500` | `{ error: 'เกิดข้อผิดพลาดภายในเซิร์ฟเวอร์' }` |

ไม่มี request body จึงไม่ต้องใช้ multer; route นี้ไม่ชนกับ `GET /api/tryon/:id` เพราะต่าง method และ path

### 5.5 `POST /api/tryon` (เปลี่ยนเล็กน้อย)

- กรณี `baseJobId` ใช้ไม่ได้: `res.status(400).json({ error: 'ไม่พบลุคก่อนหน้าแล้ว กรุณาอัปโหลดรูปคนใหม่', errorCode: 'base_expired' })` (R11.3)
- นอกนั้นไม่เปลี่ยน; `202 { id, status: 'pending' }` เหมือนเดิม

---

## 6. Front-end Part A: ห้องลองชุด

ไฟล์: `public/js/tryon.js` (`startFitting()`, `tick()`, `poll()`, `stopJob()`, handler ของ `#cancelBtn`), `public/tryon.html` (`#viewFitting`),
`public/css/style.css` (ส่วน `fitting room`) ไม่มี dependency ใหม่

### 6.1 State diagram

```mermaid
stateDiagram-v2
  [*] --> Submitting: กด ลองชุดเลย
  Submitting --> Form: POST error (แสดง error + วิธีกู้คืน §7.4)
  Submitting --> Queued: 202 + job id

  state "Queued (pending)" as Queued
  state "Working (processing)" as Working {
    [*] --> Preparing
    Preparing: loading / classifying / preparing
    Preparing --> Generating: progress.stage = generating
    Generating: ขั้นที่ x จาก total
    Generating --> Uploading: progress.stage = uploading
    [*] --> Unknown: ไม่มี progress (old worker)
    Unknown: กำลังลองชุดให้ + indeterminate bar
  }

  Queued --> Working: status = processing
  Queued --> TimeoutQueue: รอคิวเกิน 10 นาที
  Working --> Result: status = done
  Working --> TimeoutWork: processing เกิน 4 นาที
  Queued --> Failed: status = failed
  Working --> Failed: status = failed
  Queued --> Form: กด ยกเลิก (POST cancel best effort)
  Working --> Form: กด ยกเลิก (POST cancel best effort)
  Queued --> Form: status = cancelled (เช่น ยกเลิกจาก tab อื่น)

  state "Result (done)" as Result {
    [*] --> AdviceWait
    AdviceWait --> AdviceShown: adviceStatus = done
    AdviceWait --> AdviceFailed: adviceStatus = failed หรือเกิน 2 นาที
  }

  Failed --> Form: แสดง error + วิธีกู้คืนตาม errorCode
  TimeoutQueue --> Form: ข้อความรอคิวนานเกิน (+ cancel best effort)
  TimeoutWork --> Form: ข้อความสร้างภาพนานเกิน
```

คำเตือนเป็น "overlay" ที่ไม่เปลี่ยน state: `Offline` (Queued + `workerOnline === false`), `NotPickedUp` (Queued + ตำแหน่ง 0 นานกว่า 30 s),
`Stalled` (Working + `progress.ageMs > 60 000`), `NetworkFlaky` (poll ล้มเหลวติดกัน ≥ 3 ครั้ง) แต่ละตัวหายเองเมื่อเงื่อนไขหมด (R6.6)

### 6.2 การเปลี่ยน HTML ใน `#viewFitting`

```html
<h2 id="fitting-title" tabindex="-1">กำลังลองชุดให้</h2>
<div class="fitting-stage-wrap">
  <p class="fitting-stage" id="fittingStage" aria-live="polite"></p>   <!-- เปลี่ยนเฉพาะเมื่อ stage/คิวเปลี่ยน (R5.9) -->
  <p class="fitting-step" id="fittingStep"></p>                         <!-- "ขั้นที่ 12 จาก 30" ไม่ live -->
</div>
<p class="notice info" id="fittingNote" role="status" hidden></p>        <!-- คำเตือน §6.5 -->
… fitting-stack เดิม …
<div class="progress is-indeterminate" id="fittingProgress" role="progressbar"
     aria-labelledby="fitting-title" aria-valuemin="0" aria-valuemax="100"><span id="fittingBar"></span></div>
<p class="fitting-time" id="fittingTime">0:00</p>
<button type="button" class="btn btn-ghost" id="cancelBtn">ยกเลิก</button>
```

- เอา `aria-hidden="true"` ออกจาก `.progress` เพราะตอนนี้เป็นข้อมูลจริง (R5.8)
- `#fittingNote` ใช้ `role="status"` (polite) ไม่ใช่ `alert` เพราะเป็นข้อมูล ไม่ใช่ error
- รูปใน `.fitting-stack` ได้ `alt` (§7.5)

### 6.3 State ของ job ฝั่งหน้าเว็บ

`state.job` เดิม (`{ id, input, garment, started, cancelled, ticker, timer, resultUrl, resultAt, advice }`) เพิ่ม:

| Field | ใช้ทำอะไร |
|-------|-----------|
| `processingAt` | `Date.now()` ครั้งแรกที่ poll เห็น `processing` (จุดเริ่ม timeout 4 นาที, R7.2, R7.8) |
| `bar` | ค่า bar ล่าสุด 0..1 ใช้ `Math.max` กันถอยหลัง (R5.4) |
| `stageText` | ข้อความที่ประกาศไปล่าสุด (ไม่ประกาศซ้ำ) |
| `samples` | `[{ t, step }]` เวลาที่ step เปลี่ยน คำนวณจาก `Date.now() - progress.ageMs` ใช้หา ETA (R5.6) |
| `zeroSince` | เวลาที่เห็น `queuePosition === 0` ครั้งแรก (R6.2) |
| `fails` | จำนวน poll ล้มเหลวติดกัน (R6.7) |
| `workerOnline` | ค่าล่าสุดจาก API ใช้เลือกข้อความ timeout (R11.4) |

ค่าคงที่ใหม่ (ประกาศคู่กับ `POLL_MS`, `TIMEOUT_MS`, `ADVICE_TIMEOUT_MS` เดิม):

```js
const QUEUE_TIMEOUT_MS = 10 * 60 * 1000;  // waiting in the queue (decision 8)
const NOT_PICKED_MS = 30 * 1000;          // position 0 but the worker has not started
const STALL_MS = 60 * 1000;               // no progress change while processing
const NET_FAILS_NOTE = 3;                 // consecutive failed polls before telling the user
```

`STAGES` เดิม (ข้อความตามเวลา) ถูกแทนด้วย `STAGE_TEXT` และ `STAGE_RANGE`:

```js
const STAGE_TEXT = {
  loading: 'กำลังรับรูปเข้าห้องลองชุด',
  classifying: 'AI กำลังดูว่าชุดนี้เป็นเสื้อ กางเกง/กระโปรง หรือชุดเดรส',
  preparing: 'ตรวจท่าทางและสัดส่วนร่างกาย',
  generating: 'กำลังใส่ชุดให้',
  uploading: 'เกือบเสร็จแล้ว กำลังส่งรูปกลับมา',
};
// share of the bar per stage: [start, end]; generating fills its range by step / total
const STAGE_RANGE = {
  loading: [0, 0.05], classifying: [0.05, 0.12], preparing: [0.12, 0.2],
  generating: [0.2, 0.92], uploading: [0.92, 0.97],
};
```

### 6.4 การแสดงผลตามข้อมูลจริง (`renderFitting(job, data)`)

`poll()` เรียก `renderFitting(job, data)` ทุกครั้งที่ได้ response ที่ยังไม่ `done`; `tick()` เหลือหน้าที่อัปเดต `#fittingTime` ทุก 1 วินาทีเท่านั้น
(ไม่แตะ bar และ stage อีก)

| สถานการณ์ | `#fittingStage` (live) | `#fittingStep` | Bar | `#fittingTime` |
|-----------|------------------------|----------------|-----|----------------|
| `pending` + `queuePosition > 0` | "รอคิวอยู่ มีอีก {n} งานก่อนหน้า" | - | indeterminate | "รอมาแล้ว 0:42" (ไม่มี "ปกติใช้เวลาประมาณ 1 นาที", R5.7) |
| `pending` + `queuePosition === 0` | "ถึงคิวคุณแล้ว กำลังเริ่ม" | - | indeterminate | "รอมาแล้ว 0:05" |
| `pending` ไม่มี `queuePosition` | "กำลังรอคิว" (R6.5) | - | indeterminate | "รอมาแล้ว 0:05" |
| `processing` + `progress` | `STAGE_TEXT[stage]` | `generating`: "ขั้นที่ {step} จาก {total}" | determinate จาก `STAGE_RANGE` | "ผ่านไป 0:20" หรือ "ผ่านไป 0:35 · เหลืออีกประมาณ 25 วินาที" |
| `processing` ไม่มี `progress` (old worker) | "กำลังลองชุดให้" (R6.4) | - | indeterminate | "ผ่านไป 0:20" |

Bar (R5.4, R5.8):

```js
function setBar(job, value) {           // value: 0..1, or null = indeterminate
  const box = $('fittingProgress');
  if (value == null) {
    if (job.bar) return;                // was determinate: keep the last real value instead of jumping
    box.classList.add('is-indeterminate');
    $('fittingBar').style.transform = '';  // let the indeterminate CSS animation run
    box.removeAttribute('aria-valuenow'); box.removeAttribute('aria-valuetext');
    return;
  }
  box.classList.remove('is-indeterminate');
  job.bar = Math.max(job.bar || 0, Math.min(value, 0.97));   // never back, never full before "done"
  $('fittingBar').style.transform = `scaleX(${job.bar})`;
  box.setAttribute('aria-valuenow', String(Math.round(job.bar * 100)));
  box.setAttribute('aria-valuetext', $('fittingStep').textContent || $('fittingStage').textContent);
}
```

- `generating`: `start + (end - start) * step / total` (ถ้า `total` ไม่ใช่ตัวเลขบวก ใช้ `start`)
- เมื่อ `status='done'` ตั้ง `scaleX(1)` และ `aria-valuenow="100"` ก่อน `showResult(job)` ทันที (ไม่หน่วงเวลา)
- ถ้า job กลับไปเป็น indeterminate หลังเคย determinate (ไม่ควรเกิด) ให้คงค่าเดิมแทน เพื่อไม่ให้ bar กระโดด

ETA (R5.6):

- ทุกครั้งที่ `step` เปลี่ยน push `{ t: Date.now() - progress.ageMs, step }` (เวลาที่ worker เขียนจริงในนาฬิกาฝั่ง browser จึงไม่ต้องเทียบนาฬิกาเครื่อง worker)
- เมื่อ `samples` มีช่วง step ≥ 3 (`last.step - first.step >= 3`): `msPerStep = (last.t - first.t) / (last.step - first.step)`,
  `eta = (total - last.step) * msPerStep - (Date.now() - last.t)` ปัดขึ้นเป็นทุก 5 วินาที ต่ำสุด "ไม่กี่วินาที"
- ก่อนถึง 3 step แสดงเฉพาะเวลาที่ผ่านไป

ประกาศ screen reader (R5.9): เขียน `#fittingStage.textContent` เฉพาะเมื่อข้อความต่างจาก `job.stageText`
step ไม่อยู่ใน live region จึงไม่ถูกอ่านทุก step แต่ยังอ่านได้จาก `aria-valuetext` เมื่อผู้ใช้เลื่อนไปที่ bar

CSS (ใช้ token เดิม):

```css
.progress.is-indeterminate span { width: 35%; transform: none; animation: indeterminate 1.6s var(--ease-out) infinite; }
@keyframes indeterminate { from { margin-left: -35%; } to { margin-left: 100%; } }
.fitting-step { color: var(--text-muted); font-size: .9rem; font-variant-numeric: tabular-nums; min-height: 1.5em; }
.notice.info { background: var(--accent-soft); color: var(--accent-ink); max-width: 420px; margin: 0 auto 1rem; }
@media (prefers-reduced-motion: reduce) {
  .progress.is-indeterminate span { animation: none; width: 100%; margin-left: 0; opacity: .35; }  /* R5.10 */
}
```

`.progress span` เดิมมี `transition: transform .9s linear` ทำให้ bar ขยับนุ่มระหว่าง write ที่ห่างกัน 3 วินาที และ media query reduced-motion เดิมตัด transition อยู่แล้ว

### 6.5 คำเตือน (R6)

`#fittingNote` แสดงทีละ 1 ข้อความ เรียงตามความสำคัญ (บนสุดชนะ) และซ่อนเมื่อไม่มีเงื่อนไขไหนจริง (R6.6)

| ลำดับ | เงื่อนไข | ข้อความ |
|-------|----------|---------|
| 1 | `fails >= 3` | "การเชื่อมต่อสะดุด กำลังลองใหม่" (R6.7) |
| 2 | `pending` และ `workerOnline === false` | "ตอนนี้ระบบลองชุดยังไม่พร้อม งานของคุณยังอยู่ในคิว รอต่อได้ หรือกดยกเลิก" (R6.1) |
| 3 | `pending`, `workerOnline === true`, `queuePosition === 0` และ `Date.now() - zeroSince > 30 s` | "ระบบกำลังเริ่มงานช้ากว่าปกติ รออีกสักครู่" (R6.2) |
| 4 | `processing` และ `progress.ageMs > 60 s` | "ใช้เวลานานกว่าปกติ ระบบยังทำงานอยู่ รออีกสักครู่" (R6.3, bar คงค่าล่าสุด) |

- `workerOnline === null` หรือไม่มี field (old worker / อ่านไม่ได้) → ไม่เตือนข้อ 2 (R4.4, R6.5)
- `zeroSince` ล้างเมื่อตำแหน่งไม่ใช่ 0 หรือ status เปลี่ยน
- old worker (`processing` ไม่มี `progress`) ไม่เข้าข้อ 4 เพราะไม่มี `ageMs`

### 6.6 Polling, timeout และยกเลิก (R7)

`poll(job)` ใหม่ (ลำดับ):

1. `if (job.cancelled) return;` (เดิม)
2. หา limit: ถ้ารอ advice ใช้ `job.resultAt + ADVICE_TIMEOUT_MS` (เดิม); ถ้ามี `job.processingAt` ใช้ `job.processingAt + TIMEOUT_MS`;
   ไม่อย่างนั้นใช้ `job.started + QUEUE_TIMEOUT_MS`
3. เกิน limit → `stopJob()`; ถ้ายังไม่ถึง processing ให้เรียก `cancelOnServer(job.id)` (คืนคิวให้คนอื่น, ตัดสินใจใน design นี้เพราะลูกค้าออกจากหน้ารอแล้ว);
   `showView('form')`; `showPageError(timeoutMessage(job), { action: 'retry' })` (§7.4)
4. `fetch('/api/tryon/' + encodeURIComponent(job.id))`
   - network error หรือ `5xx` → `job.fails++` แล้ว poll ต่อ (R6.7)
   - `404` → `stopJob()`, กลับฟอร์ม, "ไม่พบงานนี้แล้ว ลองอีกครั้ง" + ปุ่มลองอีกครั้ง (งานหมดอายุ)
   - สำเร็จ → `job.fails = 0`, `job.workerOnline = data.workerOnline`
5. `status`:
   - `pending` → `renderFitting()`
   - `processing` → `job.processingAt ??= Date.now()` แล้ว `renderFitting()`
   - `failed` → `stopJob()`, กลับฟอร์ม, `showPageError(data.error || 'ลองชุดไม่สำเร็จ ลองใหม่อีกครั้ง', { code: data.errorCode })` (R7.6, R11)
   - `cancelled` → `stopJob()`, กลับฟอร์มเงียบ ๆ (ยกเลิกจากที่อื่น)
   - `done` → เหมือนเดิม (`showResult(job)`, `renderAdvice(...)`)
6. `job.timer = setTimeout(() => poll(job), POLL_MS)` (R7.1)

ข้อความ timeout (`timeoutMessage(job)`, R7.7, R11.4):

| กรณี | ข้อความ |
|------|---------|
| `job.workerOnline === false` | "ตอนนี้ระบบลองชุดยังไม่เปิด ลองใหม่อีกครั้งภายหลัง" |
| รอคิวเกิน 10 นาที | "รอคิวนานเกิน 10 นาที ตอนนี้มีคนใช้งานเยอะ ลองอีกครั้งในอีกสักครู่" |
| สร้างภาพเกิน 4 นาที | "สร้างภาพนานเกิน 4 นาที ระบบอาจมีปัญหา ลองอีกครั้ง" |

ยกเลิก (R7.4, R7.5):

```js
function cancelOnServer(id) {   // best effort: the page never waits for it or shows its errors
  fetch('/api/tryon/' + encodeURIComponent(id) + '/cancel', { method: 'POST', keepalive: true }).catch(() => {});
}

$('cancelBtn').addEventListener('click', () => {
  const job = state.job;
  stopJob();
  if (job && !job.resultUrl) cancelOnServer(job.id);
  showView('form');            // focus moves per §7.5
});
```

`keepalive: true` ให้ request ไปถึง server แม้ผู้ใช้ปิด tab ทันทีหลังกด รูปคนและชุดที่เลือกไว้ยังอยู่เพราะ `stopJob()` ไม่ล้าง `state.input`/`state.item` (เดิม)

---

## 7. Front-end Part B: UX/UI (R8-R15)

หลักร่วม:
- คง `APP_NAME`, token ใน `:root`, font IBM Plex Sans Thai, `.btn-primary`/`.btn-ghost`, `.notice`, `.field-error`, `.empty`, `.skeleton` และ keyframes `shimmer` เดิม
- class ใหม่ใช้ token เดิมเท่านั้น (`--accent`, `--accent-soft`, `--accent-ink`, `--text-muted`, `--success`, `--danger`, `--radius*`) ไม่เพิ่มสีใหม่
- ข้อความจาก API/ร้านค้าผ่าน `esc()` เมื่อใช้ `innerHTML` หรือใช้ `textContent` (R11.6) ข้อความคงที่ของหน้าเว็บเขียนใน HTML/JS ตรง ๆ
- helper ที่ใช้ร่วมกันหลายหน้าย้ายไป `public/js/ui.js` ตามบทบาทเดิมของไฟล์ ("helper ร่วม") ลำดับโหลด `config.js` → `ui.js` → script ของหน้าไม่เปลี่ยน

### 7.1 R8: สถานะโหลด ว่าง และผิดพลาดของรายการชุด

เพิ่มใน `public/js/ui.js`:

```js
// Catalog for every page: throws when the API answers with an error, so pages never mistake it for "no items".
async function fetchItems() {
  const res = await fetch('/api/items');
  const body = await res.json().catch(() => null);
  if (!res.ok || !Array.isArray(body)) throw new Error('items');
  return body;
}

function skeletonCards(n = 4) { /* n × <div class="item-card is-skeleton" aria-hidden="true">…</div> */ }

// Error state with a retry button; message is fixed Thai text (no API text inside).
function renderLoadError(grid, onRetry) { /* <div class="load-error"><p class="empty">…</p><button class="btn btn-ghost">ลองอีกครั้ง</button></div> */ }
```

ทุกหน้าใช้ลำดับเดียวกันใน `loadItems()` ของตัวเอง (`public/index.html` inline, `public/js/tryon.js`, `public/shop.html` inline):

1. `grid.setAttribute('aria-busy', 'true'); grid.innerHTML = skeletonCards();` (R8.1)
2. `const items = await fetchItems();`
3. ว่าง → ข้อความว่างเดิมของหน้า (R8.3); มีรายการ → render เดิม
4. `catch` → `renderLoadError(grid, loadItems)` (R8.2) ปุ่ม "ลองอีกครั้ง" เรียก `loadItems()` ซ้ำโดยไม่รีเฟรชหน้า แล้วย้าย focus กลับไปที่ grid
5. `finally` → `grid.removeAttribute('aria-busy')` (เดิม)

| หน้า | ข้อความว่าง (R8.3) | ข้อความผิดพลาด (R8.2) |
|------|-------------------|------------------------|
| `index.html` | "ยังไม่มีชุดในร้าน" (เดิม) | "โหลดรายการชุดไม่สำเร็จ" + ปุ่ม "ลองอีกครั้ง" |
| `tryon.html` | "ยังไม่มีชุดในร้าน" + ปุ่ม `.btn-ghost` "อัปรูปชุดเองแทน" → `setMode('upload')` | "โหลดรายการชุดไม่สำเร็จ ลองอีกครั้ง หรืออัปรูปชุดเองแทน" + ปุ่ม "ลองอีกครั้ง" |
| `shop.html` | "ยังไม่มีชุด เพิ่มชุดแรกได้จากฟอร์มด้านบน" (เดิม) | "โหลดรายการชุดไม่สำเร็จ" + ปุ่ม "ลองอีกครั้ง" |

`index.html` แก้เฉพาะ `loadItems()` ใน inline script (การตัดสินใจข้อ 11)

`?itemId=` ใน `tryon.html` (`loadItems()` ใน `tryon.js`):
- พบ (R8.5): render การ์ดที่เลือกเป็นใบแรกของ grid และ `selectItem(preset)`; แสดง `<p class="base-note" id="presetNote">` ใต้ปุ่ม segmented:
  "ชุดที่เลือกจากหน้าร้าน: {ชื่อชุด}" (ชื่อใส่ด้วย `textContent`) ผู้ใช้ไม่ต้องเลื่อนหาการ์ดใน grid และขั้นที่ 1 ยังต้องทำตามปกติ
- ไม่พบ (R8.4): ตั้งข้อความ `#step2Error` เป็น "ไม่พบชุดที่เลือก กรุณาเลือกใหม่" แบบไม่เลื่อนจอและไม่ย้าย focus
  (helper ใหม่ `setFieldError(step, msg)`; `showFieldError()` เดิมเรียก `setFieldError()` แล้วค่อยเลื่อน/ย้าย focus)

CSS:

```css
.item-card.is-skeleton { cursor: default; box-shadow: var(--shadow); }
.item-card.is-skeleton .sk-img { display: block; aspect-ratio: 3 / 4; }
.item-card.is-skeleton .sk-img, .item-card.is-skeleton .sk-line {
  background: linear-gradient(90deg, #eeecf3, #f7f6fa, #eeecf3); background-size: 200% 100%; animation: shimmer 1.4s linear infinite;
}
.item-card.is-skeleton .sk-line { display: block; height: 12px; border-radius: 6px; margin: .35rem 0; }
.item-card.is-skeleton .sk-line.short { width: 55%; }
.load-error { grid-column: 1 / -1; display: grid; justify-items: start; gap: .5rem; }
```

สี gradient ใช้ค่าเดียวกับ `.skeleton span` เดิม; reduced-motion เดิมหยุด animation ให้เอง

### 7.2 R9: คำแนะนำรูปก่อนอัปโหลด

`public/tryon.html` ขั้นที่ 1: แทน `<p class="tip">` ด้วย (วางก่อน `#personZone`, R9.1):

```html
<details class="photo-tips" id="photoTips" open>
  <summary>รูปแบบไหนได้ผลดี</summary>
  <div class="tips-cols">
    <div>
      <p class="tips-head">ควร</p>
      <ul class="tips-list is-do">
        <li><svg …check… aria-hidden="true"></svg>เห็นเต็มตัว หรืออย่างน้อยครึ่งตัวบน</li>
        <li><svg …check…></svg>หันหน้าตรง ยืนตรง</li>
        <li><svg …check…></svg>มีคนเดียวในรูป</li>
        <li><svg …check…></svg>แสงสว่าง เห็นตัวชัด</li>
      </ul>
    </div>
    <div>
      <p class="tips-head">ไม่ควร</p>
      <ul class="tips-list is-dont">
        <li><svg …x… aria-hidden="true"></svg>มีของบังตัว เช่น กระเป๋า หรือกอดอก</li>
        <li><svg …x…></svg>รูปมืด เบลอ หรือถ่ายไกลมาก</li>
      </ul>
    </div>
  </div>
</details>
```

- ไอคอนเป็น SVG inline ขนาด 16 px `stroke="currentColor"` (check = path `M5 12.5l4.5 4.5L19 7.5` เดียวกับ `.advice-list.is-good`, x = `M6 6l12 12M18 6L6 18`) ไม่มีรูปถ่าย (การตัดสินใจข้อ 10)
- ไม่สื่อด้วยสีอย่างเดียว (R9.2): มีหัวข้อที่มองเห็นได้ "ควร" / "ไม่ควร" และรูปไอคอนต่างกัน (✓ / ✕) สีเป็นตัวเสริม (`--success` / `--danger` ซึ่งผ่าน 4.5:1 บนขาว)
- `<details open>` เป็นค่าเริ่มต้น; `setPersonFile()` พับ (`$('photoTips').open = false`) **ครั้งแรก** ที่เลือกรูปสำเร็จเท่านั้น (`state.tipsCollapsed`) ผู้ใช้เปิดใหม่เองได้ (R9.4)
- `<summary>` สูงอย่างน้อย 44 px (R12.5) และใช้ `:focus-visible` outline เดิม
- `.privacy-note` "รูปจะถูกลบอัตโนมัติภายใน 24 ชั่วโมง" อยู่ที่เดิมใต้ dropzone (R9.5)

ขั้นที่ 2 โหมด "อัปรูปชุดเอง" (R9.3): ข้อความ `<small>` ใน `#garmentZone` เปลี่ยนจาก "รูปชุดชัด ๆ เห็นทั้งตัวชุด" เป็น
"ใช้รูปที่มีคนใส่ชุดนี้ เห็นทั้งชิ้น จะได้ผลดีที่สุด" พร้อม HTML comment ว่าข้อความนี้ต้องตรงกับ `GARMENT_PHOTO_TYPE=model` ของ worker
(ถ้าเปลี่ยน worker เป็น `flat-lay` ต้องแก้ข้อความนี้ด้วย)

CSS:

```css
.photo-tips { margin-bottom: .9rem; border-radius: var(--radius-sm); background: var(--surface); box-shadow: var(--shadow); }
.photo-tips summary { min-height: 44px; display: flex; align-items: center; padding: 0 1rem; font-weight: 600; cursor: pointer; }
.tips-cols { display: grid; gap: .75rem; padding: 0 1rem 1rem; }
@media (min-width: 520px) { .tips-cols { grid-template-columns: 1fr 1fr; } }
.tips-head { font-weight: 600; font-size: .9rem; }
.tips-list { list-style: none; display: grid; gap: .3rem; font-size: .92rem; color: var(--text-muted); }
.tips-list li { display: flex; gap: .5rem; align-items: flex-start; }
.tips-list svg { flex: none; margin-top: .3rem; }
.tips-list.is-do svg { color: var(--success); }
.tips-list.is-dont svg { color: var(--danger); }
```

### 7.3 R10: ขั้นตอนและสิ่งที่ยังขาด

`renderPicks()` ใน `tryon.js` เป็นจุดเดียวที่รู้ทั้ง `state.input` และ `currentGarment()` จึงใช้เป็นที่อัปเดต:

- `$('step2').classList.toggle('is-done', !!(g && g.category))` (R10.1) คู่กับ `$('step1')` ที่ `setInput()` ทำอยู่แล้ว
- `.step.is-done .step-num` เพิ่มเครื่องหมาย ✓ (SVG data URI แบบเดียวกับ `.item-card[aria-pressed="true"]::after`) แทนตัวเลข และใส่
  `<span class="visually-hidden">เสร็จแล้ว</span>` ใน `.step-head` ผ่าน JS เพื่อไม่ใช้สีอย่างเดียว (R12.7)
- actionbar: เพิ่ม `<p class="actionbar-hint" id="submitHint"></p>` ระหว่าง `.picks` กับปุ่ม และ `#submitBtn` ได้ `aria-describedby="submitHint"` (R10.2)

| สถานะ | `#submitHint` |
|-------|---------------|
| ไม่มีทั้งรูปคนและชุด | "ยังไม่ได้เลือกรูปคนและชุด" |
| ไม่มีรูปคน | "ยังไม่ได้เลือกรูปคน" |
| ไม่มีชุด | "ยังไม่ได้เลือกชุด" |
| ครบ (R10.3) | "พร้อมแล้ว ใช้เวลาประมาณ 1 นาทีหลังถึงคิว" |

- ปุ่มยังกดได้เสมอ; ถ้าขาดข้อมูลใช้ `showFieldError()` เดิม (R10.4) ไม่ใช้ `disabled` ซ่อนเหตุผล
- ระหว่าง `POST /api/tryon` (`submit()`): ปุ่มเป็น "กำลังส่งรูป..." + `disabled` + `aria-busy="true"` และ guard `state.submitting` กันกดซ้ำ
  (รวมถึงจาก `#suggestBtn` และปุ่ม "ลองอีกครั้ง") คืนข้อความ "ลองชุดเลย" ใน `finally` (R10.5)
- Layout (R10.6): `.actionbar-inner` เป็น `.picks` | (`.actionbar-hint` บน + ปุ่มล่าง) ทำให้ actionbar สูงขึ้น ~1.4rem
  จึงเพิ่ม `padding-bottom` ของ `.page` จาก `7rem` เป็น `8.5rem` และคง `calc(.75rem + env(safe-area-inset-bottom))` เดิม

```css
.actionbar-main { flex: 1; display: grid; gap: .25rem; }
.actionbar-hint { font-size: .82rem; color: var(--text-muted); line-height: 1.4; }
.actionbar-hint.is-ready { color: var(--success); }
```

### 7.4 R11: กู้คืนจาก error และ timeout

`showPageError(msg, opts)` ใน `tryon.js` ขยายจากเดิม:

- ข้อความใส่ด้วย `textContent` ใน `<p>` ภายใน `#pageError` (R11.6) แล้วต่อด้วยปุ่ม action (ถ้ามี) ภายในกล่องเดียวกัน
  บนมือถือ error และปุ่มจึงอยู่ด้วยกันด้านบน กดได้ในแตะเดียว (R11.1)
- `#pageError` ได้ `tabindex="-1"`; หลังแสดงเรียก `focus()` (R11.5) แทน `window.scrollTo({ top: 0 })` (focus เลื่อนจอให้เอง)
- `submit()` เก็บ `state.lastSubmit = { input, garment }` ทุกครั้ง ปุ่ม "ลองอีกครั้ง" เรียก `submit(state.lastSubmit.input, state.lastSubmit.garment)`

ตาราง recovery (หน้าเว็บเลือกจาก `errorCode` เท่านั้น ไม่เทียบข้อความไทย, การตัดสินใจข้อ 9):

| ที่มา | `errorCode` | ข้อความ | Action |
|-------|-------------|---------|--------|
| job `failed` | `classify_failed` | `data.error` | ไม่มีปุ่มลองอีกครั้ง: `setMode('upload')`, ใส่ `.chips.is-attention` ที่ `#categoryChips`, focus chip "เสื้อ" (R11.2) |
| job `failed` | `sample_image` | `data.error` | ปุ่ม "เลือกชุดอื่น": ล้าง `state.item`, ไปขั้นที่ 2 |
| `POST /api/tryon` 400 | `base_expired` | `data.error` | `setInput(null)`, ไปขั้นที่ 1, focus `#personFile` (R11.3) |
| job `failed` | `generate_failed` / ไม่มี / ไม่รู้จัก | `data.error` | ปุ่ม "ลองอีกครั้ง" (R11.1) |
| timeout | - | `timeoutMessage(job)` (§6.6) | ปุ่ม "ลองอีกครั้ง" (R11.1, R11.4) |
| `POST /api/tryon` network | - | "เชื่อมต่อไม่ได้ ตรวจอินเทอร์เน็ตแล้วลองอีกครั้ง" (เดิม) | ปุ่ม "ลองอีกครั้ง" |
| `POST /api/tryon` 400/413 อื่น | - | `data.error` (เดิม) | ไม่มีปุ่ม (ผู้ใช้ต้องแก้ข้อมูลก่อน) |

```css
.notice.error .notice-actions { margin-top: .6rem; display: flex; gap: .5rem; flex-wrap: wrap; }
.chips.is-attention .chip span { border-color: var(--accent); box-shadow: 0 0 0 3px var(--accent-soft); }
```

`.is-attention` ถูกเอาออกเมื่อผู้ใช้เลือก chip (handler `change` เดิมของ `#categoryChips` ที่เรียก `clearFieldError('step2')`)

### 7.5 R12: Focus และ label

ลำดับ focus เมื่อเปลี่ยน view (`showView(name, focusTarget)`):

| เปลี่ยนไป | Focus ไปที่ | Requirement |
|-----------|-------------|-------------|
| fitting | `#fitting-title` (`tabindex="-1"`) | R12.1 |
| result | `#result-title` (เดิม) | - |
| form (มี `#pageError` แสดง) | `#pageError` | R11.5, R12.2 |
| form (จาก "ยกเลิก", "ลองชิ้นอื่นแทน", "ใส่ชิ้นต่อไป") | `#step2-title` ถ้ามีรูปคนแล้ว ไม่อย่างนั้น `#step1-title` (ทั้งคู่ได้ `tabindex="-1"`) | R12.2 |
| form (จาก "เปลี่ยนรูปคน") | `#step1-title` | R12.2 |

ใช้ `focus({ preventScroll: true })` แล้ว `scrollIntoView` ตามเดิม เพื่อคุมการเลื่อนจอเอง

`showFieldError(step, msg)` (R12.3): หลัง `setFieldError()` ย้าย focus ไป control แรกที่ต้องแก้:
- `step1` → `#personFile` (input ที่ visually hidden ยังรับ focus ได้ และ `.dropzone:has(input:focus-visible)` แสดง outline เดิม)
- `step2` โหมด catalog → `.item-card` ใบแรก; โหมด upload ไม่มีไฟล์ → `#garmentFile`; ไม่มีประเภท → `#categoryChips input` ตัวแรก
- control เหล่านี้ได้ `aria-describedby="step1Error"` / `"step2Error"` เพื่อให้ screen reader อ่าน error คู่กับ control

Slider (R12.4) แก้ `initCompare()` ใน `public/js/ui.js`:

```js
const set = () => {
  root.style.setProperty('--pos', range.value + '%');
  // .compare-after is clipped from the left by --pos: the "after" photo shows (100 - value) %
  range.setAttribute('aria-valuetext', `เห็นรูปหลังลองชุด ${100 - Number(range.value)} เปอร์เซ็นต์`);
};
```

`showResult()` ตั้ง `value = 50` โดยตรง จึงต้อง dispatch `input` event (หรือเรียก `set`) หลังตั้งค่า เพื่อให้ `aria-valuetext` ตรง
ผลข้างเคียง: slider ใน hero ของ `index.html` ได้ `aria-valuetext` ด้วยโดยไม่แก้ไฟล์ `index.html`

`alt` (R12.6):

| รูป | `alt` |
|-----|-------|
| `#personPreview` | "รูปคนที่เลือก" (เดิม) |
| `#fittingPerson` | "รูปคนที่กำลังลองชุด" |
| `#fittingGarment` | "ชุดที่กำลังลอง" |
| `#beforeImage` | "รูปก่อนลองชุด" (เดิม) |
| `#afterImage` | "รูปหลังลองชุด" |
| `#resultGarmentImg` | `รูปชุด ${g.name}` ตั้งด้วย `setAttribute` (ไม่ใช่ `innerHTML`) |
| การ์ดใน `#itemGrid` ของ `tryon.html`, thumbnail ใน `.picks`, รูปใน `.advice-suggest` | `alt=""` (มีชื่ออยู่ในข้อความข้าง ๆ แล้ว) |

R12.5: ปุ่มใหม่ทั้งหมดใช้ `.btn` (สูง 48 px) หรือ `min-height: 44px`; `:focus-visible` outline เดิมใช้กับทุก element
R12.7: สถานะที่เดิมใช้สีอย่างเดียวได้ตัวช่วยอื่น: ขั้นเสร็จ (✓ + "เสร็จแล้ว"), ชุดที่เลือก (✓ เดิม + `aria-pressed`), คะแนน advice (ตัวเลขเดิม)
ข้อความใหม่ทั้งหมดใช้ `--text`, `--text-muted` (6.6:1), `--accent-ink` บน `--accent-soft`, `--danger` บน `--danger-soft` ตามที่ไฟล์ CSS ใช้อยู่

### 7.6 R13: หน้าผลลัพธ์

`showResult(job)` ใน `tryon.js`:

1. ตั้ง `aspect-ratio` ของ `#resultCompare` จาก `$('fittingPerson').naturalWidth / naturalHeight` **ก่อน** ตั้ง `after.src` (R13.1)
   ใช้ได้เพราะ `TryOnPipeline.__call__` คืนภาพผ่าน `self.resize_pad_fn.unpad(img)` สัดส่วนผลลัพธ์จึงเท่ารูปคนที่ส่งเข้าไป
   `after.onload` เดิมยังตั้งค่าซ้ำจากรูปจริง (ถ้าต่างเล็กน้อยก็ไม่กระโดดมาก)
2. ใส่ `.compare.is-loading` ระหว่างรอ (`#afterImage` ซ่อนด้วย `opacity: 0` และพื้นหลัง shimmer เดียวกับ skeleton) เอาออกใน `onload`
3. `after.onerror` (R13.2): แสดง `<div class="compare-error" role="alert">` ใน `.compare`: "โหลดรูปไม่สำเร็จ" + ปุ่ม `.btn-ghost` "โหลดใหม่"
   ปุ่มเรียก `GET /api/tryon/:id` ใหม่เพื่อรับ presigned URL ใหม่ (อายุ 3600 s) แล้วตั้ง `job.resultUrl` และ `after.src` ใหม่
4. `.result-lead` เปลี่ยนเป็น "ลากเส้นกลางภาพ หรือกดลูกศรซ้าย/ขวา เพื่อเทียบก่อนและหลัง" (R13.3, native range เดิม)
5. ลำดับ DOM ใน `#viewResult`: `.compare` → `.result-garment` → `.result-actions` → `#advice`
   (ย้าย `.result-actions` ขึ้นมาก่อน advice เพื่อให้ skeleton ของ advice ไม่ดันปุ่ม "บันทึกรูป" ลง, R13.6)
   รูปและปุ่มยังแสดงทันทีที่ `status='done'` เหมือนเดิม

ปุ่ม "บันทึกรูป" (`#saveBtn` handler, R13.4, R13.5):

| ช่วง | ปุ่ม | `#saveStatus` (`role="status"`, ใหม่ ใต้ `.result-actions`) |
|------|------|-----------------------------------------------------------|
| กำลังทำ | "กำลังบันทึก..." + `disabled` | - |
| `fetch` + `blob` สำเร็จ | กลับเป็น "บันทึกรูป" | "บันทึกแล้ว (tryon-result.jpg)" |
| `fetch` ไม่ได้ (ข้าม origin ไม่มี CORS) | กลับเป็น "บันทึกรูป" | "กดค้างที่รูปแล้วเลือกบันทึกรูป" แล้วจึง `window.open(url, '_blank', 'noopener')` |
| `window.open` ถูก popup blocker กัน (คืน `null`) | - | ข้อความเดิม + ลิงก์ `<a href target="_blank" rel="noopener">เปิดรูปในแท็บใหม่</a>` (URL ใส่ด้วย `href` property) |

```css
.compare.is-loading { background: linear-gradient(90deg, #eeecf3, #f7f6fa, #eeecf3); background-size: 200% 100%; animation: shimmer 1.4s linear infinite; }
.compare.is-loading .compare-after { opacity: 0; }
.compare-error { position: absolute; inset: auto 1rem 1rem; display: grid; gap: .5rem; justify-items: center;
  padding: .75rem; border-radius: var(--radius-sm); background: var(--surface); box-shadow: var(--shadow); }
.save-status { text-align: center; font-size: .9rem; color: var(--text-muted); min-height: 1.5em; }
```

### 7.7 R14: ปุ่ม layering

`public/tryon.html` `.result-actions`:

```html
<div class="result-actions">
  <button type="button" class="btn btn-primary" id="saveBtn">บันทึกรูป</button>
  <div class="result-action">
    <button type="button" class="btn btn-ghost" id="layerBtn" aria-describedby="layerHint">ใส่ชิ้นต่อไปบนลุคนี้</button>
    <p class="action-hint" id="layerHint">ใส่ทับลุคนี้ เช่น เสื้อแล้วต่อด้วยกางเกง</p>
  </div>
  <div class="result-action">
    <button type="button" class="btn btn-ghost" id="againBtn" aria-describedby="againHint">ลองชิ้นอื่นแทน</button>
    <p class="action-hint" id="againHint">เริ่มจากรูปเดิม เปลี่ยนเป็นชิ้นอื่น</p>
  </div>
  <div class="result-action">
    <button type="button" class="btn btn-ghost" id="newPersonBtn" aria-describedby="newPersonHint">เปลี่ยนรูปคน</button>
    <p class="action-hint" id="newPersonHint">เริ่มใหม่ด้วยรูปคนอื่น</p>
  </div>
</div>
```

- `#saveBtn` เป็น `.btn-primary` ปุ่มเดียวในกลุ่ม ที่เหลือ `.btn-ghost` (R14.5, ตรงกับ HTML เดิม) ปุ่ม `#suggestBtn` อยู่ใน `#advice` ไม่ใช่ในกลุ่มนี้
- CSS เดิม `.result-actions #layerBtn { grid-column: 1 / -1; }` เปลี่ยนเป็น `.result-actions .result-action:first-of-type`
- helper ใหม่ `clearGarment()`: `state.item = null`, การ์ดทั้งหมด `aria-pressed="false"`, revoke `state.garmentUrl`, `state.garment = null`,
  `#garmentFile.value = ''`, เอา `.has-file` ออกจาก `#garmentZone`, chip กลับเป็น `auto`, `setMode('catalog')`
- `#layerBtn` (R14.2): `setInput(latestLook(state.job))` + `clearGarment()` → ฟอร์ม → focus `#step2-title`; `#baseNote` แสดงจาก `setInput()` เดิม
- `#againBtn` (R14.3): `setInput(state.job.input)` + `clearGarment()` → ฟอร์ม → focus `#step2-title`
- `latestLook(job)` เก็บ `category: job.garment.category` เพิ่ม (หลัง `auto` ถูกแทนด้วยค่าที่ AI ดูแล้วใน `poll()` เดิม)

บอกล่วงหน้าว่าใส่ทับหรือใส่แทน (R14.4, R14.6): `<p class="base-note" id="layerPreview" hidden>` ในขั้นที่ 2 อัปเดตใน `renderPicks()`
เมื่อ `state.input.kind === 'base'` และมี `currentGarment()`:

| เงื่อนไข (`layersOn(state.input.category, g.category)` เดิม) | ข้อความ |
|---------------------------------------------------------------|---------|
| `g.category === 'auto'` | "จะรู้ว่าใส่ทับหรือใส่แทนหลัง AI ดูประเภทชุดแล้ว" |
| `layersOn(...) === true` | "ชิ้นนี้จะใส่ทับลุคเดิม" |
| `layersOn(...) === false` | "ชิ้นนี้จะใส่แทน{CATEGORY_LABEL[base]}เดิมในลุคนี้" |

`layersOn()` เทียบกับชิ้นล่าสุดของลุคเท่านั้น (กฎเดิมใน `tryon.js`) ข้อความนี้จึงอธิบายระดับเดียวกับกฎ

```css
.result-action { display: grid; gap: .2rem; }
.action-hint { font-size: .82rem; color: var(--text-muted); text-align: center; line-height: 1.4; }
```

### 7.8 R15: ฟอร์มร้านค้า (`public/shop.html`)

ย้าย helper จาก `tryon.js` ไป `ui.js` เพื่อใช้ร่วมกัน (ข้อความเดียวกันทั้งสองหน้า, R15.1):
- `checkImageFile(file)` (เดิมคือ `checkFile()` + `MAX_BYTES` + `TYPES`) คืน "รองรับเฉพาะรูป JPG, PNG หรือ WEBP" / "รูปใหญ่เกิน 8 MB ลองย่อรูปก่อน" / `null`
- `wireDropzone(zone, input, onFile)` (เดิมใน `tryon.js`) ใช้กับ `#imageZone` ใน `shop.html` ด้วย (R15.2)

Error รายช่อง (R15.3):

| ช่อง | element ใหม่ | control ที่ได้ `aria-describedby` | ข้อความ |
|------|--------------|-----------------------------------|---------|
| รูป | `<p class="field-error" id="imageError" role="alert">` | `#imageFile` | ผลของ `checkImageFile()` หรือ "เลือกรูปชุดก่อน" |
| ชื่อ | `#nameError` | `#name` (`"nameError nameCount"`) | "ใส่ชื่อชุด" |
| ประเภท | `#categoryError` | radio ตัวแรกใน fieldset | "เลือกประเภทของชุด" |
| ราคา | `#priceError` | `#price` | "ใส่ราคาเป็นตัวเลข 0 ขึ้นไป" |

- submit ตรวจทุกช่อง แสดง error ทุกช่องที่ผิด แล้ว focus ช่องแรกที่ผิด; error ของช่องหายเมื่อแก้ช่องนั้น (`input`/`change`)
- `#formNotice` เหลือไว้สำหรับผลจาก server (สำเร็จ หรือ error ที่ไม่ผูกกับช่อง) ส่วน `413` แสดงที่ `#imageError` ว่า "รูปใหญ่เกิน 8 MB ลองย่อรูปก่อน"
- ตัวนับ (R15.4): `<small class="field-hint" id="nameCount">เหลือ 80 ตัวอักษร</small>` ใต้ `#name` อัปเดตใน `input` event
  ไม่ใส่ `aria-live` (จะถูกอ่านทุกตัวอักษร) แต่ผูกด้วย `aria-describedby` จึงถูกอ่านเมื่อ focus ช่อง
- สำเร็จ (R15.5): คงข้อความ `เพิ่ม "{name}" แล้ว ลูกค้าลองใส่ได้ทันที` เดิม (ใส่ด้วย `textContent` ผ่าน `notice()` เดิม), `URL.revokeObjectURL()` ของ preview,
  `removeAttribute('src')`, เอา `.has-file` ออก และ revoke URL เก่าทุกครั้งที่เปลี่ยนรูปด้วย

```css
.field-hint { display: block; margin-top: .3rem; font-size: .85rem; color: var(--text-muted); }
```

---

## 8. Local mode (`src/mockWorker.js`)

เป้าหมาย: `node server.js` (`STORE=local`) และ `npm test` เห็น progress, heartbeat, cancel และ `errorCode` รูปแบบเดียวกับ worker จริง (R1.5, R4.2, R16.7)
จังหวะเดิมตาม steering ยังอยู่: poll ทุก 2 วินาที, "สร้างภาพ" ~3 วินาที, คืนรูปคนเป็นผลลัพธ์, advice ตามมาอีก ~2 วินาที, `auto` → `one-piece`

### 8.1 Heartbeat

- `start()`: เขียน `store.saveWorkerStatus({ updatedAt: Date.now(), busy: false, startedAt, steps: MOCK_STEPS })` ทันที แล้ว `setInterval` ทุก 30 วินาที (`heartbeatId`)
- `processJob()` ตั้ง `busy: true` ตอนเริ่มและ `false` ตอนจบ (เขียนทันทีเหมือน `set_busy()` ของ worker)
- `stop()`: `clearInterval` ทั้ง `intervalId` และ `heartbeatId` ไม่ลบ `data/worker.json` (heartbeat จะเก่าเองแล้วกลายเป็น offline หลัง 90 วินาที เหมือนของจริง)

### 8.2 ลำดับจำลองใน `processJob()`

| เวลา (ประมาณ) | การเขียนผ่าน `store.updateJob()` |
|---------------|----------------------------------|
| 0 ms | `{ status: 'processing', startedAt, progress: { stage: 'loading', … } }` |
| +300 ms | ถ้า `auto`: `{ progress: classifying }` แล้ว +500 ms `{ category: 'one-piece' }` |
| ถัดไป | อ่าน job ใหม่ด้วย `store.getJob(id)` ถ้า `status === 'cancelled'` → จบโดยไม่เขียนอะไร (R16.4) |
| +300 ms | `{ progress: preparing }` |
| 10 × 200 ms | `{ progress: { stage: 'generating', step: i, total: MOCK_STEPS } }` โดย `MOCK_STEPS = 10` (`total` มาจากความยาว array ที่วน เหมือน worker จริง) |
| +200 ms | `{ progress: uploading }` แล้วคัดลอกรูปคนเป็นผลลัพธ์ (เดิม) |
| ถัดไป | `{ status: 'done', resultKey, adviceStatus: 'pending', progress: advice }` |
| +2000 ms | advice ตัวอย่าง (เดิม) |

รวมช่วง processing ≈ 3 วินาทีตาม steering; การเขียนทุก step ใน local ไม่ต้อง throttle เพราะเขียนไฟล์ในเครื่อง

- `updateJob()` ของ `local.js` อ่านไฟล์ใหม่ทุกครั้งแล้ว merge `patch` การเขียน progress (ที่ไม่มี `status` ใน patch) จึงไม่ทับ `status='cancelled'`
- งานที่ cancelled ตอน `pending` ไม่ถูกหยิบเพราะ `getOldestPendingJob()` กรอง `status === 'pending'` (R16.3)
- หาไฟล์รูปคนไม่เจอ: `{ status: 'failed', error: 'ไม่พบรูปคน', errorCode: 'generate_failed' }` (R3.9)
- กัน `processJob()` ซ้อน: `setInterval` 2 วินาทีกับงานที่ยาว ~5 วินาทีทำให้ tick ถัดไปเริ่มระหว่างงานเดิม ใส่ flag `running` ให้ tick ที่ซ้อนกลับทันที
  (worker จริงทำทีละงานอยู่แล้ว; เดิมไม่เกิดปัญหาเพราะงานถูกตั้ง `processing` ก่อน แต่ heartbeat `busy` ต้องตรงกับความจริง)

---

## 9. Error handling

| จุด | ความล้มเหลว | พฤติกรรม | Requirement |
|-----|-------------|----------|-------------|
| Worker `ProgressWriter` | `aws s3 cp` ล้มเหลว / timeout | log `progress write failed`, สร้างภาพต่อ, job ไม่ `failed` | R2.3 |
| Worker `Heartbeat` | เขียน `status/worker.json` ไม่ได้ | log แล้วลองใหม่รอบถัดไป; server เห็น offline หลัง 90 s ถ้าล้มต่อเนื่อง | R4.1 |
| Worker `CancelProbe` | อ่าน job ไม่ได้ / เกิน 5 s | ถือว่าไม่ถูกยกเลิก ทำงานต่อ | R16.4 |
| Worker generate | exception ใด ๆ | `writer.close()` → `failed` + `errorCode` + ข้อความตามกฎ `UserError` | R2.4, R3.9 |
| Worker main loop | network / credentials หมดอายุ | เดิม: `print('error:', e)` แล้ว `sleep(10)` | - |
| Server `liveInfo()` | list `queue/` หรืออ่าน heartbeat ไม่ได้ | ตัด field นั้นออก ตอบ 200 ตามปกติ | R3.7 |
| Server cancel | ลบ marker ไม่ได้ | ยังตอบ 200 (worker ลบ marker เองที่ cancel check 1) | R16.2 |
| Server routes | error อื่น | `500 { error: 'เกิดข้อผิดพลาดภายในเซิร์ฟเวอร์' }` ไม่เปิดเผยรายละเอียด (convention เดิม) | - |
| Page poll | network / 5xx | poll ต่อ; ≥ 3 ครั้งติดกันแสดง "การเชื่อมต่อสะดุด กำลังลองใหม่" | R6.7 |
| Page poll | 404 | หยุด แสดง "ไม่พบงานนี้แล้ว ลองอีกครั้ง" + ปุ่มลองอีกครั้ง | R11.1 |
| Page cancel | request ล้มเหลว | เงียบ (best effort) งานยังอยู่ในคิวและ worker ทำตามปกติ เหมือนพฤติกรรมก่อนมี cancel | R7.5 |
| Page items | `!res.ok` / ไม่ใช่ array | สถานะผิดพลาด + "ลองอีกครั้ง" | R8.2 |
| Page result image | `onerror` (URL หมดอายุ) | "โหลดรูปไม่สำเร็จ" + "โหลดใหม่" (ขอ URL ใหม่) | R13.2 |
| Page API fields หาย | server/worker เก่า | fallback: indeterminate bar, "กำลังรอคิว", "กำลังลองชุดให้" | R6.4, R6.5 |

---

## 10. Security

- **ไม่มี inbound port ใหม่ที่ worker** (R4.5): heartbeat, progress และ cancel probe ใช้ AWS CLI ออก HTTPS ไป S3 เหมือนเดิม; Ollama ยังเป็น `localhost`
- **S3 ยัง private**: ไม่แก้ `PublicAccessBlockConfiguration` ใน `deploy/infra.yaml`; `status/worker.json` อ่านโดย EC2 ผ่าน `LabInstanceProfile` เท่านั้น;
  client เห็นรูปผ่าน presigned URL (`imageUrl()`) เหมือนเดิม
- **ตรวจ id เป็น UUID**: `getJob()` ใน `aws.js` ใช้ `UUID_RE` อยู่แล้ว และ `cancelJob()` เรียกผ่าน `getJob()` ทำให้ `:id` ไม่ชี้ออกนอก prefix `jobs/` ได้;
  marker key ที่ลบสร้างจาก `job.createdAt` และ `job.id` ที่อ่านจาก S3 (ไม่ใช่จาก URL ตรง ๆ); local mode หา id ด้วย `find()` ไม่มี path จาก input
- **ไม่ส่งข้อมูลภายในให้ client** (R3.6): response ยัง whitelist field; ไม่มี S3 key, bucket, heartbeat object หรือ id ของงานอื่น; `queuePosition` เป็นตัวเลขอย่างเดียว
- **ไม่มี secret ใน code หรือ client**: server ใช้ SDK default provider chain, worker ใช้ `AWS_PROFILE` เดิม; ไม่มีค่าใหม่ที่เป็นความลับ
- **XSS**: ข้อความใหม่ทั้งหมดเป็นข้อความคงที่หรือใส่ด้วย `textContent`; ข้อความจาก API/ร้านค้าใน `innerHTML` ผ่าน `esc()` (R11.6); URL ใส่ผ่าน property (`src`, `href`)
- **Cancel ไม่มี auth**: เหมือน `GET /api/tryon/:id` ผู้ที่รู้ job id (UUID v4 สุ่ม 122 bit ที่ได้จาก `202` ของตัวเอง) เท่านั้นที่ยกเลิกได้;
  ผลเสียสูงสุดคือยกเลิกงานของตัวเอง ไม่กระทบข้อมูลอื่น และยกเลิกงานที่เสร็จแล้วไม่ได้ (`409`)
- **ข้อมูลส่วนตัว**: ไม่มีข้อมูลใหม่ที่เป็นของลูกค้า `progress` เป็นตัวเลข/ชื่อ stage อยู่ใน `jobs/` ที่หมดอายุใน 1 วันเหมือนเดิม; heartbeat มีแค่เวลาและ flag

---

## 11. Performance

### 11.1 Worker (R2.5: ช้าลงไม่เกิน 5%)

| แหล่งเวลาเพิ่มบน main thread | ขนาด | เหตุผล |
|------------------------------|------|--------|
| `ProgressWriter.set()` ในทุก step | ไมโครวินาที | แค่ lock + `notify()` |
| ตัวห่อ `tqdm`: `list(iterable)` | ไมโครวินาที | คู่ timestep ~30 คู่ |
| `CancelProbe` | ~0 | อ่าน S3 ซ้อนกับ DWPose + human parsing; รอเฉพาะเมื่อ probe ช้ากว่า preparing |
| `writer.close()` ก่อน `done` | 0 ถึง ~1 s (เฉลี่ยต่ำ) | รอเฉพาะเมื่อมี write กำลังส่ง; write ~0.5-1 s ห่างกัน ≥ 3 s |
| ย้าย `category` ไปรวมกับ write `preparing` | **ลด** ~0.5-1 s เมื่อ `auto` | เดิมเป็น `save_job()` sync |

- AWS CLI ใน thread อื่นใช้ CPU เล็กน้อยต่อครั้ง (spawn `aws.exe`) ประมาณ 1 ครั้งต่อ 3 วินาทีระหว่าง generate ไม่ใช้ GPU
- จำนวน write ต่อ job: เดิม 4-5 ครั้ง ใหม่ ≈ 4 + (เวลา generate / 3 s) + จำนวน stage เช่น generate 30 s → ~17 PUT (ค่าใช้จ่าย S3 PUT ระดับเศษสตางค์ต่อวัน)
- วัดผล: §12.3

### 11.2 Server

- ต่อ 1 poll ของงาน `pending`/`processing`: `GetObject` job (เดิม) + list `queue/` และ `GetObject` heartbeat ที่ถูก cache 5 s ต่อ process
  ดังนั้นต่อ process มี list ≤ 12 ครั้ง/นาที และอ่าน heartbeat ≤ 12 ครั้ง/นาที ไม่ขึ้นกับจำนวนลูกค้า (R3.4)
- งานที่ `done` แล้วไม่เรียก `liveInfo()` จึงไม่มี call เพิ่มระหว่างรอ advice
- `listKeys('queue/')` เดิม paginate ทีละ 1000 key คิวปกติมีไม่กี่ key

### 11.3 Browser

- poll ทุก 1.5 s เท่าเดิม; response ใหญ่ขึ้นไม่กี่สิบ byte
- `tick()` ทำงานน้อยลง (อัปเดตเวลาอย่างเดียว); bar ใช้ `transform` (composited) และ `transition` เดิม

---

## 12. Testing strategy

### 12.1 Unit / API tests (`test/api.test.js`, `node:test`, local mode)

เพิ่มใน **ไฟล์เดิม** ไม่สร้างไฟล์ test ใหม่ที่เปิด server: `node --test` รันแต่ละไฟล์ใน process แยกพร้อมกัน และทุกไฟล์จะเขียนทับ
`data/jobs.json` (ตาม `test.before()` เดิม) ซึ่งจะชนกัน ยกเว้น test ที่ไม่แตะ `data/` (เช่น parity test) แยกไฟล์ได้

| Test | ขั้นตอน | ตรวจ | Requirement |
|------|---------|------|-------------|
| progress ครบลำดับ | ส่งงาน `category=top` แล้ว poll ทุก 200 ms เก็บ `progress.stage` ที่เห็น | เห็น `generating` พร้อม `0 <= step <= total`, `total > 0`; ลำดับ stage ไม่ถอย; จบที่ `done` | R1.1, R1.2, R1.5, R3.1 |
| ไม่มี classifying เมื่อไม่ใช่ auto | test เดียวกัน | ไม่เห็น `classifying` | R1.3 |
| timestamps | หลัง `processing` | มี `createdAt`, `startedAt` และ `startedAt >= createdAt` | R1.9, R3.1 |
| field เดิมยังอยู่ | job ที่ `done` | `id`, `status`, `category`, `resultUrl`, `adviceStatus` ชื่อเดิม | R3.5 |
| queue position | `mockWorker.stop()`, ส่ง 2 งาน | งานที่ 2 ได้ `queuePosition === 1`, งานแรก `0`; จากนั้น cancel ทั้งคู่แล้ว `mockWorker.start()` | R3.2 |
| workerOnline | หลัง `start()` → `true`; `store.saveWorkerStatus({ updatedAt: Date.now() - 120000, busy: false })` → `false`; ลบ `data/worker.json` → `null`; คืนค่าเดิมท้าย test | ค่า tri-state | R4.3, R4.4 |
| cancel pending | `stop()`, ส่งงาน, `POST …/cancel` | `200 { status: 'cancelled' }`; GET ได้ `cancelled`; เรียกซ้ำได้ `200`; หลัง `start()` 3 s ยัง `cancelled` | R16.1, R16.3, R16.5, R16.7 |
| cancel งานที่จบแล้ว | ใช้ job ที่ `done` จาก test แรก | `409` + `error` ภาษาไทย | R16.5 |
| cancel id ผิด | `POST /api/tryon/not-a-uuid/cancel` | `404 { error: 'ไม่พบงานที่ค้นหา' }` | R16.6 |
| errorCode | `store.createJob(...)` แล้ว `store.updateJob(id, { status: 'failed', error, errorCode: 'classify_failed' })` ใน tick เดียวกัน (mockWorker หยิบเฉพาะใน timer จึงแทรกไม่ได้) | GET ได้ `errorCode` คู่ `error` | R3.9 |
| base_expired | `POST /api/tryon` ด้วย `baseJobId` ที่ไม่มีอยู่ | `400` + `errorCode: 'base_expired'` | R11.3 |
| ไม่รั่วข้อมูล | ทุก response ใน test | ไม่มี key `personKey`, `garmentKey`, `resultKey` | R3.6 |
| store parity (ไฟล์แยกได้ เช่น `test/store-parity.test.js`) | ตั้ง `process.env.BUCKET = 'parity-test'` แล้ว `require` ทั้ง `local.js` และ `aws.js` (สร้าง `S3Client` ไม่เรียก network) | `Object.keys()` ตรงกัน | R3.8 |

หมายเหตุ: `require('../src/store/local')` สร้าง `data/` และ seed สินค้าเมื่อโหลด (พฤติกรรมเดิม) parity test จึงยังแตะ `data/items.json`
ถ้าไม่ต้องการ ให้รวม parity test ไว้ใน `test/api.test.js` แทน (ตัดสินใจตอนทำ tasks)

### 12.2 Front-end (ไม่มี test framework ฝั่ง browser ตาม steering) ตรวจด้วยมือใน local mode

1. `node server.js` เปิด `tryon.html` บนจอ 360×640: เห็นคิว → stage → "ขั้นที่ x จาก 10" → ผลลัพธ์; bar ไม่ถอย ไม่เต็มก่อนได้รูป
2. รัน server โดยไม่ start mockWorker (เช่น PowerShell: `$env:STORE='local'; node -e "require('./server.js').listen(3000)"`): เห็น "กำลังรอคิว" + indeterminate,
   ไม่มีคำเตือน offline ถ้าไม่มี `data/worker.json`; แก้ `updatedAt` ในไฟล์ให้เก่า > 90 s → เห็นคำเตือน offline
3. กด "ยกเลิก" ขณะรอคิว: กลับฟอร์มทันที รูป/ชุดยังอยู่; `data/jobs.json` เป็น `cancelled`
4. DevTools → offline 5 วินาทีระหว่างรอ: เห็น "การเชื่อมต่อสะดุด กำลังลองใหม่" แล้วหายเมื่อกลับมา
5. ใช้ DevTools → Network request blocking กับ `/api/items` (fetch ล้มเหลว) และ override response เป็น `500` (`!res.ok`): ทั้งสองกรณีเห็นข้อความผิดพลาด + "ลองอีกครั้ง" ไม่ใช่ "ยังไม่มีชุด"
6. keyboard อย่างเดียว: Tab ผ่านทุก control, focus ย้ายตาม §7.5, slider เลื่อนด้วยลูกศรและได้ยิน `aria-valuetext`
7. NVDA (Windows) หรือ TalkBack (Android): ได้ยินการเปลี่ยน stage/คิว แต่ไม่ได้ยินทุก step
8. `prefers-reduced-motion: reduce` (DevTools Rendering): ไม่มี animation ต่อเนื่องใน bar, skeleton และ scan
9. Lighthouse / axe: contrast ของข้อความใหม่ ≥ 4.5:1

### 12.3 Worker และ live site (aws)

1. **R2.5**: ก่อนแก้ รัน 5 งาน `STEPS=30` รูปชุดเดิม จด `done {id} in Xs`; หลังแก้รัน 5 งานเดิม ค่าเฉลี่ยต้องไม่เกิน 1.05 เท่า
2. ตัวห่อ `tqdm` ทำงาน: log ของ worker และ `aws s3 cp s3://$env:BUCKET/jobs/{id}.json -` ระหว่างสร้างภาพเห็น `generating` และ `total` ตรงกับจำนวนรอบจริง
3. Heartbeat: `aws s3 cp s3://$env:BUCKET/status/worker.json -` เห็น `updatedAt` ใหม่ทุก ≤ 30 s; ปิด worker → หน้าเว็บเตือน offline ภายใน ~90 s
4. Cancel: ส่งงานตอน worker ปิด, กดยกเลิก, `aws s3 ls s3://$env:BUCKET/queue/` ไม่มี marker ของงานนั้น; เปิด worker ไม่ประมวลผลงานนั้น
5. Cancel ระหว่าง `preparing`: worker log `cancelled {id}` และไม่มี `result/{id}.jpg`
6. R2.3: ตัดเน็ตเครื่อง worker 10 วินาทีระหว่าง `generating` งานยังจบ `done` (ถ้า S3 กลับมาก่อน write สุดท้าย) และ log มี `progress write failed`
7. ความเข้ากันได้: server ใหม่ + worker เก่า → หน้าเว็บใช้ fallback (indeterminate, "กำลังลองชุดให้") ไม่มีคำเตือนผิด (`workerOnline: null`)
8. ทดสอบบนมือถือจริงผ่าน URL ของ EC2 (port 80): flow เต็มตั้งแต่เลือกรูปถึงบันทึกรูป

---

## 13. ข้อจำกัดที่ยอมรับและลำดับการ deploy

### 13.1 ข้อจำกัดที่ยอมรับ

- **Worker ตัวเดียว** (shortcut เดิม): การนับ `busy` และการเขียน job ทั้ง object สมมติว่ามี writer ฝั่ง worker ตัวเดียว
- **Lost update ระหว่าง cancel กับ write ของ worker**: S3 ไม่มี conditional write ใน design นี้ ทั้ง server (`updateJob()` = read-modify-write)
  และ worker เขียน `jobs/{id}.json` ทั้ง object ถ้าลูกค้ากดยกเลิกในช่วงที่ worker เพิ่งเริ่มงาน (ระหว่าง `processing` ถึง probe อ่าน job, ปกติ 1-3 วินาที)
  write ของ worker อาจทับ `cancelled` ผลคือ worker ทำงานนั้นจนจบ ลูกค้าไม่เห็นผลเพราะออกจากหน้ารอแล้ว และไฟล์หมดอายุใน 1 วัน
- **ยกเลิกหลัง diffusion เริ่ม**: ไม่หยุดกลาง loop (ไม่แก้ package) worker เขียน `done` ทับ `cancelled`
- **marker กำพร้า** ทำให้ `queuePosition` มากกว่าจริงชั่วคราว (การตัดสินใจข้อ 6)
- **นาฬิกาต่างเครื่อง**: `ageMs` และ online/offline เทียบ `updatedAt` จากนาฬิกาเครื่องบ้านกับนาฬิกา EC2 (ทั้งคู่ sync NTP ปกติ) เกณฑ์ 60/90 วินาทีเผื่อความคลาดเคลื่อนไม่กี่วินาทีได้;
  timeout ฝั่งหน้าเว็บใช้นาฬิกา browser อย่างเดียว (R7.8)
- **stage ที่สั้นกว่า 1 write อาจไม่ปรากฏ** บนหน้าเว็บ (latest-value, §4.1)

### 13.2 ลำดับการ deploy (ไม่มีช่วงที่ระบบพัง)

1. **Server + front-end** (`server.js`, `src/`, `public/` → `deploy/app.zip` → stack `tryon-web` ตาม README): field ใหม่เป็น optional
   worker เก่ายังทำงานได้ หน้าเว็บใช้ fallback (R6.4, R6.5) และ `workerOnline: null` ไม่เตือนผิด (R4.4)
2. **Worker** (`worker/tryon_worker_s3.py` บนเครื่องบ้าน): restart แล้วเริ่มเขียน heartbeat/progress/errorCode
3. ไม่ต้องแก้ `deploy/infra.yaml` หรือ `deploy/compute.yaml` (ไม่มี resource, port หรือ lifecycle ใหม่)

ข้อควรระวัง: worker เก่าไม่รู้จัก `cancelled` ถ้า deploy server ก่อน งานที่ยกเลิกตอน `processing` ยังถูก worker เก่าทำจนจบ (ไม่ผิดพลาด แค่ไม่ได้ประหยัด GPU)
ส่วนงานที่ยกเลิกตอน `pending` ไม่ถูกหยิบอยู่แล้ว เพราะ server ลบ marker
