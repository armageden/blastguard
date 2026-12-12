// Canonical demo dataset for Hazelwood Kitchen & Bar.
// Single source of truth: the seed migration generator, the sample-invoice
// generator, and the eval harness all read this file. Every extended/subtotal/
// tax/total is recomputed and asserted by scripts/gen-demo-seed.mjs — nothing
// here is trusted by hand.

export const DEMO_RESTAURANT_ID = '00000000-b1a5-4647-9a11-de1000000001';
export const DEMO_RESTAURANT_NAME = 'Hazelwood Kitchen & Bar';
export const TAX_RATE = 0.0875;

export const suppliers = [
  { key: 'heartland', name: 'Heartland Broadline', prefix: 'SY' },
  { key: 'meadowline', name: 'Meadowline Produce', prefix: 'GF' },
  { key: 'harborline', name: 'Harborline Seafoods', prefix: 'PS' },
  { key: 'belmonte', name: 'Belmonte Imports', prefix: 'IT' },
];

// Agreed (contract) prices. catalog_prices rows are seeded ONLY from this
// list with source 'contract' — never from observed invoice prices.
export const catalog = [
  { key: 'chicken', supplier: 'heartland', sku: 'CHIX-BR-10', name: 'Chicken Breast Boneless Skinless', agreed: 3.2, unit: 'lb', packSize: 10, packUnit: 'lb' },
  { key: 'romaine', supplier: 'meadowline', sku: 'ROME-HRT-24', name: 'Romaine Hearts 24ct', agreed: 1.1, unit: 'ea', packSize: 24, packUnit: 'ct' },
  { key: 'salmon', supplier: 'harborline', sku: 'SALM-ATL-F', name: 'Atlantic Salmon Fillet', agreed: 8.9, unit: 'lb', packSize: null, packUnit: null },
  { key: 'oil', supplier: 'belmonte', sku: 'OO-EVOO-3L', name: 'Extra Virgin Olive Oil 3L', agreed: 11.2, unit: 'L', packSize: 3, packUnit: 'L' },
  { key: 'flour', supplier: 'belmonte', sku: 'FLOUR-AP-50', name: 'All-Purpose Flour 50lb', agreed: 0.42, unit: 'lb', packSize: 50, packUnit: 'lb' },
  { key: 'tomato', supplier: 'belmonte', sku: 'TOM-SM-6', name: 'San Marzano Tomatoes 102oz', agreed: 2.85, unit: 'can', packSize: 6, packUnit: 'can' },
  { key: 'ptow', supplier: 'heartland', sku: 'PTOW-RL-30', name: 'Paper Towel Rolls 30ct', agreed: 0.95, unit: 'roll', packSize: 30, packUnit: 'ct' },
];

// line: [catalogKey|null, printedDescription, qty, unit, printedUnitPrice, printedExtended|null]
// printedExtended null means "correctly computed" — a non-null value is what the
// paper invoice PRINTED (used to plant exact math errors).
export const invoices = [
  {
    key: 'sy10412', supplier: 'heartland', number: 'SY-10412', date: '2026-06-15',
    lines: [
      ['chicken', 'CHICKEN BRST BNLS SKLS 10#', 20, 'lb', 3.2, null],
      ['ptow', 'PAPER TOWEL ROLL 30CT', 30, 'roll', 0.95, null],
    ],
  },
  {
    key: 'sy10698', supplier: 'heartland', number: 'SY-10698', date: '2026-07-06',
    lines: [
      ['chicken', 'CHICKEN BRST BNLS SKLS 10#', 22, 'lb', 3.2, null],
    ],
  },
  {
    key: 'gf2210', supplier: 'meadowline', number: 'GF-2210', date: '2026-07-13',
    untaxed: true,
    lines: [
      ['romaine', 'ROMAINE HEARTS 24CT', 40, 'ea', 1.29, null],
    ],
  },
  {
    key: 'sy10820', supplier: 'heartland', number: 'SY-10820', date: '2026-07-27',
    lines: [
      ['chicken', 'CHICKEN BRST BNLS SKLS 10#', 20, 'lb', 3.38, null],
    ],
  },
  {
    key: 'sy11045', supplier: 'heartland', number: 'SY-11045', date: '2026-08-17',
    lines: [
      ['chicken', 'CHICKEN BRST BNLS SKLS 10#', 25, 'lb', 3.45, null],
    ],
  },
  {
    key: 'ps3101', supplier: 'harborline', number: 'PS-3101', date: '2026-08-24',
    lines: [
      ['salmon', 'ATLANTIC SALMON FILLET FRESH', 12, 'lb', 8.9, null],
      [null, 'HALIBUT FILLET WILD PACIFIC', 6, 'lb', 12.5, null],
    ],
  },
  {
    key: 'sy11230', supplier: 'heartland', number: 'SY-11230', date: '2026-09-07',
    lines: [
      ['chicken', 'CHICKEN BRST BNLS SKLS 10#', 30, 'lb', 4.78, null],
    ],
  },
  {
    key: 'sy11402', supplier: 'heartland', number: 'SY-11402', date: '2026-09-28',
    lines: [
      ['chicken', 'CHICKEN BRST BNLS SKLS 10#', 30, 'lb', 4.78, null],
      ['ptow', 'PAPER TOWEL ROLL 30CT', 30, 'roll', 0.95, 34.9],
    ],
  },
  {
    key: 'sy11550', supplier: 'heartland', number: 'SY-11550', date: '2026-10-12',
    lines: [
      ['chicken', 'CHICKEN BRST BNLS SKLS 10#', 10, 'lb', 4.78, null],
      ['ptow', 'PAPER TOWEL ROLL 30CT', 30, 'roll', 0.95, null],
    ],
  },
  {
    key: 'sy11551', supplier: 'heartland', number: 'SY-11550', date: '2026-10-19',
    duplicateOf: 'sy11550',
    lines: [
      ['chicken', 'CHICKEN BRST BNLS SKLS 10#', 10, 'lb', 4.78, null],
      ['ptow', 'PAPER TOWEL ROLL 30CT', 30, 'roll', 0.95, null],
    ],
  },
  {
    key: 'sy11890', supplier: 'heartland', number: 'SY-11890', date: '2026-11-16',
    lines: [
      // Shrinkflation: same case price, but the case quietly shrank 10lb -> 8lb.
      // unit is 'case' here; packSize on the line records what the case NOW contains.
      ['chicken', 'CHICKEN BRST BNLS SKLS CASE', 3, 'case', 47.8, null, { packSize: 8, packUnit: 'lb' }],
    ],
  },
  {
    key: 'it5520', supplier: 'belmonte', number: 'IT-5520', date: '2026-11-23',
    lines: [
      ['oil', 'OLIVE OIL EXTRA VIRGIN 3L', 6, 'L', 13.56, null],
      ['tomato', 'SAN MARZANO TOMATOES 102OZ', 12, 'can', 2.85, null],
      ['flour', 'FLOUR ALL PURPOSE 50#', 50, 'lb', 0.44, null],
    ],
  },
];

// Expected flags, asserted by the eval harness. Amounts are recomputed by the
// generator — these are the rules the reconciliation engine must reproduce.
export const expectations = {
  gf2210: [{ type: 'price_vs_catalog', line: 0, amount: 7.6 }],
  sy10820: [{ type: 'price_vs_catalog', line: 0, amount: 3.6 }],
  sy11045: [{ type: 'price_vs_catalog', line: 0, amount: 6.25 }],
  ps3101: [],
  sy11230: [{ type: 'price_vs_catalog', line: 0, amount: 47.4 }],
  sy11402: [
    { type: 'price_vs_catalog', line: 0, amount: 47.4 },
    { type: 'math_error', line: 1, amount: 6.4 },
  ],
  sy11550: [{ type: 'price_vs_catalog', line: 0, amount: 15.8 }],
  sy11551: [{ type: 'duplicate_invoice', line: null, amount: null }],
  sy11890: [{ type: 'shrinkflation', line: 0, amount: 28.68 }],
  it5520: [
    { type: 'price_vs_catalog', line: 0, amount: 14.16 },
    { type: 'price_vs_catalog', line: 2, amount: 1.0 },
  ],
};
