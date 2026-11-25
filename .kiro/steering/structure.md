---
inclusion: always
---

# โครงสร้างโปรเจกต์

```
server.js                  Express app: routes /api/*, /img/:key, multer error handler; export app (ใช้ใน test)
package.json               scripts: start, test; deps: express, multer, @aws-sdk/*
src/
  mockWorker.js            worker จำลองสำหรับ local mode (start/stop)
  store/
    index.js               เลือก store ตาม STORE (local | aws)
    local.js               store บนไฟล์ใน data/ + getOldestPendingJob สำหรับ mockWorker
    aws.js                 store บน S3 bucket เดียว (catalog, jobs, queue marker, presigned URL)
    seed.js                SAMPLE_ITEMS 8 ชิ้น + sampleImage()
    seed-images/           รูปสินค้าตัวอย่าง (AI-generated)
public/
  index.html               หน้าแรก + แคตตาล็อก (inline script)
  tryon.html               หน้าลองชุด (logic อยู่ใน js/tryon.js)
  shop.html                หน้าร้านเพิ่มชุด (inline script)
  css/style.css            stylesheet เดียวของทุกหน้า
  js/config.js             APP_NAME (ที่เดียว)
  js/ui.js                 helper ร่วม: esc(), CATEGORY_LABEL, formatPrice(), initCompare(), เติมชื่อแอป
  js/tryon.js              state + flow ของหน้าลองชุด
  img/                     demo-before.jpg, demo-after.jpg ของหน้าแรก
worker/tryon_worker_s3.py  home GPU worker (FASHN VTON + Ollama) ดึงงานจาก S3
deploy/infra.yaml          CloudFormation: S3 bucket + lifecycle
deploy/compute.yaml        CloudFormation: EC2 + security group + UserData
test/api.test.js           API test ด้วย node:test (local mode + mockWorker)
data/                      สร้างอัตโนมัติใน local mode (uploads/, results/, items.json, jobs.json)
```

## ลำดับโหลด script ฝั่ง client
`config.js` → `ui.js` (ใน `<head>`) → script ของหน้า; ทุกหน้าใช้ global จาก `ui.js` (`esc`, `CATEGORY_LABEL`, `formatPrice`)

## Conventions ที่เห็นในโค้ด

### ภาษา
- ข้อความที่ผู้ใช้เห็น (UI, API `error`, `UserError` ใน worker, advice) เป็น **ภาษาไทย**
- Code comment, ชื่อตัวแปร/ฟังก์ชัน, log ฝั่ง server/worker เป็น **ภาษาอังกฤษ**
- `<html lang="th">`, ราคาแสดงด้วย `formatPrice()` (`฿` + `toLocaleString('th-TH')`)

### JavaScript
- CommonJS (`require`/`module.exports`), ใช้ `node:` prefix กับ built-in (`node:fs`, `node:path`, `node:crypto`)
- 2-space indent, single quotes, semicolons, trailing commas ใน multi-line
- Route handler เป็น `async` + `try/catch` ตอบ 500 ด้วยข้อความกลาง `'เกิดข้อผิดพลาดภายในเซิร์ฟเวอร์'`
- Validate input ก่อนเขียน storage; ตอบ `400` พร้อมข้อความไทยที่บอกวิธีแก้
- ID เป็น `crypto.randomUUID()`; timestamp เป็น ms (`Date.now()`) ใน `createdAt`/`updatedAt`
- Section divider แบบ `// ── title ───────`
- ทุกฟังก์ชันของ store เป็น `async` ยกเว้น `imagePath()` (sync, local mode)
- Front end: `const $ = (id) => document.getElementById(id)`, ไม่มี dependency, ใช้ `fetch` + `FormData`
- Accessibility: `aria-*` (`aria-pressed`, `aria-live`, `aria-busy`, `role="alert"`), `visually-hidden` input, ใช้ native range slider

### ชื่อ
- Job fields: `personKey`, `garmentKey`, `category`, `itemId`, `garmentName`, `baseJobId`, `resultKey`, `status`, `error`, `adviceStatus`, `advice`
- Advice fields ใน JSON เป็น camelCase (`shoesTip`); worker แปลงจาก snake_case ของโมเดล (`shoes_tip`, `suggest_reason`)
- S3 key: `<kind>/<uuid>.<ext>`; local key: `<uuid>.<ext>` (ไม่มี prefix)
- Category ของ FASHN map ใน worker: `top`→`tops`, `bottom`→`bottoms`, `one-piece`→`one-pieces`

### Python (worker)
- ไฟล์เดียว, type hints, docstring อธิบาย loop ด้านบน, `print(..., flush=True)` เป็น log
- `except Exception` กว้างมี `# noqa: BLE001` และ comment บอกเหตุผล
- ข้อความ "shortcut:" ใน comment = ทางลัดที่ตั้งใจ (เช่น worker ตัวเดียว) ให้คงไว้และพูดถึงเมื่อเกี่ยวข้อง

### เมื่อแก้โค้ด
- ข้อมูลที่ client/worker ใช้ร่วมกัน (job schema, advice schema, category) ต้องแก้ให้ตรงกันทั้ง `server.js`, `src/store/*.js`, `src/mockWorker.js`, `worker/tryon_worker_s3.py`, `public/js/tryon.js`
- Test รันใน local mode เท่านั้น
