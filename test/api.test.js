const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const app = require('../server.js');
const mockWorker = require('../src/mockWorker');

// minimal PNG bytes (content doesn't matter — mimetype is set via Blob type)
const pngBytes = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108020000009077' +
    '053de00000000c4944415408d763f8cfc00000000200010012ddd00010000' +
    '000049454e44ae426082',
  'hex',
);

let server;
let base;

test.before(async () => {
  // clear jobs for a clean run
  const jobsFile = path.join(process.cwd(), 'data', 'jobs.json');
  fs.writeFileSync(jobsFile, '[]');

  await new Promise((resolve) => {
    server = app.listen(0, resolve);
  });
  base = `http://localhost:${server.address().port}`;
  mockWorker.start();
});

test.after(async () => {
  mockWorker.stop();
  await new Promise((resolve) => server.close(resolve));
});

test('items list works', async () => {
  const res = await fetch(`${base}/api/items`);
  assert.strictEqual(res.status, 200);
  const items = await res.json();
  assert.ok(Array.isArray(items), 'items should be an array');
  assert.ok(items.length >= 4, 'should have at least 4 seeded items');
});

test('invalid upload rejected', async () => {
  const formData = new FormData();
  formData.append('category', 'top');
  const res = await fetch(`${base}/api/tryon`, { method: 'POST', body: formData });
  assert.strictEqual(res.status, 400);
  const body = await res.json();
  assert.ok(body.error, 'should have Thai error message');
});

test('upload -> job pending -> eventually done', async () => {

  const formData = new FormData();
  formData.append('person', new Blob([pngBytes], { type: 'image/png' }), 'person.png');
  formData.append('garment', new Blob([pngBytes], { type: 'image/png' }), 'garment.png');
  formData.append('category', 'top');

  const res = await fetch(`${base}/api/tryon`, { method: 'POST', body: formData });
  assert.strictEqual(res.status, 202);
  const job = await res.json();
  assert.strictEqual(job.status, 'pending');

  let finalJob;
  for (let i = 0; i < 30; i++) {
    await new Promise((r) => setTimeout(r, 1000));
    const r = await fetch(`${base}/api/tryon/${job.id}`);
    finalJob = await r.json();
    if (finalJob.status === 'done' || finalJob.status === 'failed') break;
  }
  assert.strictEqual(finalJob.status, 'done');
  assert.ok(finalJob.resultUrl, 'should have resultUrl');
});

// ── live progress (design §12.1) ────────────────────────────────
const store = require('../src/store');
const WORKER_FILE = path.join(process.cwd(), 'data', 'worker.json');
const PRIVATE_KEYS = ['personKey', 'garmentKey', 'resultKey'];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let doneJobId;

function pngForm(category = 'top') {
  const formData = new FormData();
  formData.append('person', new Blob([pngBytes], { type: 'image/png' }), 'person.png');
  formData.append('garment', new Blob([pngBytes], { type: 'image/png' }), 'garment.png');
  formData.append('category', category);
  return formData;
}

async function getStatus(id) {
  const res = await fetch(`${base}/api/tryon/${id}`);
  const body = await res.json();
  for (const k of PRIVATE_KEYS) assert.ok(!(k in body), `response must not expose ${k}`);
  return body;
}

test('progress: stages in order, real steps, timestamps, old fields kept', async () => {
  const res = await fetch(`${base}/api/tryon`, { method: 'POST', body: pngForm('top') });
  assert.strictEqual(res.status, 202);
  const { id } = await res.json();
  const order = ['loading', 'classifying', 'preparing', 'generating', 'uploading'];
  const seen = [];
  let last;
  for (let i = 0; i < 100; i++) {
    last = await getStatus(id);
    assert.ok(last.createdAt, 'createdAt always present');
    if (last.status === 'processing') {
      assert.ok(last.startedAt >= last.createdAt, 'startedAt >= createdAt');
      if (last.progress) {
        const p = last.progress;
        assert.ok(order.includes(p.stage), `known stage ${p.stage}`);
        assert.ok(p.ageMs >= 0);
        if (p.stage === 'generating') {
          assert.ok(p.total > 0 && p.step >= 0 && p.step <= p.total, 'step within total');
        }
        if (seen[seen.length - 1] !== p.stage) seen.push(p.stage);
      }
    }
    if (last.status === 'done' || last.status === 'failed') break;
    await sleep(200);
  }
  assert.strictEqual(last.status, 'done');
  assert.ok(seen.includes('generating'), 'saw generating');
  assert.ok(!seen.includes('classifying'), 'no classifying for a known category');
  const idx = seen.map((s) => order.indexOf(s));
  assert.deepStrictEqual(idx, [...idx].sort((a, b) => a - b), 'stages never go back');
  for (const k of ['id', 'status', 'category', 'resultUrl', 'adviceStatus']) assert.ok(k in last, `field ${k} kept`);
  doneJobId = id;
});

test('queue position counts the jobs ahead', async () => {
  mockWorker.stop();
  await sleep(4000); // let a job in flight finish
  const ids = [];
  for (let i = 0; i < 2; i++) {
    const res = await fetch(`${base}/api/tryon`, { method: 'POST', body: pngForm() });
    ids.push((await res.json()).id);
    await sleep(5); // distinct createdAt
  }
  const [first, second] = await Promise.all(ids.map(getStatus));
  assert.strictEqual(first.queuePosition, 0);
  assert.strictEqual(second.queuePosition, 1);
  for (const id of ids) await fetch(`${base}/api/tryon/${id}/cancel`, { method: 'POST' });
  mockWorker.start();
});

test('workerOnline: true, false when stale, null without heartbeat', async () => {
  mockWorker.stop();
  const job = await store.createJob({ personKey: 'x.png', garmentKey: 'y.png', category: 'top', itemId: null, garmentName: null, baseJobId: null });
  await store.saveWorkerStatus({ updatedAt: Date.now(), busy: false });
  assert.strictEqual((await getStatus(job.id)).workerOnline, true);
  await store.saveWorkerStatus({ updatedAt: Date.now() - 120000, busy: false });
  assert.strictEqual((await getStatus(job.id)).workerOnline, false);
  fs.rmSync(WORKER_FILE, { force: true });
  assert.strictEqual((await getStatus(job.id)).workerOnline, null);
  await store.cancelJob(job.id);
  mockWorker.start(); // writes a fresh heartbeat
});

test('cancel a pending job: 200, idempotent, never processed', async () => {
  mockWorker.stop();
  const res = await fetch(`${base}/api/tryon`, { method: 'POST', body: pngForm() });
  const { id } = await res.json();
  const c1 = await fetch(`${base}/api/tryon/${id}/cancel`, { method: 'POST' });
  assert.strictEqual(c1.status, 200);
  assert.deepStrictEqual(await c1.json(), { id, status: 'cancelled' });
  assert.strictEqual((await getStatus(id)).status, 'cancelled');
  const c2 = await fetch(`${base}/api/tryon/${id}/cancel`, { method: 'POST' });
  assert.strictEqual(c2.status, 200);
  mockWorker.start();
  await sleep(3000);
  const after = await getStatus(id);
  assert.strictEqual(after.status, 'cancelled');
  assert.ok(!('resultUrl' in after));
});

test('cancel a finished job -> 409, unknown id -> 404', async () => {
  const done = await fetch(`${base}/api/tryon/${doneJobId}/cancel`, { method: 'POST' });
  assert.strictEqual(done.status, 409);
  assert.ok((await done.json()).error);
  const bad = await fetch(`${base}/api/tryon/not-a-uuid/cancel`, { method: 'POST' });
  assert.strictEqual(bad.status, 404);
  assert.deepStrictEqual(await bad.json(), { error: 'ไม่พบงานที่ค้นหา' });
});

test('failed job returns errorCode with error', async () => {
  const job = await store.createJob({ personKey: 'x.png', garmentKey: 'y.png', category: 'auto', itemId: null, garmentName: null, baseJobId: null });
  await store.updateJob(job.id, { status: 'failed', error: 'ระบบดูประเภทชุดไม่ออก', errorCode: 'classify_failed' });
  const body = await getStatus(job.id);
  assert.strictEqual(body.status, 'failed');
  assert.strictEqual(body.errorCode, 'classify_failed');
  assert.ok(body.error);
});

test('expired baseJobId -> 400 base_expired', async () => {
  const formData = new FormData();
  formData.append('baseJobId', '00000000-0000-4000-8000-000000000000');
  formData.append('itemId', 'x');
  formData.append('category', 'top');
  const res = await fetch(`${base}/api/tryon`, { method: 'POST', body: formData });
  assert.strictEqual(res.status, 400);
  const body = await res.json();
  assert.strictEqual(body.errorCode, 'base_expired');
  assert.ok(body.error);
});

test('store parity: local and aws export the same interface', () => {
  const prev = process.env.BUCKET;
  process.env.BUCKET = 'parity-test'; // creates an S3Client only, no network call
  try {
    const local = require('../src/store/local');
    const aws = require('../src/store/aws');
    assert.deepStrictEqual(Object.keys(aws).sort(), Object.keys(local).sort());
  } finally {
    if (prev === undefined) delete process.env.BUCKET;
    else process.env.BUCKET = prev;
  }
});
