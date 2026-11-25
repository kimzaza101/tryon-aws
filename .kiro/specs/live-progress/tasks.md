# Tasks: Live fitting-room progress + UX/UI upgrade

> Spec phase 3 · อ้างอิง `requirements.md` และ `design.md` (§ = section ใน design)
> ลำดับทำ: worker → store/server → mockWorker → tests → front-end Part A → Part B (must → should → could) → deploy

## Worker (`worker/tryon_worker_s3.py`, §4)

- [x] 1. ตัวห่อ `tqdm` แทน `fashn_vton.pipeline.tqdm`, `total = len(list(iterable))`, hook ต่อ job (§4.2; R1.1, R1.2) (implemented by Claude, reviewed against design §4)
- [x] 2. `ProgressWriter` thread: latest-value, ≤ 1 write / 3 s + ทุกครั้งที่ stage เปลี่ยน, `close()` ก่อนสถานะสุดท้าย, `category` ไปกับ `preparing` (§4.3; R2.1-R2.4) (implemented by Claude, reviewed against design §4)
- [x] 3. `Heartbeat` thread เขียน `status/worker.json` `{updatedAt, busy, startedAt, steps}` ทุก 30 s และเมื่อ `busy` เปลี่ยน (§3.2, §4.4; R4.1) (implemented by Claude, reviewed against design §4)
- [x] 4. `process()` ใหม่: `startedAt`, `progress {stage, step, total, updatedAt}`, ข้ามงาน `cancelled`, `CancelProbe` ก่อน step 0 (§4.5, §4.6; R1.9, R16.3, R16.4) (implemented by Claude, reviewed against design §4)
- [x] 5. `UserError(message, code)` + `errorCode` (`sample_image`, `classify_failed`, `generate_failed`) (§4.7; R3.9) (implemented by Claude, reviewed against design §4)
- [x] 6. `STEPS` default 30 → 16 หลังทดสอบคุณภาพ (PSNR 45-46 dB เทียบ 30 steps, เร็วขึ้น ~2 เท่า) (§4; R2.5) (implemented by Claude, reviewed against design §4)

## Store / server (§5)

- [x] 7. `local.js` + `aws.js`: `getQueuePosition`, `getWorkerStatus`, `saveWorkerStatus`, `cancelJob`; aws มี cache คิว/heartbeat 5 s และลบ marker ตอนยกเลิก (§5.1, §5.3; R3.2, R3.4, R3.8, R16.1, R16.2)
- [x] 8. `server.js` `GET /api/tryon/:id`: `createdAt`, `startedAt`, `progress {stage, step, total, ageMs}`, `queuePosition`, `workerOnline` (90 s), `errorCode`, `cancelled`; `liveInfo()` ไม่ทำให้ 500 (§5.2; R3.1-R3.7, R3.9, R3.10, R4.3, R4.4)
- [x] 9. `server.js` `POST /api/tryon/:id/cancel` (200 / 404 / 409 / 500) และ `errorCode: 'base_expired'` ใน `POST /api/tryon` (§5.4, §5.5; R16.1, R16.5, R16.6, R11.3)

## mockWorker (`src/mockWorker.js`, §8)

- [x] 10. heartbeat ผ่าน `saveWorkerStatus`, ลำดับ stage จำลอง (`MOCK_STEPS = 10`), ข้ามงานที่ถูกยกเลิก, `errorCode` ตอนหารูปไม่เจอ, flag `running` กันงานซ้อน (§8.1, §8.2; R1.5, R4.2, R16.7)

## Tests (`test/api.test.js`, §12.1)

- [x] 11. เพิ่ม test: ลำดับ progress, ไม่มี classifying, timestamps, field เดิม, queue position, workerOnline tri-state, cancel pending/ซ้ำ/งานจบ/ id ผิด, errorCode, base_expired, ไม่รั่ว key, store parity (§12.1; R1, R3, R4, R11.3, R16)

## Front-end Part A: ห้องลองชุด (§6)

- [x] 12. `tryon.html` `#viewFitting`: `#fittingStep`, `#fittingNote`, progressbar role + `is-indeterminate`, `#fitting-title` tabindex; CSS indeterminate/reduced-motion (§6.2, §6.4; R5.8, R5.10)
- [x] 13. `tryon.js`: `renderFitting()`, `STAGE_TEXT`/`STAGE_RANGE`, `setBar()` ไม่ถอย ≤ 0.97, ETA, live region เฉพาะเมื่อข้อความเปลี่ยน; fallback เมื่อไม่มี progress (§6.3, §6.4; R5.1-R5.9, R6.4, R6.5)
- [x] 14. `tryon.js`: คำเตือน offline / ไม่ถูกหยิบ 30 s / ค้าง 60 s / เน็ตสะดุด ≥ 3 (§6.5; R6.1-R6.3, R6.6, R6.7)
- [x] 15. `tryon.js`: timeout 10 นาทีรอคิว / 4 นาทีจาก processing, `cancelOnServer()` keepalive, `cancelled`, `404` (§6.6; R7.1-R7.8)

## Front-end Part B (§7)

- [x] 16. (must) R8: `fetchItems()`, `skeletonCards()`, `renderLoadError()` ใน `ui.js`; ใช้ใน `index.html`, `tryon.js`, `shop.html`; preset `?itemId` (§7.1)
- [x] 17. (must) R9: `<details class="photo-tips">` + SVG, พับครั้งแรกที่เลือกรูป, ข้อความรูปชุด (§7.2)
- [x] 18. (must) R10: `#step2.is-done`, `#submitHint`, ปุ่ม "กำลังส่งรูป..." + guard `state.submitting` (§7.3)
- [x] 19. (must) R11: `showPageError(msg, opts)` + ปุ่ม recovery ตาม `errorCode`, focus `#pageError`, `state.lastSubmit` (§7.4)
- [x] 20. (should) R12: focus map ของ `showView()`, focus control ที่ผิด, `aria-valuetext` ของ slider, `alt` (§7.5)
- [x] 21. (should) R13: aspect-ratio ล่วงหน้า, `is-loading`, โหลดรูปใหม่เมื่อ `onerror`, `#saveStatus`, ย้าย `.result-actions` ขึ้นก่อน advice (§7.6)
- [x] 22. (should) R14: hint ใต้ปุ่ม layering, `clearGarment()`, `#layerPreview` ใส่ทับ/ใส่แทน (§7.7)
- [ ] 23. (could) R15: ฟอร์มร้าน `checkImageFile()`/`wireDropzone()` ร่วม, error รายช่อง, ตัวนับชื่อ, revoke preview (§7.8)

## Deploy (§13.2)

- [ ] 24. deploy server + front-end ก่อน (`deploy/app.zip` → stack `tryon-web` ตาม README) แล้วค่อย restart worker; ไม่ต้องแก้ `deploy/*.yaml` (ทำโดยผู้ใช้)
- [ ] 25. ตรวจบน live ตาม §12.3 (R2.5 เวลา, tqdm, heartbeat, cancel, ความเข้ากันได้ worker เก่า) (ทำโดยผู้ใช้)
