// Generates the sample invoice PDFs in public/sample-invoices/.
// These are the files judges download and re-upload for the live audit —
// they are NEW invoices (December), not copies of the seeded history, so the
// live pipeline detects fresh creep against the seeded contract + history.
// Run: node scripts/gen-sample-invoices.mjs

import { writeFileSync, mkdirSync } from 'node:fs';
import PDFDocument from 'pdfkit';

const samples = [
  {
    key: 'sy12100',
    supplier: 'Heartland Broadline',
    address: '4400 Distribution Way, Kansas City, KS 66106',
    billTo: 'Hazelwood Kitchen & Bar, 812 Hazelwood Ave',
    number: 'SY-12100',
    date: '12/08/2026',
    lines: [
      { desc: 'CHICKEN BRST BNLS SKLS 10#', qty: 25, unit: 'LB', price: 4.92 },
      { desc: 'PAPER TOWEL ROLL 30CT', qty: 30, unit: 'ROLL', price: 0.95 },
    ],
    taxRate: 0.0875,
  },
  {
    key: 'gf2401',
    supplier: 'Meadowline Produce',
    address: '88 Growers Row, Salinas, CA 93901',
    billTo: 'Hazelwood Kitchen & Bar, 812 Hazelwood Ave',
    number: 'GF-2401',
    date: '12/09/2026',
    lines: [
      { desc: 'ROMAINE HEARTS 24CT', qty: 40, unit: 'EA', price: 1.34 },
    ],
    taxRate: 0,
  },
];

const r2 = (n) => Math.round(n * 100) / 100;

mkdirSync(new URL('../public/sample-invoices/', import.meta.url), { recursive: true });

for (const s of samples) {
  const doc = new PDFDocument({ size: 'LETTER', margin: 56 });
  const chunks = [];
  doc.on('data', (c) => chunks.push(c));

  doc.font('Courier-Bold').fontSize(15).text(s.supplier.toUpperCase(), { align: 'center' });
  doc.font('Courier').fontSize(9).text(s.address, { align: 'center' });
  doc.moveDown(0.4);
  doc.fontSize(10).text('REMIT TO: same as above', { align: 'center' });
  doc.moveDown(1);
  doc.moveTo(56, doc.y).lineTo(556, doc.y).lineWidth(1.5).stroke();
  doc.moveDown(0.8);

  const y0 = doc.y;
  doc.font('Courier-Bold').fontSize(12).text(`INVOICE ${s.number}`, 56, y0);
  doc.font('Courier').fontSize(10).text(`DATE: ${s.date}`, 56, y0 + 18);
  doc.text(`BILL TO: ${s.billTo}`, 56, y0 + 32);
  doc.text('TERMS: NET 30', 400, y0 + 18);
  doc.moveDown(3);

  // header row
  const cols = { desc: 56, qty: 330, unit: 380, price: 430, ext: 496 };
  const yH = doc.y;
  doc.font('Courier-Bold').fontSize(9);
  doc.text('DESCRIPTION', cols.desc, yH);
  doc.text('QTY', cols.qty, yH, { width: 44, align: 'right' });
  doc.text('UNIT', cols.unit, yH);
  doc.text('PRICE', cols.price, yH, { width: 56, align: 'right' });
  doc.text('EXTENDED', cols.ext, yH, { width: 60, align: 'right' });
  doc.moveTo(56, yH + 14).lineTo(556, yH + 14).lineWidth(0.75).stroke();

  let y = yH + 24;
  let subtotal = 0;
  doc.font('Courier').fontSize(10);
  for (const l of s.lines) {
    const ext = r2(l.qty * l.price);
    subtotal = r2(subtotal + ext);
    doc.text(l.desc, cols.desc, y);
    doc.text(String(l.qty), cols.qty, y, { width: 44, align: 'right' });
    doc.text(l.unit, cols.unit, y);
    doc.text(l.price.toFixed(2), cols.price, y, { width: 56, align: 'right' });
    doc.text(ext.toFixed(2), cols.ext, y, { width: 60, align: 'right' });
    y += 20;
  }

  y += 12;
  doc.moveTo(56, y).lineTo(556, y).lineWidth(0.75).stroke();
  y += 12;
  const tax = r2(subtotal * s.taxRate);
  const total = r2(subtotal + tax);
  doc.font('Courier').fontSize(10);
  doc.text('SUBTOTAL', 380, y);
  doc.text(subtotal.toFixed(2), cols.ext, y, { width: 60, align: 'right' });
  y += 16;
  doc.text('TAX', 380, y);
  doc.text(tax.toFixed(2), cols.ext, y, { width: 60, align: 'right' });
  y += 16;
  doc.font('Courier-Bold').fontSize(11);
  doc.text('TOTAL DUE', 380, y);
  doc.text(`$${total.toFixed(2)}`, cols.ext - 10, y, { width: 70, align: 'right' });
  y += 28;
  doc.font('Courier').fontSize(8).text('Thank you for your business. Questions to accounts@' + s.supplier.split(' ')[0].toLowerCase() + '.example.com', 56, y, { align: 'center' });

  doc.end();
  await new Promise((res) => doc.on('end', res));
  const buf = Buffer.concat(chunks);
  writeFileSync(new URL(`../public/sample-invoices/${s.key}.pdf`, import.meta.url), buf);
  console.log(`wrote public/sample-invoices/${s.key}.pdf — invoice ${s.number} total $${total.toFixed(2)} (${buf.length} bytes)`);
}
