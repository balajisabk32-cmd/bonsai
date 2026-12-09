import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { outline } from './outline.js';
import { decide, MAX_LINES } from './read-guard.js';

test('outline finds defs and ranges across languages', () => {
  const py = outline('class A:\n    def f(self):\n        pass\n    def g(self):\n        pass\ndef h():\n    pass');
  assert.deepEqual(py.defs.map((d) => [d.line, d.end]), [[1, 5], [2, 3], [4, 5], [6, 7]]);
  const go = outline('package x\nfunc A() {\n}\nfunc B() {\n}');
  assert.deepEqual(go.defs.map((d) => d.line), [2, 4]);
  const rs = outline('pub fn a() {}\nimpl X {\n    fn b(&self) {}\n}');
  assert.deepEqual(rs.defs.map((d) => d.line), [1, 2, 3]);

  const ts = outline([
    "import {",
    "  type Foo,",
    "  type Bar,",
    "} from './types';",
    "export const a = (x: number): string => String(x);",
    "export const b = async (",
    "  req: Request,",
    "): Promise<void> => {",
    "  return;",
    "};",
    "const c = <T>(x: T): T => x;",
    "const notFn = (1 + 2) * 3;",
  ].join('\n'));
  assert.deepEqual(ts.defs.map((d) => [d.line, d.end]), [[5, 5], [6, 10], [11, 12]]);
});

test('denies first full read of a big file, allows retry and ranged reads', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bonsai-'));
  const file = join(dir, 'big.py');
  writeFileSync(file, Array.from({ length: 40 }, (_, i) => `def f${i}():\n` + '    x = 1\n'.repeat(9)).join(''));
  const base = { tool_name: 'Read', session_id: 's1', tool_input: { file_path: file } };

  const first = decide(base, { stateDir: dir });
  assert.equal(first.hookSpecificOutput.permissionDecision, 'deny');
  assert.match(first.hookSpecificOutput.permissionDecisionReason, /L1-10  def f0/);
  assert.equal(decide(base, { stateDir: dir }), null, 'retry goes through');
  assert.equal(decide({ ...base, session_id: 's2', tool_input: { file_path: file, offset: 1, limit: 50 } }, { stateDir: dir }), null);

  const small = join(dir, 'small.py');
  writeFileSync(small, 'def a():\n    pass\n'.repeat(Math.floor(MAX_LINES / 4)));
  assert.equal(decide({ ...base, tool_input: { file_path: small } }, { stateDir: dir }), null);
});

test('second full read of an unchanged file is denied once; a changed file reads normally', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bonsai-'));
  const file = join(dir, 'a.txt');
  writeFileSync(file, 'hello\n');
  const req = { tool_name: 'Read', session_id: 's', tool_input: { file_path: file } };
  assert.equal(decide(req, { stateDir: dir }), null, 'first read');
  assert.match(decide(req, { stateDir: dir }).hookSpecificOutput.permissionDecisionReason, /unchanged/);
  assert.equal(decide(req, { stateDir: dir }), null, 'asked again: allowed');
  writeFileSync(file, 'changed\n');
  assert.equal(decide(req, { stateDir: dir }), null, 'changed file');
});

test('write guard: first overwrite of a big existing file denied once; new and small files pass', async () => {
  const { decideWrite } = await import('./write-guard.js');
  const dir = mkdtempSync(join(tmpdir(), 'bonsai-w-'));
  const big = join(dir, 'big.ts'), small = join(dir, 'small.ts');
  writeFileSync(big, 'x\n'.repeat(150)); writeFileSync(small, 'x\n');
  const req = (f) => ({ tool_name: 'Write', session_id: 's', tool_input: { file_path: f, content: 'y' } });
  assert.match(decideWrite(req(big), { stateDir: dir }).hookSpecificOutput.permissionDecisionReason, /Use Edit/);
  assert.equal(decideWrite(req(big), { stateDir: dir }), null, 'asked again: allowed');
  assert.equal(decideWrite(req(small), { stateDir: dir }), null);
  assert.equal(decideWrite(req(join(dir, 'new.ts')), { stateDir: dir }), null);
});

test('search guard: big Glob and unlimited Grep denied once with summary; small ones pass', async () => {
  const { decideSearch } = await import('./search-guard.js');
  const dir = mkdtempSync(join(tmpdir(), 'bonsai-s-'));
  for (let i = 0; i < 250; i++) writeFileSync(join(dir, `f${i}.txt`), '');
  const g = (pattern) => ({ tool_name: 'Glob', session_id: 's', tool_input: { pattern, path: dir } });
  assert.match(decideSearch(g('*.txt'), { stateDir: dir }).hookSpecificOutput.permissionDecisionReason, /matches 250 files[\s\S]*\.\/  250/);
  assert.equal(decideSearch(g('*.txt'), { stateDir: dir }), null, 'asked again: allowed');
  assert.equal(decideSearch(g('f1.txt'), { stateDir: dir }), null);
  const grep = (head_limit) => ({ tool_name: 'Grep', session_id: 's', tool_input: { pattern: 'x', output_mode: 'content', head_limit } });
  assert.match(decideSearch(grep(0), { stateDir: dir }).hookSpecificOutput.permissionDecisionReason, /files_with_matches/);
  assert.equal(decideSearch(grep(50), { stateDir: dir }), null);
});

test('svg over the size floor is stubbed', async () => {
  const { lowSignal } = await import('./read-guard.js');
  assert.match(lowSignal('a.svg', '<svg>' + '<path d="M0 0"/>\n'.repeat(2000)), /SVG image/);
});

test('modes: rest runs nothing, watch runs only passive hooks, shape tightens thresholds', async () => {
  const { on, knob } = await import('../mode.js');
  assert.deepEqual(['rest', 'watch', 'prune', 'shape'].map((m) => [on('block', m), on('passive', m)]),
    [[false, false], [false, true], [true, true], [true, true]]);
  process.env.BONSAI_MODE = 'shape';
  assert.equal(knob('BONSAI_X_UNSET', 300, 150), 150);
  process.env.BONSAI_MODE = 'prune';
  assert.equal(knob('BONSAI_X_UNSET', 300, 150), 300);
  delete process.env.BONSAI_MODE;
});

test('band shows mode, context against the nudge threshold, and savings', async () => {
  const { band } = await import('./band.js');
  const line = JSON.stringify({ message: { usage: { input_tokens: 1000, cache_read_input_tokens: 47000, cache_creation_input_tokens: 0 } } });
  assert.match(band([line], 'prune'), /^bonsai prune · ctx 48k\/60k · saved ~0k tok$/);
  assert.equal(band([line], 'rest'), 'bonsai rest (off)');
});

test('context nudge reads the last usage', async () => {
  const { lastContextTokens } = await import('./context-nudge.js');
  const line = (n) => JSON.stringify({ message: { usage: { input_tokens: 1, cache_read_input_tokens: n, cache_creation_input_tokens: 9 } } });
  assert.equal(lastContextTokens([line(100), line(5000), '{"type":"user"}']), 5010);
  const { lastCallTime } = await import('./context-nudge.js');
  const at = (ts) => JSON.stringify({ timestamp: ts, message: { usage: { input_tokens: 1 } } });
  assert.equal(lastCallTime([at('2026-01-01T00:00:00Z'), at('2026-01-01T02:00:00Z'), '{}']), Date.parse('2026-01-01T02:00:00Z'));
});

test('read guard: task terms come from the last typed prompt and pick matching lines', async () => {
  const { taskTerms, matchingLines } = await import('./read-guard.js');
  const dir = mkdtempSync(join(tmpdir(), 'bonsai-'));
  const t = join(dir, 't.jsonl');
  writeFileSync(t, [JSON.stringify({ type: 'user', message: { content: 'fix the coupon discount bug' } }),
    JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', content: 'x' }] } })].join('\n'));
  const terms = taskTerms(t);
  assert.deepEqual(terms, ['coupon', 'discount']);
  assert.match(matchingLines('a\nconst coupon = 1\nb', terms), /2: const coupon = 1/);
  assert.equal(matchingLines('nothing here', terms), '');
});

test('batch nudge: counts trailing one-tool API calls since the last prompt', async () => {
  const { singleToolStreak } = await import('./batch-nudge.js');
  const a = (id, n) => JSON.stringify({ type: 'assistant', message: { id, content: Array(n).fill({ type: 'tool_use' }) } });
  const prompt = JSON.stringify({ type: 'user', message: { content: 'go' } });
  assert.equal(singleToolStreak([a('x', 1), prompt, a('p', 2), a('q', 1), a('r', 1)]), 2);
  assert.equal(singleToolStreak([prompt, a('q', 1), a('q', 0), a('r', 1)]), 2); // blocks of one message add up
});
