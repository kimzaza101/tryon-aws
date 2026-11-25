const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const app = require('../server.js');
const mockWorker = require('../src/mockWorker');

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
  // minimal PNG bytes (content doesn't matter — mimetype is set via Blob type)
  const pngBytes = Buffer.from(
    '89504e470d0a1a0a0000000d49484452000000010000000108020000009077' +
      '053de00000000c4944415408d763f8cfc00000000200010012ddd00010000' +
      '000049454e44ae426082',
    'hex',
  );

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
