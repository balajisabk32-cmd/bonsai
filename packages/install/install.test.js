import { test } from 'node:test';
import assert from 'node:assert/strict';
import { apply, HOOKS } from './install.js';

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
