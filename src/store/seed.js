// Shared sample catalog used by both the local and aws stores.
// Photos in seed-images/ are AI-generated (Gemini via Antigravity) for the demo: model wearing the garment,
// full body, plain background, which is what the try-on model ("model" photo type) expects.

const fs = require('node:fs');
const path = require('node:path');

const SAMPLE_ITEMS = [
  { name: 'เดรสลายดอกไม้', category: 'one-piece', price: 990, file: 'dress-floral.jpg' },
  { name: 'เสื้อเชิ้ตลินินสีขาว', category: 'top', price: 590, file: 'top-white-shirt.jpg' },
  { name: 'กางเกงยีนส์ขากว้าง', category: 'bottom', price: 890, file: 'bottom-wide-jeans.jpg' },
  { name: 'เสื้อโปโลสีกรม', category: 'top', price: 490, file: 'top-polo-navy.jpg' },
  { name: 'แจ็กเก็ตยีนส์', category: 'top', price: 1290, file: 'top-denim-jacket.jpg' },
  { name: 'กระโปรงพลีทสีเขียวเสจ', category: 'bottom', price: 690, file: 'bottom-pleated-skirt.jpg' },
  { name: 'เสื้อยืดลายทาง', category: 'top', price: 390, file: 'top-stripe-tee.jpg' },
  { name: 'เดรสซาตินสีดำ', category: 'one-piece', price: 1490, file: 'dress-black-slip.jpg' },
];

function sampleImage(item) {
  return fs.readFileSync(path.join(__dirname, 'seed-images', item.file));
}

module.exports = { SAMPLE_ITEMS, sampleImage };
