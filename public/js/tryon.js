// Try-on page: pick a person (new photo, or the latest look for layering) + a garment,
// wait in the "fitting room", then show the result and the AI stylist's advice.

const MAX_BYTES = 8 * 1024 * 1024;
const TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const POLL_MS = 1500;
const TIMEOUT_MS = 4 * 60 * 1000;
const ADVICE_TIMEOUT_MS = 2 * 60 * 1000;
const STAGES = [
  [0, 'ส่งรูปเข้าห้องลองชุด'],
  [8, 'ตรวจท่าทางและสัดส่วน'],
  [20, 'ใส่ชุดให้'],
  [40, 'เก็บรายละเอียดผ้าและแสง'],
  [90, 'ใช้เวลานานกว่าปกตินิดหน่อย รออีกแป๊บ'],
];
const SCORE_PARTS = [
  ['body', 'เข้ากับตัวคุณ'],
  ['match', 'เข้ากับชิ้นอื่นที่ใส่อยู่'],
  ['shoes', 'รองเท้า'],
];

const $ = (id) => document.getElementById(id);
const state = {
  // who is trying on: { kind: 'file', file, url } or { kind: 'base', jobId, url } (latest look, for layering)
  input: null,
  mode: 'catalog',
  items: [],
  item: null,
  garment: null,
  garmentUrl: null,
  job: null, // the job on screen: { id, input, garment, started, timers..., resultUrl, advice }
  lastScore: null, // overall score of the previous look in this session, to show the change
};

// ── person ─────────────────────────────────────────────────
function checkFile(file) {
  if (!TYPES.includes(file.type)) return 'รองรับเฉพาะรูป JPG, PNG หรือ WEBP';
  if (file.size > MAX_BYTES) return 'รูปใหญ่เกิน 8 MB ลองย่อรูปก่อน';
  return null;
}

function setInput(input) {
  if (state.input && state.input.kind === 'file' && state.input !== input && !isInUse(state.input)) {
    URL.revokeObjectURL(state.input.url);
  }
  state.input = input;
  const zone = $('personZone');
  if (input) {
    $('personPreview').src = input.url;
    zone.classList.add('has-file');
  } else {
    $('personFile').value = '';
    $('personPreview').removeAttribute('src');
    zone.classList.remove('has-file');
  }
  $('step1').classList.toggle('is-done', !!input);
  $('baseNote').hidden = !(input && input.kind === 'base');
  renderPicks();
}

// a file input is still shown as "before" on the result page
function isInUse(input) {
  return state.job && state.job.input === input;
}

function setPersonFile(file) {
  const err = checkFile(file);
  if (err) return showFieldError('step1', err);
  clearFieldError('step1');
  setInput({ kind: 'file', file, url: URL.createObjectURL(file) });
}

function setGarmentFile(file) {
  const err = checkFile(file);
  if (err) return showFieldError('step2', err);
  clearFieldError('step2');
  if (state.garmentUrl) URL.revokeObjectURL(state.garmentUrl);
  state.garment = file;
  state.garmentUrl = URL.createObjectURL(file);
  $('garmentPreview').src = state.garmentUrl;
  $('garmentZone').classList.add('has-file');
  renderPicks();
}

function wireDropzone(zone, input, onFile) {
  input.addEventListener('change', () => input.files[0] && onFile(input.files[0]));
  zone.addEventListener('dragover', (e) => { e.preventDefault(); zone.classList.add('is-dragover'); });
  zone.addEventListener('dragleave', () => zone.classList.remove('is-dragover'));
  zone.addEventListener('drop', (e) => {
    e.preventDefault();
    zone.classList.remove('is-dragover');
    if (e.dataTransfer.files[0]) onFile(e.dataTransfer.files[0]);
  });
}
wireDropzone($('personZone'), $('personFile'), setPersonFile);
wireDropzone($('garmentZone'), $('garmentFile'), setGarmentFile);

// ── garment ────────────────────────────────────────────────
function setMode(mode) {
  state.mode = mode;
  document.querySelectorAll('.segmented button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.mode === mode)));
  $('catalogPanel').hidden = mode !== 'catalog';
  $('uploadPanel').hidden = mode !== 'upload';
  clearFieldError('step2');
  renderPicks();
}
document.querySelectorAll('.segmented button').forEach((b) => b.addEventListener('click', () => setMode(b.dataset.mode)));
document.querySelectorAll('#categoryChips input').forEach((r) => r.addEventListener('change', () => clearFieldError('step2')));

function selectItem(id) {
  state.item = state.items.find((i) => i.id === id) || null;
  document.querySelectorAll('#itemGrid .item-card').forEach((c) => c.setAttribute('aria-pressed', String(c.dataset.id === id)));
  clearFieldError('step2');
  renderPicks();
}

async function loadItems() {
  const grid = $('itemGrid');
  try {
    const res = await fetch('/api/items');
    state.items = await res.json();
    if (!state.items.length) {
      grid.innerHTML = '<p class="empty">ยังไม่มีชุดในร้าน ลองอัปรูปชุดเองได้</p>';
      return;
    }
    grid.innerHTML = state.items.map((item) => `
      <button type="button" class="item-card" data-id="${esc(item.id)}" aria-pressed="false">
        <img src="${esc(item.imageUrl)}" alt="" loading="lazy">
        <span class="item-info">
          <span class="item-name">${esc(item.name)}</span>
          <span class="item-meta"><span>${esc(CATEGORY_LABEL[item.category] || '')}</span><span class="item-price">${formatPrice(item.price)}</span></span>
        </span>
      </button>`).join('');
    grid.querySelectorAll('.item-card').forEach((c) => c.addEventListener('click', () => selectItem(c.dataset.id)));
    const preset = new URLSearchParams(location.search).get('itemId');
    if (preset) selectItem(preset);
  } catch {
    grid.innerHTML = '<p class="empty">โหลดรายการชุดไม่สำเร็จ ลองรีเฟรช หรืออัปรูปชุดเองแทน</p>';
  } finally {
    grid.removeAttribute('aria-busy');
  }
}

function itemGarment(item) {
  return { itemId: item.id, thumb: item.imageUrl, name: item.name, category: item.category, price: item.price };
}

// The garment the user means right now, derived from what is visible (never from stale state).
function currentGarment() {
  if (state.mode === 'catalog') return state.item && itemGarment(state.item);
  const checked = document.querySelector('#categoryChips input:checked');
  return state.garment && { file: state.garment, thumb: state.garmentUrl, name: 'ชุดที่อัปโหลด', category: checked ? checked.value : null };
}

function renderPicks() {
  const set = (el, url) => {
    el.classList.toggle('is-set', !!url);
    el.innerHTML = url ? `<img src="${esc(url)}" alt="">` : '';
  };
  set($('pickPerson'), state.input && state.input.url);
  const g = currentGarment();
  set($('pickGarment'), g && g.thumb);
}

// ── messages ───────────────────────────────────────────────
function showFieldError(step, msg) {
  const el = $(step + 'Error');
  el.textContent = msg;
  el.classList.add('is-visible');
  $(step).scrollIntoView({ behavior: 'smooth', block: 'center' });
}
function clearFieldError(step) { $(step + 'Error').classList.remove('is-visible'); }
function showPageError(msg) {
  $('pageError').textContent = msg;
  $('pageError').hidden = false;
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function showView(name) {
  $('viewForm').hidden = name !== 'form';
  $('viewFitting').hidden = name !== 'fitting';
  $('viewResult').hidden = name !== 'result';
  $('actionbar').hidden = name !== 'form';
  if (name !== 'form') window.scrollTo({ top: 0 });
}

// ── submit + fitting room ──────────────────────────────────
$('submitBtn').addEventListener('click', () => {
  $('pageError').hidden = true;
  if (!state.input) return showFieldError('step1', 'เลือกรูปคนที่จะลองชุดก่อน');
  const g = currentGarment();
  if (!g) return showFieldError('step2', state.mode === 'catalog' ? 'เลือกชุดจากร้าน 1 ชุด' : 'เลือกรูปชุดที่จะลอง');
  if (!g.category) return showFieldError('step2', 'เลือกว่าชุดนี้เป็นเสื้อ กางเกง/กระโปรง หรือชุดเดรส');
  submit(state.input, g);
});

async function submit(input, garment) {
  const form = new FormData();
  if (input.kind === 'base') form.append('baseJobId', input.jobId);
  else form.append('person', input.file);
  form.append('category', garment.category);
  if (garment.itemId) form.append('itemId', garment.itemId);
  else form.append('garment', garment.file);

  $('submitBtn').disabled = true;
  try {
    const res = await fetch('/api/tryon', { method: 'POST', body: form });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'ส่งรูปไม่สำเร็จ ลองอีกครั้ง');
    startFitting(data.id, input, garment);
  } catch (err) {
    showView('form');
    showPageError(err.message === 'Failed to fetch' ? 'เชื่อมต่อไม่ได้ ตรวจอินเทอร์เน็ตแล้วลองอีกครั้ง' : err.message);
  } finally {
    $('submitBtn').disabled = false;
  }
}

function startFitting(jobId, input, garment) {
  stopJob();
  $('fittingPerson').src = input.url;
  $('fittingGarment').src = garment.thumb;
  showView('fitting');
  const job = state.job = { id: jobId, input, garment, started: Date.now(), cancelled: false };
  tick();
  job.ticker = setInterval(tick, 1000);
  poll(job);
}

function tick() {
  const s = Math.floor((Date.now() - state.job.started) / 1000);
  $('fittingTime').textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')} · ปกติใช้เวลาประมาณ 1 นาที`;
  // estimated, never reaches the end before the real result arrives
  $('fittingBar').style.transform = `scaleX(${Math.min(0.95, 1 - Math.exp(-s / 35))})`;
  const stage = STAGES.filter(([t]) => s >= t).pop()[1];
  if ($('fittingStage').textContent !== stage) $('fittingStage').textContent = stage;
}

function stopJob() {
  const job = state.job;
  if (!job) return;
  job.cancelled = true;
  clearInterval(job.ticker);
  clearTimeout(job.timer);
}

async function poll(job) {
  if (job.cancelled) return;
  const waitingForAdvice = !!job.resultUrl;
  const limit = waitingForAdvice ? job.resultAt + ADVICE_TIMEOUT_MS : job.started + TIMEOUT_MS;
  if (Date.now() > limit) {
    if (waitingForAdvice) return renderAdvice('failed');
    stopJob();
    showView('form');
    return showPageError('ใช้เวลานานเกินไป ระบบลองชุดอาจไม่ว่าง ลองอีกครั้งในอีกสักครู่');
  }
  try {
    const res = await fetch('/api/tryon/' + encodeURIComponent(job.id));
    const data = await res.json();
    if (job.cancelled) return;
    if (data.status === 'failed') {
      stopJob();
      showView('form');
      return showPageError(data.error || 'ลองชุดไม่สำเร็จ ลองใหม่อีกครั้ง');
    }
    if (data.status === 'done') {
      if (!waitingForAdvice) {
        clearInterval(job.ticker);
        if (data.category) job.garment.category = data.category; // "auto" -> what the AI saw
        job.resultUrl = data.resultUrl;
        job.resultAt = Date.now();
        showResult(job);
      }
      if (data.adviceStatus === 'done' && data.advice) return renderAdvice('done', data.advice);
      if (data.adviceStatus === 'failed') return renderAdvice('failed');
    }
  } catch { /* network blip: keep waiting until the timeout */ }
  job.timer = setTimeout(() => poll(job), POLL_MS);
}

$('cancelBtn').addEventListener('click', () => { stopJob(); showView('form'); });

// ── result ─────────────────────────────────────────────────
function showResult(job) {
  const after = $('afterImage');
  after.onload = () => { $('resultCompare').style.aspectRatio = `${after.naturalWidth} / ${after.naturalHeight}`; };
  $('beforeImage').src = job.input.url;
  after.src = job.resultUrl;
  $('resultCompare').querySelector('input').value = 50;
  $('resultCompare').style.setProperty('--pos', '50%');
  const g = job.garment;
  $('resultGarmentImg').src = g.thumb;
  $('resultGarmentName').textContent = g.name;
  $('resultGarmentMeta').textContent = [CATEGORY_LABEL[g.category], g.price != null ? formatPrice(g.price) : ''].filter(Boolean).join(' · ');
  renderAdvice('pending');
  showView('result');
  $('result-title').focus({ preventScroll: true });
}

function scoreTone(n) {
  return n >= 8 ? 'good' : n >= 5 ? 'ok' : 'low';
}

function renderAdvice(status, a) {
  const body = $('adviceBody');
  if (status === 'pending') {
    body.innerHTML = `<p class="advice-wait"><span class="dot-pulse" aria-hidden="true"></span>กำลังดูลุคนี้ อีกไม่กี่วินาที</p>
      <div class="skeleton" aria-hidden="true"><span></span><span></span><span></span></div>`;
    return;
  }
  if (status === 'failed' || !a) {
    body.innerHTML = '<p class="advice-wait">ตอนนี้สไตลิสต์ AI ไม่ว่าง แต่รูปลองชุดใช้ได้ตามปกติ</p>';
    return;
  }
  const job = state.job;
  job.advice = a;
  const s = a.scores || {};
  const prev = state.lastScore;
  const delta = prev != null ? s.overall - prev : null;
  const deltaText = delta == null ? ''
    : delta > 0 ? `<p class="advice-delta up">ดีขึ้นจากลุคก่อน ${prev} → ${s.overall}</p>`
    : delta < 0 ? `<p class="advice-delta down">ลุคก่อนได้ ${prev} ลุคนี้ได้ ${s.overall}</p>`
    : `<p class="advice-delta">เท่ากับลุคก่อน (${prev})</p>`;
  const list = (items, cls) => items && items.length
    ? `<ul class="advice-list ${cls}">${items.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>` : '';
  const sug = a.suggestion && state.items.find((i) => i.id === a.suggestion.itemId);
  const sugAction = sug && layersOn(job.garment.category, sug.category) ? 'ใส่เพิ่มบนลุคนี้' : 'ลองใส่แทน';

  body.innerHTML = `
    <div class="advice-head">
      <div class="advice-score tone-${scoreTone(s.overall)}"><strong>${esc(s.overall)}</strong><span>/10</span></div>
      <div>
        <p class="advice-verdict">${esc(a.verdict)}</p>
        ${deltaText}
      </div>
    </div>
    <ul class="advice-bars">
      ${SCORE_PARTS.filter(([k]) => s[k] != null).map(([k, label]) => `
        <li><span>${label}</span>
          <span class="bar tone-${scoreTone(s[k])}" role="img" aria-label="${label} ${s[k]} จาก 10"><span style="transform:scaleX(${s[k] / 10})"></span></span>
          <b>${esc(s[k])}</b></li>`).join('')}
    </ul>
    ${list(a.good, 'is-good')}
    ${list(a.improve, 'is-improve')}
    ${a.shoesTip ? `<p class="advice-note"><b>รองเท้า</b> ${esc(a.shoesTip)}</p>` : ''}
    ${a.better ? `<p class="advice-note"><b>แบบที่เหมาะกว่า</b> ${esc(a.better)}</p>` : ''}
    ${a.occasions && a.occasions.length ? `<p class="advice-note"><b>เหมาะใส่ไป</b> ${a.occasions.map(esc).join(' · ')}</p>` : ''}
    ${sug ? `
      <div class="advice-suggest">
        <img src="${esc(sug.imageUrl)}" alt="">
        <div>
          <small>แนะนำจากร้าน</small>
          <strong>${esc(sug.name)}</strong>
          <span>${esc(a.suggestion.reason)}</span>
        </div>
        <button type="button" class="btn btn-primary" id="suggestBtn">${sugAction}</button>
      </div>` : ''}`;
  if (sug) $('suggestBtn').addEventListener('click', () => trySuggestion(sug));
  state.lastScore = s.overall;
}

// A top goes over trousers (layer on the latest look); the same kind of piece, or a dress, replaces it.
function layersOn(currentCategory, nextCategory) {
  return currentCategory !== nextCategory && currentCategory !== 'one-piece' && nextCategory !== 'one-piece';
}

function latestLook(job) {
  return { kind: 'base', jobId: job.id, url: job.resultUrl };
}

function trySuggestion(item) {
  const job = state.job;
  const input = layersOn(job.garment.category, item.category) ? latestLook(job) : job.input;
  setInput(input);
  selectItem(item.id);
  setMode('catalog');
  submit(input, itemGarment(item));
}

$('saveBtn').addEventListener('click', async () => {
  const url = state.job.resultUrl;
  try {
    const blob = await (await fetch(url)).blob();
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'tryon-result.jpg';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  } catch {
    window.open(url, '_blank', 'noopener'); // cross-origin without CORS: open it, long-press to save
  }
});

$('layerBtn').addEventListener('click', () => {
  setInput(latestLook(state.job));
  state.item = null;
  document.querySelectorAll('#itemGrid .item-card').forEach((c) => c.setAttribute('aria-pressed', 'false'));
  renderPicks();
  showView('form');
  $('step2').scrollIntoView({ behavior: 'smooth', block: 'start' });
});

$('againBtn').addEventListener('click', () => {
  setInput(state.job.input); // same person / look as this try, another piece
  showView('form');
  $('step2').scrollIntoView({ behavior: 'smooth', block: 'start' });
});

$('newPersonBtn').addEventListener('click', () => {
  setInput(null);
  state.lastScore = null;
  showView('form');
  $('step1').scrollIntoView({ behavior: 'smooth', block: 'start' });
});

loadItems();
renderPicks();
