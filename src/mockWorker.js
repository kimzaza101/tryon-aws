const fs = require('node:fs');
const store = require('./store');

let intervalId = null;

async function processJob() {
  try {
    const job = await store.getOldestPendingJob();
    if (!job) return;

    // mock of the worker's garment classifier
    if (job.category === 'auto') job.category = 'one-piece';
    await store.updateJob(job.id, { status: 'processing', category: job.category });

    // simulate AI processing
    await new Promise((r) => setTimeout(r, 3000));

    // mock result = copy of person photo
    const personPath = store.imagePath(job.personKey);
    if (!personPath) {
      await store.updateJob(job.id, { status: 'failed', error: 'ไม่พบรูปคน' });
      return;
    }
    const ext = job.personKey.split('.').pop();
    const resultBuffer = fs.readFileSync(personPath);
    const resultKey = await store.saveImage('result', resultBuffer, ext);

    await store.updateJob(job.id, { status: 'done', resultKey, adviceStatus: 'pending' });

    // mock AI stylist: arrives a moment after the image, like the real worker
    await new Promise((r) => setTimeout(r, 2000));
    const other = (await store.listItems()).find((i) => i.id !== job.itemId && i.category !== job.category);
    await store.updateJob(job.id, {
      adviceStatus: 'done',
      advice: {
        scores: { overall: 7, body: 8, match: 6, shoes: 5 },
        verdict: '(ตัวอย่าง) ชิ้นนี้เข้ากับตัวดี แต่ยังไม่ค่อยเข้ากับกางเกงที่ใส่อยู่',
        good: ['โทนสีเข้ากับสีผิว', 'ความยาวพอดีตัว'],
        improve: ['สีของกางเกงทำให้ลุคดูหนักไป'],
        shoesTip: 'ลองเปลี่ยนเป็นผ้าใบสีขาวจะดูสบายขึ้น',
        better: 'ถ้าเป็นโทนสว่างกว่านี้จะเข้ากับลุคมากขึ้น',
        occasions: ['เที่ยวสบาย ๆ', 'ไปคาเฟ่'],
        suggestion: other
          ? { itemId: other.id, name: other.name, category: other.category, reason: '(ตัวอย่าง) จะช่วยให้ลุคดูเข้ากันมากขึ้น' }
          : null,
      },
    });
  } catch (err) {
    console.error('mockWorker error:', err.message);
  }
}

function start() {
  if (intervalId) return;
  intervalId = setInterval(processJob, 2000);
}

function stop() {
  if (intervalId) {
    clearInterval(intervalId);
    intervalId = null;
  }
}

module.exports = { start, stop };
