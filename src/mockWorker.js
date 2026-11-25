const fs = require('node:fs');
const store = require('./store');

const MOCK_STEPS = 10; // generation steps to simulate (the real worker reports FASHN's own count)
const HEARTBEAT_MS = 30 * 1000;

let intervalId = null;
let heartbeatId = null;
let running = false; // one job at a time, like the real worker
let busy = false;
let startedAt = null;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function heartbeat() {
  return store
    .saveWorkerStatus({ updatedAt: Date.now(), busy, startedAt, steps: MOCK_STEPS })
    .catch((err) => console.error('mockWorker heartbeat error:', err.message));
}

function setBusy(value) {
  busy = value;
  return heartbeat();
}

function stage(name, step = null, total = null) {
  return { stage: name, step, total, updatedAt: Date.now() };
}

async function processJob() {
  if (running) return;
  running = true;
  let job;
  try {
    job = await store.getOldestPendingJob();
    if (!job) return;

    await store.updateJob(job.id, { status: 'processing', startedAt: Date.now(), progress: stage('loading') });
    await setBusy(true);
    await sleep(300);

    // mock of the worker's garment classifier
    if (job.category === 'auto') {
      await store.updateJob(job.id, { progress: stage('classifying') });
      await sleep(500);
      job.category = 'one-piece';
      await store.updateJob(job.id, { category: job.category });
    }

    // cancel check before generation, like the worker's probe at step 0
    const latest = await store.getJob(job.id);
    if (!latest || latest.status === 'cancelled') return;

    await store.updateJob(job.id, { progress: stage('preparing') });
    await sleep(300);

    // simulate AI processing: total comes from the loop length, like the real tqdm wrapper
    const steps = Array.from({ length: MOCK_STEPS });
    await store.updateJob(job.id, { progress: stage('generating', 0, steps.length) });
    for (let i = 1; i <= steps.length; i++) {
      await sleep(200);
      await store.updateJob(job.id, { progress: stage('generating', i, steps.length) });
    }
    await sleep(200);
    await store.updateJob(job.id, { progress: stage('uploading', steps.length, steps.length) });

    // mock result = copy of person photo
    const personPath = store.imagePath(job.personKey);
    if (!personPath) {
      await store.updateJob(job.id, { status: 'failed', error: 'ไม่พบรูปคน', errorCode: 'generate_failed' });
      return;
    }
    const ext = job.personKey.split('.').pop();
    const resultBuffer = fs.readFileSync(personPath);
    const resultKey = await store.saveImage('result', resultBuffer, ext);

    await store.updateJob(job.id, { status: 'done', resultKey, adviceStatus: 'pending', progress: stage('advice') });

    // mock AI stylist: arrives a moment after the image, like the real worker
    await sleep(2000);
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
  } finally {
    if (job && busy) await setBusy(false);
    running = false;
  }
}

function start() {
  if (intervalId) return;
  startedAt = Date.now();
  heartbeat();
  heartbeatId = setInterval(heartbeat, HEARTBEAT_MS);
  intervalId = setInterval(processJob, 2000);
}

// the heartbeat file stays: it goes stale and reads as offline, like the real worker
function stop() {
  if (intervalId) {
    clearInterval(intervalId);
    intervalId = null;
  }
  if (heartbeatId) {
    clearInterval(heartbeatId);
    heartbeatId = null;
  }
}

module.exports = { start, stop };
