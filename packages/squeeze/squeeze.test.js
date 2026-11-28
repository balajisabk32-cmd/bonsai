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

test('autowrap picks noisy commands only, and the wrapped command round-trips exactly', async () => {
  const { wrap } = await import('./autowrap.js');
  for (const c of ['npm test', 'cd app && npm run build 2>&1 | tail -5', 'npx vitest run', 'git log --stat', 'cargo test'])
    assert.ok(wrap(c), c);
  for (const c of ['ls', 'npm run dev', 'git status', 'echo test', 'git log -n 5', 'vitest --watch']) assert.equal(wrap(c), null, c);
  const orig = `cd "a b" && npm test -- --grep 'x|y' $HOME`;
  assert.equal(Buffer.from(wrap(orig).split('--b64 ')[1], 'base64').toString(), orig);
});

test('PowerShell commands are wrapped for PowerShell and keep their exit code', { skip: process.platform !== 'win32' }, async () => {
  const { wrap } = await import('./autowrap.js');
  assert.match(wrap('npm test', 'PowerShell'), / --ps$/);
  const ps = 'Write-Output "a|b"; cmd /c exit 4';
  const r = spawnSync(process.execPath, ['packages/squeeze/run.js', '--b64', Buffer.from(ps).toString('base64'), '--ps'], { encoding: 'utf8' });
  assert.equal(r.status, 4);
  assert.match(r.stdout, /a\|b\n[\s\S]*\[exit 4\]/);
});

test('run keeps the exit code', () => {
  const r = spawnSync(process.execPath, ['packages/squeeze/run.js', '--', 'node -e "process.exit(3)"'], { encoding: 'utf8' });
  assert.equal(r.status, 3);
  assert.match(r.stdout, /\[exit 3\]/);
});
