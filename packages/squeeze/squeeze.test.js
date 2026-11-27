import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { squeeze } from './squeeze.js';

test('small output passes through, minus ANSI and progress redraws', () => {
  const s = squeeze('\x1b[32mok\x1b[0m\n10%\r50%\r100% done');
  assert.equal(s.text, 'ok\n100% done');
});

test('big output keeps errors with context and the summary, drops passing noise', () => {
  const passing = Array.from({ length: 500 }, (_, i) => `  ✓ test ${i} passed`);
  const failure = ['  ✗ adds numbers', '    Expected: 3', '    Received: 4', '    at sum (src/math.ts:12:5)'];
  const s = squeeze([...passing.slice(0, 250), ...failure, ...passing.slice(250), 'Tests: 1 failed, 500 passed'].join('\n'));
  for (const line of [...failure, 'Tests: 1 failed, 500 passed']) assert.ok(s.text.includes(line.trim()), `kept: ${line}`);
  assert.ok(s.kept < 40, `was ${s.kept} lines`);
  assert.match(s.text, /lines omitted/);
});

test('repeated lines collapse', () => {
  assert.equal(squeeze('warn x\nwarn x\nwarn x').text, 'warn x  [x3]');
});

test('run keeps the exit code', () => {
  const r = spawnSync(process.execPath, ['packages/squeeze/run.js', '--', 'node -e "process.exit(3)"'], { encoding: 'utf8' });
  assert.equal(r.status, 3);
  assert.match(r.stdout, /\[exit 3\]/);
});
