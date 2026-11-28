import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tabulate, shrinkText } from './proxy.js';
import { lowSignal } from '../guard/read-guard.js';

test('same-shaped rows become TSV; small or mixed lists do not', () => {
  const rows = Array.from({ length: 6 }, (_, i) => ({ id: i, name: `row ${i}`, tags: ['a'] }));
  assert.equal(tabulate(JSON.stringify(rows)), '[table: 6 rows]\nid\tname\ttags\n' +
    rows.map((r) => `${r.id}\t${r.name}\t["a"]`).join('\n'));
  assert.match(tabulate(JSON.stringify({ total: 6, items: rows })), /^total: 6\nitems \[table: 6 rows\]\nid\tname/);
  assert.equal(tabulate(JSON.stringify(rows.slice(0, 3))), null, 'too few rows');
  assert.equal(tabulate(JSON.stringify([1, 2, 3, 4, 5, 6])), null, 'not objects');
  assert.equal(tabulate('plain text'), null);
});

test('tabulated output is smaller and keeps the original on disk', () => {
  const json = JSON.stringify(Array.from({ length: 400 }, (_, i) => ({ id: i, name: `row ${i}` })), null, 2);
  const out = shrinkText(json);
  assert.ok(out.length < JSON.stringify(JSON.parse(json)).length * 0.7, `table ${out.length}`);
  assert.match(out, /full result: /);
  assert.match(out, /\n399\trow 399\n/, 'every row kept: tables are never squeezed');
});

test('low-signal files are recognised, normal code is not', () => {
  const lock = JSON.stringify({ name: 'x', lockfileVersion: 3, packages: { a: 'x'.repeat(30000) } });
  assert.match(lowSignal('app/package-lock.json', lock), /^lockfile, 1 lines; top-level keys: name, lockfileVersion, packages/);
  assert.match(lowSignal('dist/app.min.js', 'x'.repeat(30000)), /minified bundle/);
  assert.match(lowSignal('logo.svg', `<img src="data:image/png;base64,${'QUJD'.repeat(10000)}">`), /very long lines|base64/);
  assert.equal(lowSignal('src/app.ts', 'const a = 1;\n'.repeat(3000)), null);
});
