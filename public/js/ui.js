// Shared UI helpers for every page (loaded after config.js).

// Text from the API (product names come from shops) must never be parsed as HTML.
function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[c]);
}

const CATEGORY_LABEL = { top: 'เสื้อ', bottom: 'กางเกง/กระโปรง', 'one-piece': 'ชุดเดรส', auto: 'ให้ AI ดูให้' };

function formatPrice(price) {
  return '฿' + Number(price || 0).toLocaleString('th-TH');
}

// Before/after comparison: a range input drives --pos (0-100) on the container.
// Keyboard and screen readers get the native slider for free.
function initCompare(root) {
  const range = root.querySelector('input[type="range"]');
  const set = () => {
    root.style.setProperty('--pos', range.value + '%');
    // .compare-after is clipped from the left by --pos: the "after" photo shows (100 - value) %
    range.setAttribute('aria-valuetext', `เห็นรูปหลังลองชุด ${100 - Number(range.value)} เปอร์เซ็นต์`);
  };
  range.addEventListener('input', set);
  set();
}

// Catalog for every page: throws when the API answers with an error, so pages never mistake it for "no items".
async function fetchItems() {
  const res = await fetch('/api/items');
  const body = await res.json().catch(() => null);
  if (!res.ok || !Array.isArray(body)) throw new Error('items');
  return body;
}

// Placeholder cards while the catalog loads (shimmer stops under prefers-reduced-motion).
function skeletonCards(n = 4) {
  return Array.from({ length: n }, () => `
    <div class="item-card is-skeleton" aria-hidden="true">
      <span class="sk-img"></span>
      <span class="item-info"><span class="sk-line"></span><span class="sk-line short"></span></span>
    </div>`).join('');
}

// Error state with a retry button; message is fixed Thai text (no API text inside).
function renderLoadError(grid, onRetry, message = 'โหลดรายการชุดไม่สำเร็จ') {
  grid.innerHTML = `<div class="load-error"><p class="empty">${esc(message)}</p>
    <button type="button" class="btn btn-ghost">ลองอีกครั้ง</button></div>`;
  grid.querySelector('.load-error button').addEventListener('click', async () => {
    await onRetry();
    if (!grid.hasAttribute('tabindex')) grid.setAttribute('tabindex', '-1');
    grid.focus({ preventScroll: true });
  });
}

// The app name lives in config.js only: fill it into the logo and the tab title.
document.addEventListener('DOMContentLoaded', () => {
  document.querySelectorAll('[data-app-name]').forEach((el) => { el.textContent = APP_NAME; });
  document.title = document.title.replace('{app}', APP_NAME);
  document.querySelectorAll('.compare').forEach(initCompare);
});
