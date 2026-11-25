---
inclusion: always
---

# Tech stack และข้อจำกัด

## Web server
- Node.js + Express 5 (`express@^5`), CommonJS (`"type": "commonjs"`)
- `multer@^2` แบบ `memoryStorage()` จำกัด 8 MB; ตรวจ MIME แล้วค่อยบันทึกผ่าน store
  - MIME ที่รับ: `image/jpeg`, `image/png`, `image/webp`; ประเภทชุด: `top`, `bottom`, `one-piece` (+ `auto` เฉพาะรูปชุดที่อัปเอง)
- AWS SDK v3: `@aws-sdk/client-s3`, `@aws-sdk/s3-request-presigner`
- Front end: HTML/CSS/JS ล้วน ไม่มี framework ไม่มี build step (`express.static('public')`), font IBM Plex Sans Thai
- Test: `node:test` ในตัว (`npm test` = `node --test`) ไม่มี test framework อื่น

## API
| Route | หน้าที่ |
|-------|---------|
| `GET /api/items` | รายการสินค้า + `imageUrl` |
| `POST /api/items` | ร้านเพิ่มสินค้า (field `image`, `name`, `category`, `price`) → `201` |
| `POST /api/tryon` | สร้างงาน (`person` หรือ `baseJobId`, `garment` หรือ `itemId`, `category`) → `202 {id, status}` |
| `GET /api/tryon/:id` | สถานะ, `resultUrl`, `error`, `adviceStatus`, `advice` |
| `GET /img/:key` | เสิร์ฟรูปในโหมด `local` (`path.basename` กัน path traversal) |

Error ทุกตัวตอบเป็น `{ error: '<ข้อความไทย>' }`; 500 ไม่เปิดเผยรายละเอียด; ไฟล์ใหญ่เกิน → `413`

## Store interface (`src/store/`)
`src/store/index.js` โหลด `./${process.env.STORE || 'local'}` ทั้งสองโหมดต้อง export ชุดเดียวกัน:
`saveImage`, `imagePath`, `imageUrl`, `listItems`, `getItem`, `addItem`, `createJob`, `getJob`, `updateJob`, `getOldestPendingJob`
- **`local`** (`local.js`): ไฟล์ใน `data/` (`uploads/`, `results/`, `items.json`, `jobs.json`) + `src/mockWorker.js`
  (poll ทุก 2 วินาที รอ 3 วินาที คืนรูปคนเป็นผลลัพธ์ แล้วใส่ advice ตัวอย่าง; `auto` → `one-piece`)
  - `server.js` เริ่ม mockWorker เองเมื่อรันตรง ๆ และ `STORE=local`
- **`aws`** (`aws.js`): ทุกอย่างอยู่ใน S3 bucket เดียว อ่าน `BUCKET` (จำเป็น), `AWS_REGION` (default `us-east-1`) ตอนโหลดโมดูล
  - prefix: `item/` `person/` `garment/` `result/` (รูป), `catalog/items/<id>.json`, `jobs/<id>.json`, `queue/<ms 15 หลัก>-<id>` (marker ว่าง)
  - `createJob` เขียน job ก่อน แล้วค่อยเขียน marker; `getItem`/`getJob` รับเฉพาะ UUID (`UUID_RE`)
  - `imageUrl` = presigned URL อายุ 3600 วินาที
- เปลี่ยน store: แก้ทั้ง `local.js` และ `aws.js` ให้ interface ตรงกันเสมอ

## AWS (AWS Academy lab)
- `deploy/infra.yaml` (stack `tryon-infra`): S3 bucket `tryon-images-<AccountId>`, block public access ทั้งหมด, SSE AES256,
  lifecycle ลบ `person/` `garment/` `result/` `jobs/` `queue/` หลัง 1 วัน (`item/` และ `catalog/` อยู่ถาวร)
- `deploy/compute.yaml` (stack `tryon-web`): EC2 `t3.small` Amazon Linux 2023, `IamInstanceProfile: LabInstanceProfile`, key `vockey`
  - Security group: port 80 เปิดทุกที่, port 22 เฉพาะ `SshCidr`
  - UserData: ติดตั้ง `nodejs22`, ดึง `deploy/app.zip` จาก bucket, `npm ci --omit=dev`, systemd service `tryon`
    (`STORE=aws`, `PORT=80`, `NODE_ENV=production`), log ที่ `/var/log/tryon-setup.log`
- ข้อจำกัด lab: สร้าง SQS, DynamoDB, IAM role/user ไม่ได้ → ใช้ S3 แทน queue/DB; ต้องใช้ `LabInstanceProfile` ที่มีอยู่
- Bedrock ถูกปฏิเสธ (deny) ใน lab → AI ทั้งหมดรันที่เครื่องบ้าน ห้ามเสนอ Bedrock/SageMaker
- Credentials ของ lab หมดอายุเป็นรอบ ต้องรีเฟรช profile `kiro-lab-deploy` (README ขั้น 1)

## Home GPU worker (`worker/tryon_worker_s3.py`)
- รันด้วย ComfyUI embedded Python: `E:\ComfyUI\python_embeded\python.exe -s` (RTX 5060 Ti, VRAM รวม ~13 GB)
- เรียก **AWS CLI** ผ่าน `subprocess` ไม่ใช้ boto3 เพื่อไม่ติดตั้งอะไรเพิ่มใน ComfyUI Python
- Try-on: FASHN VTON v1.5 (`fashn_vton.TryOnPipeline`, `num_timesteps=STEPS` default 30, `seed=42`)
  - env: `BUCKET`, `AWS_REGION`, `AWS_CLI`, `POLL_SECONDS` (2), `STEPS`, `GARMENT_PHOTO_TYPE` (`model` | `flat-lay`), `FASHN_WEIGHTS`
- Ollama (`OLLAMA_URL` default `http://localhost:11434`), model `qwen3.5:9b` (`ADVICE_MODEL`) ใช้ทำ 2 อย่าง:
  `classify()` จำแนกชุดเมื่อ `category=auto` และ `advise()` สไตลิสต์ AI (JSON mode, prompt ภาษาไทย)
- รันได้ **worker ตัวเดียว** เพราะ S3 ไม่มี atomic claim; ถ้าต้องหลายตัวต้องเปลี่ยนสถาปัตย์
- Advice เป็นของเสริม: ล้มเหลวแค่ตั้ง `adviceStatus='failed'` ไม่ทำให้งานล้ม

## กฎความปลอดภัย
- Worker ไม่เปิด inbound port ใด ๆ: ออก HTTPS ไป S3 ผ่าน AWS CLI อย่างเดียว (Ollama เป็น localhost)
- ไม่มี secret ใน code หรือ client: เครดิตมาจาก SDK default provider chain (instance role / `AWS_PROFILE`)
- S3 เป็น private; client เห็นรูปผ่าน presigned URL เท่านั้น ห้ามทำ bucket/object public
- รูปลูกค้า (`person/`, `garment/`, `result/`) และ job หมดอายุใน 1 วัน
- ข้อความจาก API/ร้านค้าต้องผ่าน `esc()` ก่อนใส่ `innerHTML` เสมอ
- `UserError` ใน worker เท่านั้นที่ส่งข้อความจริงให้ลูกค้า error อื่นแสดงข้อความกลาง

## คำสั่งที่ใช้บ่อย
```bash
npm install
npm test                 # local mode, เขียนทับ data/jobs.json
node server.js           # http://localhost:3000 (STORE=local)
```
Deploy (ตาม README; profile `kiro-lab-deploy`):
```bash
aws cloudformation deploy --stack-name tryon-infra --template-file deploy/infra.yaml --profile kiro-lab-deploy
# zip server.js, package*.json, src/, public/ -> s3://<bucket>/deploy/app.zip
aws cloudformation deploy --stack-name tryon-web --template-file deploy/compute.yaml --parameter-overrides SshCidr=<IP>/32 --profile kiro-lab-deploy
```
Worker (PowerShell): ตั้ง `$env:AWS_PROFILE` และ `$env:BUCKET` แล้ว `E:\ComfyUI\python_embeded\python.exe -s worker\tryon_worker_s3.py`
