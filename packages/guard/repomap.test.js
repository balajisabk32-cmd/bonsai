import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildMap, MAX_CHARS } from './repomap.js';

test('repo map lists folders and the biggest files with their top-level definitions', () => {
  const files = Array.from({ length: 20 }, (_, i) => `src/util/f${i}.ts`).concat(['src/app/big.tsx', 'node_modules/x/index.js', 'README.md']);
  const text = (f) => (f === 'src/app/big.tsx'
    ? 'export function Alpha() {\n  const inner = () => 1;\n}\nexport default function Beta() {}\n' + 'x\n'.repeat(500)
    : 'export const small = 1;\n');
  const map = buildMap(files, text);
  assert.match(map, /src\/util\/ {2}20 files/);
  assert.match(map, /src\/app\/big.tsx \(\d+ lines\): function Alpha; function Beta/);
  assert.doesNotMatch(map, /node_modules/);
  assert.ok(map.length <= MAX_CHARS + 4);
  assert.equal(buildMap(['a.ts', 'b.ts'], () => ''), null, 'tiny repos get no map');
});
