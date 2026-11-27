import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { record, inject, MAX_CMDS } from './capsule.js';

test('records edits and commands, injects them with notes after /clear', () => {
  const cwd = mkdtempSync(join(tmpdir(), 'bonsai-cap-'));
  assert.equal(inject({ cwd }), null, 'nothing yet');
  record({ cwd, tool_name: 'Edit', tool_input: { file_path: 'src/a.ts' } });
  record({ cwd, tool_name: 'Write', tool_input: { file_path: 'src/b.ts' } });
  record({ cwd, tool_name: 'Edit', tool_input: { file_path: 'src/a.ts' } }); // moves to newest, no duplicate
  for (let i = 0; i < MAX_CMDS + 3; i++) record({ cwd, tool_name: 'Bash', tool_input: { command: `npm test ${i}` } });
  writeFileSync(join(cwd, '.bonsai', 'notes.md'), '## Decisions\n- use zod\n## Ruled out\n- yup: no async');

  const ctx = inject({ cwd }).hookSpecificOutput.additionalContext;
  assert.match(ctx, /use zod/);
  assert.match(ctx, /- src\/b.ts\n- src\/a.ts/);
  assert.doesNotMatch(ctx, /npm test 2\n/, 'oldest commands dropped');
  assert.match(ctx, /npm test 12/);
  assert.equal(readFileSync(join(cwd, '.bonsai', '.gitignore'), 'utf8'), '*\n');
});
