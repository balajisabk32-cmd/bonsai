import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyzeLines } from './stats.js';

const asst = (id, usage, content = []) => JSON.stringify({ type: 'assistant', message: { id, model: 'claude-opus-5-5', usage, content } });
const usage = (o) => ({ input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, ...o });

test('dedupes repeated usage, prices cache, attributes carry-forward', () => {
  const read = { type: 'tool_use', id: 't1', name: 'Read', input: { file_path: 'src/a.ts' } };
  const lines = [
    JSON.stringify({ type: 'user', message: { content: 'fix the bug' } }),
    asst('m1', usage({ input_tokens: 1000, output_tokens: 100 }), [read]),
    asst('m1', usage({ input_tokens: 1000, output_tokens: 100 }), [read]), // same message, second block
    JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: 'x'.repeat(4000) }] } }),
    asst('m2', usage({ cache_creation_input_tokens: 1000, cache_read_input_tokens: 1000 })),
    asst('m3', usage({ cache_read_input_tokens: 2000 })),
  ];
  const s = analyzeLines(lines);
  assert.equal(s.calls, 3);
  assert.equal(s.prompts, 1);
  // m1: 1000*4 + 100*20 = 6000; m2: 1000*5 + 1000*0.2 = 5200; m3: 2000*0.2 = 400  (per 1M)
  assert.ok(Math.abs(s.cost - 11600 / 1e6) < 1e-12);
  // 1000-token TS read: written once at 5m rate (5000), then read once (200)
  assert.ok(Math.abs(s.byCategory.read_ts - 5200 / 1e6) < 1e-12);
  const sum = Object.values(s.byCategory).reduce((a, b) => a + b, 0);
  assert.ok(Math.abs(sum - s.cost) < 1e-12, 'categories add up to the total');
});

test('flags unknown models and record types', () => {
  const s = analyzeLines([
    JSON.stringify({ type: 'weird-new-type' }),
    JSON.stringify({ type: 'assistant', message: { id: 'x', model: 'claude-future-9', usage: usage({ input_tokens: 5 }) } }),
  ]);
  assert.deepEqual([...s.unknownTypes], ['weird-new-type']);
  assert.deepEqual([...s.unpricedModels], ['claude-future-9']);
  assert.equal(s.cost, 0);
});
