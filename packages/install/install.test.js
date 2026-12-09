import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { apply, HOOKS, addRules, setEffort } from './install.js';

test('rules are appended once and updated in place; effort is merged into project settings', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bonsai-inst-'));
  writeFileSync(join(dir, 'CLAUDE.md'), '# My project\nkeep me\n');
  assert.equal(addRules(dir), true);
  assert.equal(addRules(dir), false, 'second run: no change');
  const md = readFileSync(join(dir, 'CLAUDE.md'), 'utf8');
  assert.match(md, /^# My project\nkeep me\n\n# Token rules \(Bonsai\)/);
  assert.equal(md.match(/# Token rules/g).length, 1);
  writeFileSync(join(dir, '.claude-x'), '');
  const p = setEffort(dir, 'low');
  assert.equal(JSON.parse(readFileSync(p, 'utf8')).effortLevel, 'low');
  assert.throws(() => setEffort(dir, 'turbo'));
});

const userHook = { matcher: 'Bash', hooks: [{ type: 'command', command: 'my-own-hook' }] };

test('install adds every hook, is idempotent, keeps user hooks; uninstall restores', () => {
  const start = { model: 'x', hooks: { PreToolUse: [userHook] } };
  const once = apply(start, true);
  const twice = apply(once, true);
  assert.deepEqual(twice, once, 'idempotent');
  assert.equal(once.hooks.PreToolUse.length, 1 + HOOKS.PreToolUse.length);
  assert.deepEqual(once.hooks.PreToolUse[0], userHook);
  for (const e of Object.keys(HOOKS)) assert.ok(once.hooks[e], e);
  assert.deepEqual(apply(once, false), start);
  assert.deepEqual(apply({}, false), {});
});

test('plugin hooks/hooks.json is current with HOOKS (run: node packages/install/install.js plugin)', async () => {
  const { pluginHooks, ROOT } = await import('./install.js');
  assert.equal(readFileSync(join(ROOT, 'hooks', 'hooks.json'), 'utf8').replace(/\r\n/g, '\n'), pluginHooks()); // git may check it out CRLF
});
