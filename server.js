const express = require('express');
const multer = require('multer');
const path = require('node:path');

const store = require('./src/store');
const mockWorker = require('./src/mockWorker');

const app = express();
const PORT = process.env.PORT || 3000;

// multer memory storage — we validate then save via the store
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 8 * 1024 * 1024 },
});

const ALLOWED_MIMES = ['image/jpeg', 'image/png', 'image/webp'];
const VALID_CATEGORIES = ['top', 'bottom', 'one-piece'];
const MIME_EXT = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

function getExt(file) {
  return MIME_EXT[file.mimetype] || 'bin';
}

// heartbeat older than this = the home worker is off (it writes every 30 s)
const WORKER_OFFLINE_MS = 90 * 1000;

// ── live info: queue position + worker heartbeat (optional, never fails the request) ──
async function liveInfo(job) {
  const info = {};
  let worker;
  try {
    worker = await store.getWorkerStatus();
    info.workerOnline = worker ? Date.now() - worker.updatedAt <= WORKER_OFFLINE_MS : null;
  } catch { /* leave the field out */ }
  if (job.status === 'pending') {
    try {
      // a busy worker holds one job that is no longer in the queue
      const busy = worker && worker.busy && info.workerOnline ? 1 : 0;
      info.queuePosition = (await store.getQueuePosition(job)) + busy;
    } catch { /* leave the field out */ }
  }
  return info;
}

// serve frontend
app.use(express.static(path.join(__dirname, 'public')));

// ── GET /api/items ──────────────────────────────────────────────
app.get('/api/items', async (req, res) => {
  try {
    const items = await store.listItems();
    const result = await Promise.all(
      items.map(async (item) => ({
        ...item,
        imageUrl: await store.imageUrl(item.imageKey),
      })),
    );
    res.json(result);
  } catch {
    res.status(500).json({ error: 'เกิดข้อผิดพลาดภายในเซิร์ฟเวอร์' });
  }
});

// ── POST /api/items  (shop adds a garment) ─────────────────────
app.post('/api/items', upload.single('image'), async (req, res) => {
  try {
    const file = req.file;
    if (!file) {
      return res.status(400).json({ error: 'กรุณาอัปโหลดรูปสินค้า' });
    }
    if (!ALLOWED_MIMES.includes(file.mimetype)) {
      return res
        .status(400)
        .json({ error: 'รูปสินค้าต้องเป็นไฟล์รูปภาพเท่านั้น (JPEG, PNG, WebP)' });
    }

    const { name, category, price } = req.body;
    if (!name || !name.trim()) {
      return res.status(400).json({ error: 'กรุณากรอกชื่อสินค้า' });
    }
    if (!VALID_CATEGORIES.includes(category)) {
      return res
        .status(400)
        .json({ error: 'ประเภทเสื้อผ้าไม่ถูกต้อง (top, bottom, one-piece)' });
    }
    const priceNum = parseFloat(price);
    if (isNaN(priceNum) || priceNum < 0) {
      return res.status(400).json({ error: 'ราคาไม่ถูกต้อง' });
    }

    const imageKey = await store.saveImage('item', file.buffer, getExt(file));
    const item = await store.addItem({
      name: name.trim(),
      category,
      price: priceNum,
      imageKey,
    });
    res.status(201).json({ ...item, imageUrl: await store.imageUrl(item.imageKey) });
  } catch {
    res.status(500).json({ error: 'เกิดข้อผิดพลาดภายในเซิร์ฟเวอร์' });
  }
});

// ── POST /api/tryon ────────────────────────────────────────────
app.post(
  '/api/tryon',
  upload.fields([
    { name: 'person', maxCount: 1 },
    { name: 'garment', maxCount: 1 },
  ]),
  async (req, res) => {
    try {
      // The person is either a new photo, or the result of an earlier try-on (layering: shirt, then trousers, ...)
      const personFile = req.files && req.files.person && req.files.person[0];
      let baseJob = null;
      if (!personFile && req.body.baseJobId) {
        baseJob = await store.getJob(req.body.baseJobId);
        if (!baseJob || baseJob.status !== 'done' || !baseJob.resultKey) {
          return res.status(400).json({ error: 'ไม่พบลุคก่อนหน้าแล้ว กรุณาอัปโหลดรูปคนใหม่', errorCode: 'base_expired' });
        }
      } else if (!personFile) {
        return res.status(400).json({ error: 'กรุณาอัปโหลดรูปคน' });
      } else if (!ALLOWED_MIMES.includes(personFile.mimetype)) {
        return res
          .status(400)
          .json({ error: 'รูปคนต้องเป็นไฟล์รูปภาพเท่านั้น (JPEG, PNG, WebP)' });
      }

      // "auto": the home worker asks the vision model what the uploaded garment is (catalog items have their own)
      let category = req.body.category;
      const garmentFile = req.files && req.files.garment && req.files.garment[0];
      if (!VALID_CATEGORIES.includes(category) && !(category === 'auto' && garmentFile)) {
        return res
          .status(400)
          .json({ error: 'ประเภทเสื้อผ้าไม่ถูกต้อง (top, bottom, one-piece)' });
      }

      let garmentKey;
      let garmentName = null;
      const itemId = req.body.itemId;

      if (garmentFile) {
        if (!ALLOWED_MIMES.includes(garmentFile.mimetype)) {
          return res
            .status(400)
            .json({ error: 'รูปเสื้อผ้าต้องเป็นไฟล์รูปภาพเท่านั้น (JPEG, PNG, WebP)' });
        }
        garmentKey = await store.saveImage('garment', garmentFile.buffer, getExt(garmentFile));
      } else if (itemId) {
        const item = await store.getItem(itemId);
        if (!item) {
          return res.status(400).json({ error: 'ไม่พบสินค้าที่เลือก' });
        }
        garmentKey = item.imageKey;
        garmentName = item.name;
        category = item.category;
      } else {
        return res
          .status(400)
          .json({ error: 'กรุณาเลือกชุด (อัปโหลดรูปหรือเลือกจากแคตตาล็อก)' });
      }

      const personKey = baseJob
        ? baseJob.resultKey
        : await store.saveImage('person', personFile.buffer, getExt(personFile));
      const job = await store.createJob({
        personKey,
        garmentKey,
        category,
        itemId: garmentName ? itemId : null,
        garmentName,
        baseJobId: baseJob ? baseJob.id : null,
      });
      res.status(202).json({ id: job.id, status: 'pending' });
    } catch {
      res.status(500).json({ error: 'เกิดข้อผิดพลาดภายในเซิร์ฟเวอร์' });
    }
  },
);

// ── GET /api/tryon/:id ──────────────────────────────────────────
app.get('/api/tryon/:id', async (req, res) => {
  try {
    const job = await store.getJob(req.params.id);
    if (!job) {
      return res.status(404).json({ error: 'ไม่พบงานที่ค้นหา' });
    }
    const response = { id: job.id, status: job.status, category: job.category, createdAt: job.createdAt };
    if (job.startedAt) response.startedAt = job.startedAt;
    if (job.status === 'processing' && job.progress) {
      const p = job.progress;
      response.progress = {
        stage: p.stage,
        step: p.step ?? null,
        total: p.total ?? null,
        ageMs: Math.max(0, Date.now() - (p.updatedAt || Date.now())),
      };
    }
    if (job.status === 'pending' || job.status === 'processing') {
      Object.assign(response, await liveInfo(job));
    }
    if (job.status === 'done' && job.resultKey) {
      response.resultUrl = await store.imageUrl(job.resultKey);
    }
    if (job.status === 'failed' && job.error) {
      response.error = job.error;
      if (job.errorCode) response.errorCode = job.errorCode;
    }
    // AI stylist advice arrives after the image: pending | done | failed
    if (job.status === 'done') {
      response.adviceStatus = job.adviceStatus || 'pending';
      if (job.advice) response.advice = job.advice;
    }
    res.json(response);
  } catch {
    res.status(500).json({ error: 'เกิดข้อผิดพลาดภายในเซิร์ฟเวอร์' });
  }
});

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

// ── GET /img/:key  (local mode image serving) ───────────────────
app.get('/img/:key', (req, res) => {
  const key = path.basename(req.params.key);
  if (key === '.' || key === '..') {
    return res.status(404).json({ error: 'ไม่พบรูปภาพ' });
  }
  const filePath = store.imagePath(key);
  if (!filePath) {
    return res.status(404).json({ error: 'ไม่พบรูปภาพ' });
  }
  res.sendFile(filePath);
});

// ── multer error handler ────────────────────────────────────────
app.use((err, _req, res, _next) => {
  if (err instanceof multer.MulterError) {
    if (err.code === 'LIMIT_FILE_SIZE') {
      return res.status(413).json({ error: 'ขนาดไฟล์ใหญ่เกินไป (สูงสุด 8 MB)' });
    }
    return res.status(400).json({ error: 'การอัปโหลดผิดพลาด' });
  }
  return res.status(500).json({ error: 'เกิดข้อผิดพลาดภายในเซิร์ฟเวอร์' });
});

if (require.main === module) {
  if ((process.env.STORE || 'local') === 'local') {
    mockWorker.start();
  }
  app.listen(PORT, () => {
    console.log(`TryOn server running on http://localhost:${PORT}`);
  });
}

module.exports = app;
