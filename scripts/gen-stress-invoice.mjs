#!/usr/bin/env node
// Generates the 16-line rotated/noisy Heartland Broadline "#10" invoice JPEG used in the
// Batch-10 live stress test (docs/article-draft.md → "Live stress test on a
// 16-line scanned invoice"). Committed so the artifact is reproducible.
//
//   node scripts/gen-stress-invoice.mjs
//
// Output: docs/stress-invoice-src.jpg
//
// Determinism: the layout is a fixed SVG, the rotation is a fixed angle, and the
// sensor-noise pass uses a seeded mulberry32 PRNG — no Math.random — so repeated
// runs on the same sharp/librsvg build are byte-for-byte identical.
//
// The invoice is deliberately consistent: the printed subtotal ($647.55) is the
// exact sum of the 16 printed extensions, tax is 8.75% of it ($56.66), the total
// is $704.21. Exactly one line carries a planted math error — PLASTIC CUTLERY
// KIT 24CT is 24 × $1.10 = $26.40 but printed as $29.40 — so the reconciler's
// recomputed subtotal is $644.55, $3.00 below the printed $647.55.

import sharp from 'sharp';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const OUT = join(__dirname, '..', 'docs', 'stress-invoice-src.jpg');

const TAX_RATE = 0.0875;

// description, qty, unit, unit price, PRINTED extended
const LINES = [
  ['CHICKEN BRST BNLS SKLS 10#', 20, 'LB', 3.20, 64.00],
  ['CHICKEN BRST BNLS 10# CHILLED', 10, 'LB', 3.20, 32.00],
  ['ROMAINE HEARTS 24CT', 30, 'EA', 1.10, 33.00],
  ['PAPER TOWEL ROLL 30CT', 24, 'RL', 0.95, 22.80],
  ['ICEBERG LETTUCE HEAD', 4, 'EA', 9.75, 39.00],
  ['TOMATOES SLICER 25#', 2, 'CS', 18.90, 37.80],
  ['ONION YELLOW 50#', 2, 'CS', 21.50, 43.00],
  ['MAYONNAISE GAL', 3, 'EA', 12.60, 37.80],
  ['FRYER OIL 35#', 3, 'EA', 24.50, 73.50],
  ['FRENCH FRIES 6/5#', 4, 'CS', 17.25, 69.00],
  ['ICE CREAM VAN 3GAL', 1, 'EA', 28.90, 28.90],
  ['KETCHUP #10 CAN', 6, 'EA', 8.40, 50.40],
  ['MUSTARD #10 CAN', 4, 'EA', 7.15, 28.60],
  ['PICKLE CHIPS GAL', 5, 'EA', 6.55, 32.75],
  ['ORANGE JUICE GAL', 4, 'EA', 6.40, 25.60],
  ['PLASTIC CUTLERY KIT 24CT', 24, 'EA', 1.10, 29.40], // planted: 24x1.10 = 26.40
];

const r2 = (n) => Math.round(n * 100) / 100;
const money = (n) => n.toFixed(2);

// ---- arithmetic self-check before we render anything -----------------------
const printedSubtotal = r2(LINES.reduce((a, [, , , , ext]) => a + ext, 0));
const correctSubtotal = r2(LINES.reduce((a, [, q, , p]) => a + r2(q * p), 0));
const tax = r2(printedSubtotal * TAX_RATE);
const total = r2(printedSubtotal + tax);
if (printedSubtotal !== 647.55 || tax !== 56.66 || total !== 704.21) {
  throw new Error(`arithmetic drift: subtotal ${printedSubtotal} tax ${tax} total ${total}`);
}
if (r2(printedSubtotal - correctSubtotal) !== 3.0) {
  throw new Error(`planted math-error must be exactly 3.00, got ${r2(printedSubtotal - correctSubtotal)}`);
}

// ---- fixed SVG layout ------------------------------------------------------
const W = 1275, H = 1650, M = 64;
const X_DESC = M;
const X_QTY = 820, X_UNIT = 892, X_PRICE = 1012, X_EXT = 1212;
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const t = (x, y, s, o = {}) =>
  `<text x="${x}" y="${y}" font-size="${o.size ?? 22}" font-weight="${o.bold ? 700 : 400}" ` +
  `fill="${o.fill ?? '#1c1814'}"${o.end ? ' text-anchor="end"' : ''}>${esc(String(s))}</text>`;

const parts = [];
parts.push(`<rect width="${W}" height="${H}" fill="#fcfaf4"/>`);
parts.push(t(M, 92, 'HEARTLAND BROADLINE', { size: 32, bold: true }));
parts.push(t(M, 126, '4400 Distribution Way, Kansas City, KS 66106', { size: 18, fill: '#3c3832' }));
parts.push(t(M, 152, 'REMIT TO: same as above    TERMS: NET 30', { size: 18, fill: '#3c3832' }));
parts.push(`<line x1="${M}" y1="176" x2="${W - M}" y2="176" stroke="#141210" stroke-width="3"/>`);
parts.push(t(M, 210, 'INVOICE  SY-12166', { size: 24, bold: true }));
parts.push(t(W - M, 213, 'DATE: 12/11/2026', { size: 20, end: true, fill: '#1e1c18' }));
parts.push(t(M, 242, 'BILL TO: Hazelwood Kitchen Bar, 812 Hazelwood Ave', { size: 18, fill: '#3c3832' }));

// header row
let y = 292;
parts.push(t(X_DESC, y, 'DESCRIPTION', { size: 18, bold: true }));
parts.push(t(X_QTY, y, 'QTY', { size: 18, bold: true, end: true }));
parts.push(t(X_UNIT, y, 'UNIT', { size: 18, bold: true, end: true }));
parts.push(t(X_PRICE, y, 'PRICE', { size: 18, bold: true, end: true }));
parts.push(t(X_EXT, y, 'EXTENDED', { size: 18, bold: true, end: true }));
y += 16;
parts.push(`<line x1="${M}" y1="${y}" x2="${W - M}" y2="${y}" stroke="#141210" stroke-width="2"/>`);
y += 28;

for (const [desc, qty, unit, price, ext] of LINES) {
  parts.push(t(X_DESC, y, desc, { size: 22 }));
  parts.push(t(X_QTY, y, qty, { size: 22, end: true }));
  parts.push(t(X_UNIT, y, unit, { size: 22, end: true }));
  parts.push(t(X_PRICE, y, money(price), { size: 22, end: true }));
  parts.push(t(X_EXT, y, money(ext), { size: 22, end: true }));
  y += 34;
}
y += 4;
parts.push(`<line x1="${M}" y1="${y}" x2="${W - M}" y2="${y}" stroke="#141210" stroke-width="2"/>`);
y += 34;
parts.push(t(X_PRICE, y, 'SUBTOTAL', { size: 22, end: true }));
parts.push(t(X_EXT, y, money(printedSubtotal), { size: 22, end: true }));
y += 32;
parts.push(t(X_PRICE, y, 'TAX  8.75%', { size: 22, end: true }));
parts.push(t(X_EXT, y, money(tax), { size: 22, end: true }));
y += 40;
parts.push(t(X_PRICE, y, 'TOTAL DUE', { size: 24, bold: true, end: true }));
parts.push(t(X_EXT, y, `$${money(total)}`, { size: 24, bold: true, end: true }));
y += 64;
parts.push(t(M, y, 'Thank you for your business. Questions to accounts@heartland-broadline.example.com', { size: 16, fill: '#46423c' }));

const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">` +
  `<g font-family="Liberation Mono, DejaVu Sans Mono, monospace">${parts.join('')}</g></svg>`;

// ---- deterministic noise (mulberry32) --------------------------------------
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// rasterise the SVG, rotate slightly, then sprinkle deterministic sensor noise
const rotated = await sharp(Buffer.from(svg))
  .flatten({ background: '#fcfaf4' })
  .rotate(0.9, { background: { r: 252, g: 250, b: 244 } })
  .png()
  .toBuffer();

const { data, info } = await sharp(rotated).raw().toBuffer({ resolveWithObject: true });
const ch = info.channels;
const rnd = mulberry32(12166);
const pixels = info.width * info.height;
for (let i = 0; i < pixels; i++) {
  if (rnd() < 0.045) {
    const base = i * ch;
    const n = Math.round(rnd() * 48 - 26); // -26..+22
    for (let c = 0; c < 3 && c < ch; c++) {
      const v = data[base + c] + n;
      data[base + c] = v < 0 ? 0 : v > 255 ? 255 : v;
    }
  }
}

await sharp(data, { raw: { width: info.width, height: info.height, channels: ch } })
  .blur(0.4)
  .jpeg({ quality: 78, optimize: true })
  .toFile(OUT);

console.log(`wrote ${OUT}`);
console.log(`printed subtotal $${money(printedSubtotal)} · tax $${money(tax)} · total $${money(total)}`);
console.log(`correct subtotal $${money(correctSubtotal)} (planted math error $${money(r2(printedSubtotal - correctSubtotal))})`);