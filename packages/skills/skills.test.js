import { test } from 'node:test';
import assert from 'node:assert/strict';
import { usedSkills } from './skills.js';

test('counts Skill tool calls and typed slash commands, plugin prefix stripped', () => {
  const used = usedSkills([
    '{"type":"tool_use","name":"Skill","input":{"skill":"ponytail"}}',
    '{"content":"<command-name>/quick</command-name>"}',
    '{"type":"tool_use","name":"Skill","input":{"skill":"design:ux-copy"}}',
    '{"type":"tool_use","name":"Skill","input":{"skill":"ponytail"}}',
  ]);
  assert.deepEqual([...used], [['ponytail', 2], ['quick', 1], ['ux-copy', 1]]);
});
