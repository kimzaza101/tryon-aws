# TryOn — แอปพลิเคชันลองชุดเสมือนจริง

แอปพลิเคชันให้ผู้ใช้อัปโหลดรูปคนและรูปเสื้อผ้า แล้วเห็นผลลัพธ์การลองชุด
ร้านค้าสามารถเพิ่มสินค้าลงแคตตาล็อกได้ (B2B)

## การติดตั้ง

```bash
npm install
```

## การรัน

```bash
node server.js
```

เปิดเบราว์เซอร์ที่ `http://localhost:3000`

## ตัวแปรสภาพแวดล้อม

| ตัวแปร | ค่าเริ่มต้น | คำอธิบาย |
|--------|-----------|----------|
| `PORT` | `3000` | พอร์ตของเซิร์ฟเวอร์ |
| `STORE` | `local` | ประเภท storage (`local` หรือ `aws`) |

## โหมดการทำงาน

- **local**: เก็บไฟล์ใน `data/` และจำลอง AI ด้วย mockWorker (ใช้พัฒนาและรัน test)
- **aws**: ทุกอย่างอยู่ใน S3 bucket เดียว + worker GPU ที่บ้าน (ดูรายละเอียดด้านล่าง)

## โหมด AWS

ตั้งค่า `STORE=aws` แล้วกำหนดตัวแปรสภาพแวดล้อมต่อไปนี้ (อ่านครั้งเดียวตอนโหลดโมดูล):

| ตัวแปร | ค่าเริ่มต้น | คำอธิบาย |
|--------|-----------|----------|
| `AWS_REGION` | `us-east-1` | ภูมิภาคของบริการ AWS |
| `BUCKET` | — | ชื่อ S3 bucket (จำเป็น ถ้าไม่มี โมดูลจะโยนข้อผิดพลาดตอนโหลด) |

เครดิตมาจาก default provider chain ของ SDK (instance role บน EC2 หรือ `AWS_PROFILE`) ไม่มีคีย์ในโค้ด

โครงสร้างใน bucket (AWS Academy สร้าง SQS/DynamoDB/IAM ไม่ได้ จึงใช้ S3 แทนทั้งหมด):

| prefix | เก็บอะไร | อายุ |
|--------|---------|------|
| `item/` | รูปสินค้าในร้าน | ถาวร |
| `person/` `garment/` `result/` | รูปลูกค้า รูปชุดที่อัป และผลลัพธ์ | 1 วัน |
| `catalog/items/<id>.json` | ข้อมูลสินค้า | ถาวร |
| `jobs/<id>.json` | สถานะงานลองชุด (เว็บเขียนตอนสร้าง worker เขียนต่อ) | 1 วัน |
| `queue/<ms>-<id>` | ไฟล์ว่างบอกว่ามีงานรอ worker หยิบอันเก่าสุดก่อน | 1 วัน |

- รูปเปิดผ่าน presigned URL อายุ 1 ชั่วโมง bucket ไม่เปิด public
- S3 ไม่มีการจองงานแบบ atomic จึงรัน worker ได้ **ตัวเดียว**
- **Seed**: ครั้งแรกที่ `listItems()` เจอแคตตาล็อกว่าง จะเพิ่มสินค้าตัวอย่าง 8 ชิ้น (ทำครั้งเดียวต่อ process)

## ขึ้น AWS (AWS Academy)

ภาพรวม: เว็บบน EC2 → รูป/แคตตาล็อก/งาน อยู่ใน S3 bucket เดียว → worker บนคอมที่บ้าน (RTX 5060 Ti, FASHN VTON)
ดึงงานจาก `queue/` ไปทำแล้วส่งผลกลับขึ้น S3 (lab นี้สร้าง SQS/DynamoDB/IAM ไม่ได้)

0. ชื่อ bucket คือ `tryon-images-<account-id>` ดู account id ของตัวเองด้วย `aws sts get-caller-identity --query Account --output text`
1. อัปเดต credentials (ทุกครั้งที่ lab หมดอายุ): ก๊อปบล็อก AWS CLI จาก AWS Details แล้ว
   `powershell -ExecutionPolicy Bypass -File E:\work-shop\set-aws-creds.ps1`
2. Storage: `aws cloudformation deploy --stack-name tryon-infra --template-file deploy/infra.yaml --profile kiro-lab-deploy`
3. แพ็กแอป (server.js, package*.json, src/, public/) เป็น zip แล้วอัปไป `s3://tryon-images-<account-id>/deploy/app.zip`
4. EC2: `aws cloudformation deploy --stack-name tryon-web --template-file deploy/compute.yaml --parameter-overrides SshCidr=<IP ของเรา>/32 --profile kiro-lab-deploy`
   แล้วดู URL ที่ Outputs `WebUrl` (เครื่องพร้อมใน ~1 นาที, log อยู่ที่ `/var/log/tryon-setup.log`)
5. Worker ที่บ้าน (ต้องเปิดไว้ตอนโชว์):
   ```powershell
   $env:AWS_PROFILE='kiro-lab-deploy'; $env:BUCKET='tryon-images-<account-id>'
   E:\ComfyUI\python_embeded\python.exe -s worker\tryon_worker_s3.py
   ```
   ถ้ารูปชุดเป็นแบบวางพื้น (ไม่มีคนใส่) ตั้ง `$env:GARMENT_PHOTO_TYPE='flat-lay'`
   สไตลิสต์ AI (คะแนน + คำแนะนำ + แนะนำชุดในร้าน) ใช้ Ollama ในเครื่องเดียวกัน โมเดล `qwen3.5:9b`
   (เปลี่ยนได้ด้วย `$env:ADVICE_MODEL`) ถ้า Ollama ไม่ได้เปิด รูปลองชุดยังใช้ได้ แค่ไม่มีคำแนะนำ
   VRAM ที่ใช้รวมประมาณ 13 GB (FASHN + qwen3.5:9b)

ลบทั้งหมด: ลบ stack `tryon-web` → ล้าง bucket (`aws s3 rm s3://tryon-images-<account-id> --recursive`) → ลบ stack `tryon-infra`
