// AWS store — same interface as local.js, everything in ONE S3 bucket
// (this AWS Academy lab allows no SQS, DynamoDB or IAM creation):
//   item/ person/ garment/ result/   images
//   catalog/items/<id>.json          shop catalog
//   jobs/<id>.json                   try-on job state (written by the app, then by the home GPU worker)
//   queue/<ms>-<id>                  empty marker per pending job; the worker takes them oldest first
// shortcut: S3 has no atomic claim, so this is safe for ONE worker only. Use SQS/DynamoDB if you add more.
// Credentials come from the SDK default provider chain (instance role on EC2, AWS_PROFILE on a laptop).

const { randomUUID } = require('node:crypto');

const {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  ListObjectsV2Command,
} = require('@aws-sdk/client-s3');
const { getSignedUrl } = require('@aws-sdk/s3-request-presigner');

const { SAMPLE_ITEMS, sampleImage } = require('./seed');

// ── config (read once at module load) ───────────────────────────
const AWS_REGION = process.env.AWS_REGION || 'us-east-1';
const BUCKET = process.env.BUCKET;
if (!BUCKET) {
  throw new Error('aws store: missing required environment variables: BUCKET');
}

const s3 = new S3Client({ region: AWS_REGION });

// ── helpers ─────────────────────────────────────────────────────
function contentTypeForExt(ext) {
  switch (ext) {
    case 'jpg':
    case 'jpeg':
      return 'image/jpeg';
    case 'png':
      return 'image/png';
    case 'webp':
      return 'image/webp';
    case 'svg':
      return 'image/svg+xml';
    default:
      return 'application/octet-stream';
  }
}

async function putJson(key, obj) {
  await s3.send(
    new PutObjectCommand({
      Bucket: BUCKET,
      Key: key,
      Body: JSON.stringify(obj),
      ContentType: 'application/json',
    }),
  );
}

async function getJson(key) {
  try {
    const res = await s3.send(new GetObjectCommand({ Bucket: BUCKET, Key: key }));
    return JSON.parse(await res.Body.transformToString());
  } catch (err) {
    if (err.name === 'NoSuchKey') return null;
    throw err;
  }
}

async function listKeys(prefix) {
  const keys = [];
  let ContinuationToken;
  do {
    const res = await s3.send(
      new ListObjectsV2Command({ Bucket: BUCKET, Prefix: prefix, ContinuationToken }),
    );
    for (const o of res.Contents || []) keys.push(o.Key);
    ContinuationToken = res.NextContinuationToken;
  } while (ContinuationToken);
  return keys;
}

// ids come from URLs: only accept UUIDs so they can never point outside their prefix
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// ── seeding (runs once per process, on first empty listItems) ───
let seedPromise = null;

async function ensureSeeded() {
  if (seedPromise) return seedPromise;
  seedPromise = (async () => {
    for (const s of SAMPLE_ITEMS) {
      const imageKey = await saveImage('item', sampleImage(s), 'jpg');
      await addItem({ name: s.name, category: s.category, price: s.price, imageKey });
    }
  })();
  try {
    await seedPromise;
  } catch (err) {
    seedPromise = null; // allow a later call to retry
    throw err;
  }
  return seedPromise;
}

// ── store interface (all async) ──────────────────────────────────

async function saveImage(kind, buffer, ext) {
  const key = `${kind}/${randomUUID()}.${ext}`;
  await s3.send(
    new PutObjectCommand({
      Bucket: BUCKET,
      Key: key,
      Body: buffer,
      ContentType: contentTypeForExt(ext),
    }),
  );
  return key;
}

async function imageUrl(key) {
  if (!key) return null;
  const command = new GetObjectCommand({ Bucket: BUCKET, Key: key });
  return getSignedUrl(s3, command, { expiresIn: 3600 });
}

// local mode only route — nothing to return in aws mode
function imagePath(_key) {
  return null;
}

async function readAllItems() {
  const keys = await listKeys('catalog/items/');
  const items = (await Promise.all(keys.map(getJson))).filter(Boolean);
  return items.sort((a, b) => a.createdAt - b.createdAt);
}

async function listItems() {
  let items = await readAllItems();
  if (items.length === 0) {
    await ensureSeeded();
    items = await readAllItems();
  }
  return items;
}

async function getItem(id) {
  if (!UUID_RE.test(id || '')) return null;
  return getJson(`catalog/items/${id}.json`);
}

async function addItem({ name, category, price, imageKey }) {
  const item = { id: randomUUID(), name, category, price, imageKey, createdAt: Date.now() };
  await putJson(`catalog/items/${item.id}.json`, item);
  return item;
}

async function createJob(fields) {
  const now = Date.now();
  const job = {
    id: randomUUID(),
    status: 'pending',
    ...fields, // personKey, garmentKey, category, itemId, garmentName, baseJobId
    createdAt: now,
    updatedAt: now,
  };
  await putJson(`jobs/${job.id}.json`, job);
  // job first, marker second: the worker never sees a marker without its job
  await s3.send(
    new PutObjectCommand({
      Bucket: BUCKET,
      Key: `queue/${String(now).padStart(15, '0')}-${job.id}`,
      Body: '',
    }),
  );
  return job;
}

async function getJob(id) {
  if (!UUID_RE.test(id || '')) return null;
  return getJson(`jobs/${id}.json`);
}

async function updateJob(id, patch) {
  const job = await getJob(id);
  if (!job) return null;
  Object.assign(job, patch, { updatedAt: Date.now() });
  await putJson(`jobs/${id}.json`, job);
  return job;
}

// extra helper for mockWorker (local mode only) — nothing in aws mode
async function getOldestPendingJob() {
  return null;
}

module.exports = {
  saveImage,
  imagePath,
  imageUrl,
  listItems,
  getItem,
  addItem,
  createJob,
  getJob,
  updateJob,
  getOldestPendingJob,
};
