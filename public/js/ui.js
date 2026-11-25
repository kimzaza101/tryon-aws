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
  const set = () => root.style.setProperty('--pos', range.value + '%');
  range.addEventListener('input', set);
  set();
}

// The app name lives in config.js only: fill it into the logo and the tab title.
document.addEventListener('DOMContentLoaded', () => {
  document.querySelectorAll('[data-app-name]').forEach((el) => { el.textContent = APP_NAME; });
  document.title = document.title.replace('{app}', APP_NAME);
  document.querySelectorAll('.compare').forEach(initCompare);
});
