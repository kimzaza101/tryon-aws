// Try-on page: pick a person (new photo, or the latest look for layering) + a garment,
// wait in the "fitting room" (real queue position and progress from the worker), then show the result
// and the AI stylist's advice.

const MAX_BYTES = 8 * 1024 * 1024;
const TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const POLL_MS = 1500;
const TIMEOUT_MS = 4 * 60 * 1000;         // from the moment the worker starts the job
const ADVICE_TIMEOUT_MS = 2 * 60 * 1000;
const QUEUE_TIMEOUT_MS = 10 * 60 * 1000;  // waiting in the queue (decision 8)
const NOT_PICKED_MS = 30 * 1000;          // position 0 but the worker has not started
const STALL_MS = 60 * 1000;               // no progress change while processing
const NET_FAILS_NOTE = 3;                 // consecutive failed polls before telling the user
const STAGE_TEXT = {
  loading: 'กำลังรับรูปเข้าห้องลองชุด',
  classifying: 'AI กำลังดูว่าชุดนี้เป็นเสื้อ กางเกง/กระโปรง หรือชุดเดรส',
  preparing: 'ตรวจท่าทางและสัดส่วนร่างกาย',
  generating: 'กำลังใส่ชุดให้',
  uploading: 'เกือบเสร็จแล้ว กำลังส่งรูปกลับมา',
};
// share of the bar per stage: [start, end]; generating fills its range by step / total
const STAGE_RANGE = {
  loading: [0, 0.05], classifying: [0.05, 0.12], preparing: [0.12, 0.2],
  generating: [0.2, 0.92], uploading: [0.92, 0.97],
};
const SCORE_PARTS = [
  ['body', 'เข้ากับตัวคุณ'],
  ['match', 'เข้ากับชิ้นอื่นที่ใส่อยู่'],
  ['shoes', 'รองเท้า'],
];

const $ = (id) => document.getElementById(id);
const state = {
  // who is trying on: { kind: 'file', file, url } or { kind: 'base', jobId, url, category } (latest look, for layering)
  input: null,
  mode: 'catalog',
  items: [],
  item: null,
  garment: null,
  garmentUrl: null,
  job: null, // the job on screen: { id, input, garment, started, timers..., resultUrl, advice }
  lastScore: null, // overall score of the previous look in this session, to show the change
  lastSubmit: null, // { input, garment } for the "ลองอีกครั้ง" button
  submitting: false,
  tipsCollapsed: false,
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
  if (!state.tipsCollapsed) { // fold the photo tips once; the user can open them again
    state.tipsCollapsed = true;
    $('photoTips').open = false;
  }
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
document.querySelectorAll('#categoryChips input').forEach((r) => r.addEventListener('change', () => {
  clearFieldError('step2');
  $('categoryChips').classList.remove('is-attention');
  renderPicks();
}));

function selectItem(id) {
  state.item = state.items.find((i) => i.id === id) || null;
  document.querySelectorAll('#itemGrid .item-card').forEach((c) => c.setAttribute('aria-pressed', String(c.dataset.id === id)));
  clearFieldError('step2');
  renderPicks();
}

// Forget the garment so the next piece is a fresh choice (layering / "another piece").
function clearGarment() {
  state.item = null;
  document.querySelectorAll('#itemGrid .item-card').forEach((c) => c.setAttribute('aria-pressed', 'false'));
  if (state.garmentUrl) URL.revokeObjectURL(state.garmentUrl);
  state.garment = null;
  state.garmentUrl = null;
  $('garmentFile').value = '';
  $('garmentPreview').removeAttribute('src');
  $('garmentZone').classList.remove('has-file');
  const auto = document.querySelector('#categoryChips input[value="auto"]');
  if (auto) auto.checked = true;
  setMode('catalog');
}

async function loadItems() {
  const grid = $('itemGrid');
  grid.setAttribute('aria-busy', 'true');
  grid.innerHTML = skeletonCards();
  try {
    state.items = await fetchItems();
    if (!state.items.length) {
      grid.innerHTML = `<div class="load-error"><p class="empty">ยังไม่มีชุดในร้าน</p>
        <button type="button" class="btn btn-ghost" id="uploadInsteadBtn">อัปรูปชุดเองแทน</button></div>`;
      $('uploadInsteadBtn').addEventListener('click', () => setMode('upload'));
      return;
    }
    const presetId = new URLSearchParams(location.search).get('itemId');
    const preset = presetId && state.items.find((i) => i.id === presetId);
    // the item picked on the shop page goes first, so nobody has to scroll for it
    const ordered = preset ? [preset, ...state.items.filter((i) => i !== preset)] : state.items;
    grid.innerHTML = ordered.map((item) => `
      <button type="button" class="item-card" data-id="${esc(item.id)}" aria-pressed="false" aria-describedby="step2Error">
        <img src="${esc(item.imageUrl)}" alt="" loading="lazy">
        <span class="item-info">
          <span class="item-name">${esc(item.name)}</span>
          <span class="item-meta"><span>${esc(CATEGORY_LABEL[item.category] || '')}</span><span class="item-price">${formatPrice(item.price)}</span></span>
        </span>
      </button>`).join('');
    grid.querySelectorAll('.item-card').forEach((c) => c.addEventListener('click', () => selectItem(c.dataset.id)));
    if (preset) {
      selectItem(preset.id);
      $('presetNote').textContent = `ชุดที่เลือกจากหน้าร้าน: ${preset.name}`;
      $('presetNote').hidden = false;
    } else if (presetId && !state.item) {
      setFieldError('step2', 'ไม่พบชุดที่เลือก กรุณาเลือกใหม่');
    }
  } catch {
    renderLoadError(grid, loadItems, 'โหลดรายการชุดไม่สำเร็จ ลองอีกครั้ง หรืออัปรูปชุดเองแทน');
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
  $('step2').classList.toggle('is-done', !!(g && g.category));
  markDone('step1', !!state.input);
  markDone('step2', !!(g && g.category));

  // what is still missing, next to the submit button
  const hint = $('submitHint');
  const ready = !!(state.input && g && g.category);
  hint.textContent = ready ? 'พร้อมแล้ว ใช้เวลาประมาณ 1 นาทีหลังถึงคิว'
    : !state.input && !g ? 'ยังไม่ได้เลือกรูปคนและชุด'
    : !state.input ? 'ยังไม่ได้เลือกรูปคน'
    : 'ยังไม่ได้เลือกชุด';
  hint.classList.toggle('is-ready', ready);

  // layering: say up front whether this piece goes over the look or replaces part of it
  const preview = $('layerPreview');
  const base = state.input && state.input.kind === 'base' ? state.input.category : null;
  if (base && g && g.category) {
    preview.textContent = g.category === 'auto' ? 'จะรู้ว่าใส่ทับหรือใส่แทนหลัง AI ดูประเภทชุดแล้ว'
      : layersOn(base, g.category) ? 'ชิ้นนี้จะใส่ทับลุคเดิม'
      : `ชิ้นนี้จะใส่แทน${CATEGORY_LABEL[base] || ''}เดิมในลุคนี้`;
    preview.hidden = false;
  } else {
    preview.hidden = true;
  }
}

// a finished step says so in words too, not only by colour
function markDone(step, done) {
  const head = $(step).querySelector('.step-head');
  let tag = head.querySelector('.step-done');
  if (done && !tag) {
    tag = document.createElement('span');
    tag.className = 'visually-hidden step-done';
    tag.textContent = 'เสร็จแล้ว';
    head.appendChild(tag);
  } else if (!done && tag) {
    tag.remove();
  }
}

// ── messages ───────────────────────────────────────────────
function setFieldError(step, msg) {
  const el = $(step + 'Error');
  el.textContent = msg;
  el.classList.add('is-visible');
}

function showFieldError(step, msg) {
  setFieldError(step, msg);
  $(step).scrollIntoView({ behavior: 'smooth', block: 'center' });
  // move focus to the first control to fix
  let target;
  if (step === 'step1') target = $('personFile');
  else if (state.mode === 'catalog') target = document.querySelector('#itemGrid .item-card');
  else if (!state.garment) target = $('garmentFile');
  else target = document.querySelector('#categoryChips input');
  if (target) target.focus({ preventScroll: true });
}
function clearFieldError(step) { $(step + 'Error').classList.remove('is-visible'); }

// Error at the top of the form with an optional recovery action, picked from errorCode only (never from the Thai text).
function showPageError(msg, opts = {}) {
  const box = $('pageError');
  box.textContent = '';
  const p = document.createElement('p');
  p.textContent = msg;
  box.appendChild(p);
  const action = (label, fn) => {
    const wrap = document.createElement('div');
    wrap.className = 'notice-actions';
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn btn-ghost';
    btn.textContent = label;
    btn.addEventListener('click', fn);
    wrap.appendChild(btn);
    box.appendChild(wrap);
  };
  const retry = () => {
    box.hidden = true;
    if (state.lastSubmit) submit(state.lastSubmit.input, state.lastSubmit.garment);
  };
  const code = opts.code;
  if (code === 'classify_failed') {
    setMode('upload');
    $('categoryChips').classList.add('is-attention');
  } else if (code === 'sample_image') {
    action('เลือกชุดอื่น', () => { box.hidden = true; clearGarment(); focusHeading('step2-title'); });
  } else if (code === 'base_expired') {
    setInput(null);
  } else if (opts.action === 'retry' || (opts.failed && code !== 'classify_failed')) {
    if (state.lastSubmit) action('ลองอีกครั้ง', retry);
  }
  box.hidden = false;
  if (code === 'classify_failed') {
    const top = document.querySelector('#categoryChips input[value="top"]');
    if (top) top.focus();
  } else if (code === 'base_expired') {
    $('personFile').focus();
  } else {
    box.focus();
  }
}

function focusHeading(id) {
  const el = $(id);
  el.focus({ preventScroll: true });
  el.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function showView(name) {
  $('viewForm').hidden = name !== 'form';
  $('viewFitting').hidden = name !== 'fitting';
  $('viewResult').hidden = name !== 'result';
  $('actionbar').hidden = name !== 'form';
  if (name !== 'form') window.scrollTo({ top: 0 });
  if (name === 'fitting') $('fitting-title').focus({ preventScroll: true });
}

// back to the form without an error: focus the step the user continues with
function backToForm() {
  showView('form');
  focusHeading(state.input ? 'step2-title' : 'step1-title');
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
  if (state.submitting) return; // no double submit from any button
  state.submitting = true;
  state.lastSubmit = { input, garment };
  const form = new FormData();
  if (input.kind === 'base') form.append('baseJobId', input.jobId);
  else form.append('person', input.file);
  form.append('category', garment.category);
  if (garment.itemId) form.append('itemId', garment.itemId);
  else form.append('garment', garment.file);

  const btn = $('submitBtn');
  btn.disabled = true;
  btn.setAttribute('aria-busy', 'true');
  btn.textContent = 'กำลังส่งรูป...';
  try {
    let res;
    try {
      res = await fetch('/api/tryon', { method: 'POST', body: form });
    } catch {
      showView('form');
      return showPageError('เชื่อมต่อไม่ได้ ตรวจอินเทอร์เน็ตแล้วลองอีกครั้ง', { action: 'retry' });
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      showView('form');
      const msg = data.error || 'ส่งรูปไม่สำเร็จ ลองอีกครั้ง';
      return showPageError(msg, res.status >= 500 ? { action: 'retry' } : { code: data.errorCode });
    }
    $('pageError').hidden = true;
    startFitting(data.id, input, garment);
  } finally {
    state.submitting = false;
    btn.disabled = false;
    btn.removeAttribute('aria-busy');
    btn.textContent = 'ลองชุดเลย';
  }
}

function startFitting(jobId, input, garment) {
  stopJob();
  $('fittingPerson').src = input.url;
  $('fittingGarment').src = garment.thumb;
  $('fittingStage').textContent = '';
  $('fittingStep').textContent = '';
  $('fittingNote').hidden = true;
  const box = $('fittingProgress');
  box.classList.add('is-indeterminate');
  box.removeAttribute('aria-valuenow');
  box.removeAttribute('aria-valuetext');
  $('fittingBar').style.transform = '';
  showView('fitting');
  const job = state.job = {
    id: jobId, input, garment, started: Date.now(), cancelled: false,
    processingAt: null, bar: 0, stageText: '', samples: [], zeroSince: null, fails: 0, workerOnline: undefined,
    status: 'pending', eta: null,
  };
  tick();
  job.ticker = setInterval(tick, 1000);
  poll(job);
}

const clock = (ms) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

// only the clock moves every second; bar and stage follow the real data from poll()
function tick() {
  const job = state.job;
  if (!job) return;
  if (job.status === 'processing') {
    const eta = etaText(job);
    $('fittingTime').textContent = `ผ่านไป ${clock(Date.now() - job.processingAt)}${eta ? ' · ' + eta : ''}`;
  } else {
    $('fittingTime').textContent = `รอมาแล้ว ${clock(Date.now() - job.started)}`;
  }
}

function etaText(job) {
  const s = job.samples;
  if (s.length < 2 || !job.total) return '';
  const first = s[0];
  const last = s[s.length - 1];
  if (last.step - first.step < 3) return '';
  const msPerStep = (last.t - first.t) / (last.step - first.step);
  const eta = (job.total - last.step) * msPerStep - (Date.now() - last.t);
  if (eta < 5000) return 'อีกไม่กี่วินาที';
  return `เหลืออีกประมาณ ${Math.ceil(eta / 5000) * 5} วินาที`;
}

function setStage(job, text) {
  if (job.stageText === text) return; // the live region speaks only when the message changes
  job.stageText = text;
  $('fittingStage').textContent = text;
}

function setBar(job, value) { // value: 0..1, or null = indeterminate
  const box = $('fittingProgress');
  if (value == null) {
    if (job.bar) return; // was determinate: keep the last real value instead of jumping
    box.classList.add('is-indeterminate');
    $('fittingBar').style.transform = ''; // let the indeterminate CSS animation run
    box.removeAttribute('aria-valuenow');
    box.removeAttribute('aria-valuetext');
    return;
  }
  box.classList.remove('is-indeterminate');
  job.bar = Math.max(job.bar || 0, Math.min(value, 0.97)); // never back, never full before "done"
  $('fittingBar').style.transform = `scaleX(${job.bar})`;
  box.setAttribute('aria-valuenow', String(Math.round(job.bar * 100)));
  box.setAttribute('aria-valuetext', $('fittingStep').textContent || $('fittingStage').textContent);
}

function renderFitting(job, data) {
  job.status = data.status;
  job.lastData = data;
  let stepText = '';
  if (data.status === 'pending') {
    const n = data.queuePosition;
    if (typeof n !== 'number') setStage(job, 'กำลังรอคิว');
    else if (n > 0) setStage(job, `รอคิวอยู่ มีอีก ${n} งานก่อนหน้า`);
    else setStage(job, 'ถึงคิวคุณแล้ว กำลังเริ่ม');
    job.zeroSince = n === 0 ? job.zeroSince || Date.now() : null;
    $('fittingStep').textContent = '';
    setBar(job, null);
  } else if (data.status === 'processing') {
    job.zeroSince = null;
    const p = data.progress;
    if (p && STAGE_RANGE[p.stage]) {
      setStage(job, STAGE_TEXT[p.stage]);
      const [start, end] = STAGE_RANGE[p.stage];
      let value = start;
      if (p.stage === 'generating' && p.total > 0 && typeof p.step === 'number') {
        stepText = `ขั้นที่ ${p.step} จาก ${p.total}`;
        value = start + (end - start) * (p.step / p.total);
        job.total = p.total;
        const last = job.samples[job.samples.length - 1];
        if (!last || last.step !== p.step) job.samples.push({ t: Date.now() - (p.ageMs || 0), step: p.step });
      } else if (p.stage === 'uploading') {
        value = end;
      }
      $('fittingStep').textContent = stepText;
      setBar(job, value);
    } else {
      setStage(job, 'กำลังลองชุดให้'); // older worker: no progress field
      $('fittingStep').textContent = '';
      setBar(job, null);
    }
  }
  renderNote(job, data);
  tick();
}

// one warning at a time, most important first; each clears itself when its condition ends
function renderNote(job, data) {
  let msg = '';
  if (job.fails >= NET_FAILS_NOTE) {
    msg = 'การเชื่อมต่อสะดุด กำลังลองใหม่';
  } else if (data && data.status === 'pending' && data.workerOnline === false) {
    msg = 'ตอนนี้ระบบลองชุดยังไม่พร้อม งานของคุณยังอยู่ในคิว รอต่อได้ หรือกดยกเลิก';
  } else if (data && data.status === 'pending' && data.workerOnline === true && data.queuePosition === 0
    && job.zeroSince && Date.now() - job.zeroSince > NOT_PICKED_MS) {
    msg = 'ระบบกำลังเริ่มงานช้ากว่าปกติ รออีกสักครู่';
  } else if (data && data.status === 'processing' && data.progress && data.progress.ageMs > STALL_MS) {
    msg = 'ใช้เวลานานกว่าปกติ ระบบยังทำงานอยู่ รออีกสักครู่';
  }
  const note = $('fittingNote');
  if (note.textContent !== msg) note.textContent = msg;
  note.hidden = !msg;
}

function stopJob() {
  const job = state.job;
  if (!job) return;
  job.cancelled = true;
  clearInterval(job.ticker);
  clearTimeout(job.timer);
}

function cancelOnServer(id) { // best effort: the page never waits for it or shows its errors
  fetch('/api/tryon/' + encodeURIComponent(id) + '/cancel', { method: 'POST', keepalive: true }).catch(() => {});
}

function timeoutMessage(job) {
  if (job.workerOnline === false) return 'ตอนนี้ระบบลองชุดยังไม่เปิด ลองใหม่อีกครั้งภายหลัง';
  if (!job.processingAt) return 'รอคิวนานเกิน 10 นาที ตอนนี้มีคนใช้งานเยอะ ลองอีกครั้งในอีกสักครู่';
  return 'สร้างภาพนานเกิน 4 นาที ระบบอาจมีปัญหา ลองอีกครั้ง';
}

async function poll(job) {
  if (job.cancelled) return;
  const waitingForAdvice = !!job.resultUrl;
  const limit = waitingForAdvice ? job.resultAt + ADVICE_TIMEOUT_MS
    : job.processingAt ? job.processingAt + TIMEOUT_MS
    : job.started + QUEUE_TIMEOUT_MS;
  if (Date.now() > limit) {
    if (waitingForAdvice) return renderAdvice('failed');
    stopJob();
    if (!job.processingAt) cancelOnServer(job.id); // give the queue slot back: nobody is waiting any more
    showView('form');
    return showPageError(timeoutMessage(job), { action: 'retry' });
  }
  try {
    const res = await fetch('/api/tryon/' + encodeURIComponent(job.id));
    if (job.cancelled) return;
    if (res.status === 404) {
      stopJob();
      showView('form');
      return showPageError('ไม่พบงานนี้แล้ว ลองอีกครั้ง', { action: 'retry' });
    }
    if (!res.ok) throw new Error('poll ' + res.status);
    const data = await res.json();
    if (job.cancelled) return;
    job.fails = 0;
    if ('workerOnline' in data) job.workerOnline = data.workerOnline;
    if (data.status === 'pending') {
      renderFitting(job, data);
    } else if (data.status === 'processing') {
      if (!job.processingAt) job.processingAt = Date.now();
      renderFitting(job, data);
    } else if (data.status === 'failed') {
      stopJob();
      showView('form');
      return showPageError(data.error || 'ลองชุดไม่สำเร็จ ลองใหม่อีกครั้ง', { code: data.errorCode, failed: true });
    } else if (data.status === 'cancelled') {
      stopJob(); // cancelled elsewhere (another tab)
      return backToForm();
    } else if (data.status === 'done') {
      if (!waitingForAdvice) {
        clearInterval(job.ticker);
        if (data.category) job.garment.category = data.category; // "auto" -> what the AI saw
        job.resultUrl = data.resultUrl;
        job.resultAt = Date.now();
        $('fittingBar').style.transform = 'scaleX(1)';
        $('fittingProgress').setAttribute('aria-valuenow', '100');
        showResult(job);
      }
      if (data.adviceStatus === 'done' && data.advice) return renderAdvice('done', data.advice);
      if (data.adviceStatus === 'failed') return renderAdvice('failed');
    }
  } catch {
    // network blip or 5xx: keep waiting until the timeout
    job.fails++;
    if (!job.resultUrl) renderNote(job, job.lastData);
  }
  job.timer = setTimeout(() => poll(job), POLL_MS);
}

$('cancelBtn').addEventListener('click', () => {
  const job = state.job;
  stopJob();
  if (job && !job.resultUrl) cancelOnServer(job.id);
  backToForm();
});

// ── result ─────────────────────────────────────────────────
function showResult(job) {
  const after = $('afterImage');
  const compare = $('resultCompare');
  // the result has the same proportions as the person photo: reserve the space before it loads
  const person = $('fittingPerson');
  if (person.naturalWidth) compare.style.aspectRatio = `${person.naturalWidth} / ${person.naturalHeight}`;
  compare.classList.add('is-loading');
  const oldError = compare.querySelector('.compare-error');
  if (oldError) oldError.remove();
  after.onload = () => {
    compare.classList.remove('is-loading');
    compare.style.aspectRatio = `${after.naturalWidth} / ${after.naturalHeight}`;
  };
  after.onerror = () => showImageError(job);
  $('beforeImage').src = job.input.url;
  after.src = job.resultUrl;
  const range = compare.querySelector('input');
  range.value = 50;
  range.dispatchEvent(new Event('input')); // keeps --pos and aria-valuetext in step
  const g = job.garment;
  $('resultGarmentImg').src = g.thumb;
  $('resultGarmentImg').setAttribute('alt', `รูปชุด ${g.name}`);
  $('resultGarmentName').textContent = g.name;
  $('resultGarmentMeta').textContent = [CATEGORY_LABEL[g.category], g.price != null ? formatPrice(g.price) : ''].filter(Boolean).join(' · ');
  $('saveStatus').textContent = '';
  renderAdvice('pending');
  showView('result');
  $('result-title').focus({ preventScroll: true });
}

// the presigned URL may have expired: ask the API for a fresh one
function showImageError(job) {
  const compare = $('resultCompare');
  compare.classList.remove('is-loading');
  if (compare.querySelector('.compare-error')) return;
  const box = document.createElement('div');
  box.className = 'compare-error';
  box.setAttribute('role', 'alert');
  box.innerHTML = '<p>โหลดรูปไม่สำเร็จ</p><button type="button" class="btn btn-ghost">โหลดใหม่</button>';
  box.querySelector('button').addEventListener('click', async () => {
    try {
      const data = await (await fetch('/api/tryon/' + encodeURIComponent(job.id))).json();
      if (!data.resultUrl) return;
      job.resultUrl = data.resultUrl;
      box.remove();
      compare.classList.add('is-loading');
      $('afterImage').src = data.resultUrl;
    } catch { /* keep the message: the user can try again */ }
  });
  compare.appendChild(box);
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
  return { kind: 'base', jobId: job.id, url: job.resultUrl, category: job.garment.category };
}

function trySuggestion(item) {
  if (state.submitting) return;
  const job = state.job;
  const input = layersOn(job.garment.category, item.category) ? latestLook(job) : job.input;
  setInput(input);
  selectItem(item.id);
  setMode('catalog');
  submit(input, itemGarment(item));
}

$('saveBtn').addEventListener('click', async () => {
  const url = state.job.resultUrl;
  const btn = $('saveBtn');
  const status = $('saveStatus');
  btn.disabled = true;
  btn.textContent = 'กำลังบันทึก...';
  try {
    const blob = await (await fetch(url)).blob();
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'tryon-result.jpg';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    status.textContent = 'บันทึกแล้ว (tryon-result.jpg)';
  } catch {
    // cross-origin without CORS: open it, long-press to save
    status.textContent = 'กดค้างที่รูปแล้วเลือกบันทึกรูป';
    const win = window.open(url, '_blank', 'noopener');
    if (!win) {
      const link = document.createElement('a');
      link.href = url;
      link.target = '_blank';
      link.rel = 'noopener';
      link.textContent = 'เปิดรูปในแท็บใหม่';
      status.append(' ', link);
    }
  } finally {
    btn.disabled = false;
    btn.textContent = 'บันทึกรูป';
  }
});

$('layerBtn').addEventListener('click', () => {
  setInput(latestLook(state.job));
  clearGarment();
  showView('form');
  focusHeading('step2-title');
});

$('againBtn').addEventListener('click', () => {
  setInput(state.job.input); // same person / look as this try, another piece
  clearGarment();
  showView('form');
  focusHeading('step2-title');
});

$('newPersonBtn').addEventListener('click', () => {
  setInput(null);
  state.lastScore = null;
  showView('form');
  focusHeading('step1-title');
});

loadItems();
renderPicks();
