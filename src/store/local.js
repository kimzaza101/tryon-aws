const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { SAMPLE_ITEMS, sampleImage } = require('./seed');

const DATA_DIR = path.join(__dirname, '..', '..', 'data');
const UPLOADS_DIR = path.join(DATA_DIR, 'uploads');
const RESULTS_DIR = path.join(DATA_DIR, 'results');
const ITEMS_FILE = path.join(DATA_DIR, 'items.json');
const JOBS_FILE = path.join(DATA_DIR, 'jobs.json');

// ── helpers ─────────────────────────────────────────────────────
function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf-8'));
  } catch {
    return [];
  }
}

function writeJson(file, data) {
  fs.writeFileSync(file, JSON.stringify(data, null, 2));
}

function seedIfEmpty() {
  const items = readJson(ITEMS_FILE);
  if (items.length > 0) return;
  for (const s of SAMPLE_ITEMS) {
    const key = `${crypto.randomUUID()}.jpg`;
    fs.writeFileSync(path.join(UPLOADS_DIR, key), sampleImage(s));
    items.push({
      id: crypto.randomUUID(),
      name: s.name,
      category: s.category,
      price: s.price,
      imageKey: key,
    });
  }
  writeJson(ITEMS_FILE, items);
}

// ── create dirs + seed on module load ───────────────────────────
fs.mkdirSync(UPLOADS_DIR, { recursive: true });
fs.mkdirSync(RESULTS_DIR, { recursive: true });
if (!fs.existsSync(ITEMS_FILE)) fs.writeFileSync(ITEMS_FILE, '[]');
if (!fs.existsSync(JOBS_FILE)) fs.writeFileSync(JOBS_FILE, '[]');
seedIfEmpty();

// ── store interface (all async) ──────────────────────────────────

async function saveImage(kind, buffer, ext) {
  const id = crypto.randomUUID();
  const key = `${id}.${ext}`;
  const dir = kind === 'result' ? RESULTS_DIR : UPLOADS_DIR;
  fs.writeFileSync(path.join(dir, key), buffer);
  return key;
}

// sync helper used by /img/:key route and mockWorker (local mode only)
function imagePath(key) {
  const p1 = path.join(UPLOADS_DIR, key);
  if (fs.existsSync(p1)) return p1;
  const p2 = path.join(RESULTS_DIR, key);
  if (fs.existsSync(p2)) return p2;
  return null;
}

async function imageUrl(key) {
  return `/img/${key}`;
}

async function listItems() {
  return readJson(ITEMS_FILE);
}

async function getItem(id) {
  return readJson(ITEMS_FILE).find((i) => i.id === id) || null;
}

async function addItem({ name, category, price, imageKey }) {
  const items = readJson(ITEMS_FILE);
  const item = { id: crypto.randomUUID(), name, category, price, imageKey };
  items.push(item);
  writeJson(ITEMS_FILE, items);
  return item;
}

async function createJob(fields) {
  const jobs = readJson(JOBS_FILE);
  const now = Date.now();
  const job = {
    id: crypto.randomUUID(),
    status: 'pending',
    ...fields, // personKey, garmentKey, category, itemId, garmentName, baseJobId
    createdAt: now,
    updatedAt: now,
  };
  jobs.push(job);
  writeJson(JOBS_FILE, jobs);
  return job;
}

async function getJob(id) {
  return readJson(JOBS_FILE).find((j) => j.id === id) || null;
}

async function updateJob(id, patch) {
  const jobs = readJson(JOBS_FILE);
  const job = jobs.find((j) => j.id === id);
  if (!job) return null;
  Object.assign(job, patch, { updatedAt: Date.now() });
  writeJson(JOBS_FILE, jobs);
  return job;
}

// extra helper for mockWorker (local mode only)
async function getOldestPendingJob() {
  const jobs = readJson(JOBS_FILE);
  const pending = jobs.filter((j) => j.status === 'pending');
  pending.sort((a, b) => a.createdAt - b.createdAt);
  return pending[0] || null;
}

// ── live progress: queue position, heartbeat, cancel ───────────
const WORKER_FILE = path.join(DATA_DIR, 'worker.json');

async function getQueuePosition(job) {
  return readJson(JOBS_FILE).filter((j) => j.status === 'pending' && j.createdAt < job.createdAt).length;
}

// heartbeat written by mockWorker; no file = never seen a worker (null)
async function getWorkerStatus() {
  try {
    return JSON.parse(fs.readFileSync(WORKER_FILE, 'utf-8'));
  } catch {
    return null;
  }
}

async function saveWorkerStatus(status) {
  writeJson(WORKER_FILE, status);
}

async function cancelJob(id) {
  const job = await getJob(id);
  if (!job) return null;
  if (job.status === 'cancelled') return { job, outcome: 'already' };
  if (job.status === 'done' || job.status === 'failed') return { job, outcome: 'finished' };
  const updated = await updateJob(id, { status: 'cancelled', cancelledAt: Date.now() });
  return { job: updated, outcome: 'cancelled' };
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
  getQueuePosition,
  getWorkerStatus,
  saveWorkerStatus,
  cancelJob,
};
