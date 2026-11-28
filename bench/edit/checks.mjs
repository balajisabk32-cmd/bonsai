// Hidden checks, run after the agent finishes: node bench/edit/checks.mjs <task> <dir>. Exit 0 = pass.
// The agent never sees these. fix also requires the whole visible suite; refactor and trace only their own part
// (the other planted bugs are still there in those runs).
import { execSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';

const [task, dir] = process.argv.slice(2);
const load = (f) => import(pathToFileURL(join(dir, f)).href);
const allSource = () => ['src', 'test'].flatMap((d) => readdirSync(join(dir, d)).map((f) => readFileSync(join(dir, d, f), 'utf8'))).join('\n');

try {
  if (task === 'fix') execSync('node --test test/', { cwd: dir, stdio: 'ignore' });
  if (task === 'fix') {
    const { calcTotal } = await load('src/cart.js');
    assert.equal(calcTotal([{ price: 19.99, qty: 3 }], { type: 'percent', value: 15 }), 50.97);
    assert.equal(calcTotal([{ price: 10, qty: 1 }], { type: 'percent', value: 100 }), 0);
    const { parseCsv } = await load('src/csv.js');
    assert.deepEqual(parseCsv('a,b\n"x, ""y""",2'), [['a', 'b'], ['x, "y"', '2']]); // escaped quotes
    assert.deepEqual(parseCsv('a,b\n1,'), [['a', 'b'], ['1', '']]);
  } else if (task === 'refactor') {
    assert.ok(!/\bcalcTotal\b/.test(allSource()), 'calcTotal still referenced');
    const { invoiceLine } = await load('src/invoice.js');
    const { revenue } = await load('src/report.js');
    assert.equal(invoiceLine({ id: 'A1', items: [{ price: 5, qty: 2 }] }), 'A1: 10.00');
    assert.equal(revenue([{ items: [{ price: 5, qty: 2 }] }, { items: [{ price: 1, qty: 1 }] }]), 11);
  } else if (task === 'trace') {
    const { restock } = await load('src/inventory.js');
    assert.throws(() => restock({ 'SKU-7': 3 }, 'SKU-7', -15));
    assert.equal(restock({ 'SKU-7': 3 }, 'SKU-7', 4), 7);
    execSync('node --test test/inventory.test.js', { cwd: dir, stdio: 'ignore' });
  } else throw new Error(`unknown task ${task}`);
  console.log('PASS'); process.exit(0);
} catch (e) { console.log(`FAIL ${e.message?.split('\n')[0]}`); process.exit(1); }
