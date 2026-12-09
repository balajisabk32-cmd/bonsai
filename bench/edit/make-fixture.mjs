// Builds the edit-benchmark fixture into a fresh directory: node bench/edit/make-fixture.mjs <dir>
// A small shop app with three planted bugs, noisy failing tests, a big module and a noisy log,
// so the squeezer, read guard, search guard and write guard all have something to do.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';

const dir = process.argv[2];
if (!dir) { console.error('usage: make-fixture.mjs <dir>'); process.exit(2); }
const put = (p, s) => { mkdirSync(dirname(join(dir, p)), { recursive: true }); writeFileSync(join(dir, p), s); };

put('package.json', JSON.stringify({ name: 'shop', type: 'module', scripts: { test: 'node --test test/' } }, null, 2) + '\n');

// Bug 1: a percent coupon is subtracted as an amount.
put('src/cart.js', `export function calcTotal(items, coupon) {
  let total = 0;
  for (const it of items) total += it.price * it.qty;
  if (coupon?.type === 'percent') total = total - coupon.value;
  if (coupon?.type === 'amount') total = Math.max(0, total - coupon.value);
  return Math.round(total * 100) / 100;
}
`);
put('src/invoice.js', `import { calcTotal } from './cart.js';
export const invoiceLine = (order) => \`\${order.id}: \${calcTotal(order.items, order.coupon).toFixed(2)}\`;
`);
put('src/report.js', `import { calcTotal } from './cart.js';
export const revenue = (orders) => orders.reduce((a, o) => a + calcTotal(o.items, o.coupon), 0);
`);

// Bug 2: quoted fields with commas are split.
put('src/csv.js', `export function parseCsv(text) {
  return text.trim().split('\\n').map((line) => line.split(','));
}
`);

// Bug 3 (only visible in the log): restock accepts a negative quantity. Buried in a big module.
const fns = [];
for (let i = 0; i < 60; i++) fns.push(`export function sku${i}(stock) {\n  const s = stock['SKU-${i}'] ?? 0;\n  return s > 0 ? 'in stock' : 'sold out';\n}\n`);
fns.splice(37, 0, `export function restock(stock, sku, qty) {
  if (typeof qty !== 'number') throw new TypeError('qty must be a number');
  stock[sku] = (stock[sku] ?? 0) + qty;
  return stock[sku];
}
`);
put('src/inventory.js', fns.join('\n'));

const tests = [];
for (let i = 0; i < 25; i++) tests.push(`test('sku${i} reports stock', () => { assert.equal(inv.sku${i}({ 'SKU-${i}': 1 }), 'in stock'); });`);
put('test/inventory.test.js', `import { test } from 'node:test';\nimport assert from 'node:assert/strict';\nimport * as inv from '../src/inventory.js';\n${tests.join('\n')}\n`);
put('test/cart.test.js', `import { test } from 'node:test';
import assert from 'node:assert/strict';
import { calcTotal } from '../src/cart.js';
test('no coupon', () => assert.equal(calcTotal([{ price: 10, qty: 2 }]), 20));
test('percent coupon', () => assert.equal(calcTotal([{ price: 40, qty: 1 }], { type: 'percent', value: 25 }), 30)); // buggy code gives 15
test('amount coupon', () => assert.equal(calcTotal([{ price: 5, qty: 1 }], { type: 'amount', value: 10 }), 0));
`);
put('test/csv.test.js', `import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseCsv } from '../src/csv.js';
test('plain', () => assert.deepEqual(parseCsv('a,b\\n1,2'), [['a', 'b'], ['1', '2']]));
test('quoted comma', () => assert.deepEqual(parseCsv('name,city\\n"Doe, Jane",Pune'), [['name', 'city'], ['Doe, Jane', 'Pune']]));
`);

const log = [];
for (let i = 0; i < 1500; i++) log.push(`2026-11-27T10:${String(Math.floor(i / 60) % 60).padStart(2, '0')}:${String(i % 60).padStart(2, '0')}Z INFO GET /api/sku/${i % 60} 200 ${3 + (i % 9)}ms`);
log.splice(1100, 0,
  '2026-11-27T10:18:20Z ERROR POST /api/restock 500 stock went negative: SKU-7 = -12 after restock(qty=-15)',
  '    at restock (src/inventory.js)', '    at handler (src/api/restock.js:14:9)');
put('logs/app.log', log.join('\n') + '\n');
