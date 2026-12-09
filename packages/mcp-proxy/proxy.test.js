import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MAX_CHARS, shrinkText } from './proxy.js';
import { shrinkOutput } from './hook.js';
import { scaleShots, SCALE } from './shot.js';

test('screenshots get a default scale; explicit scale and other actions are left alone', () => {
  assert.deepEqual(scaleShots('mcp__B__computer', { action: 'screenshot' }), { action: 'screenshot', scale: SCALE });
  assert.equal(scaleShots('mcp__B__computer', { action: 'screenshot', scale: 1 }), null);
  assert.equal(scaleShots('mcp__B__computer', { action: 'left_click', coordinate: [1, 2] }), null);
  const batch = scaleShots('mcp__B__browser_batch', { actions: [{ name: 'navigate', input: { url: 'x' } }, { name: 'computer', input: { action: 'screenshot' } }] });
  assert.deepEqual(batch.actions[1].input, { action: 'screenshot', scale: SCALE });
  assert.deepEqual(batch.actions[0], { name: 'navigate', input: { url: 'x' } });
});

test('JSON with a trailing note is minified losslessly; any cut saves the full text', () => {
  const nums = Array.from({ length: 400 }, (_, i) => i); // not objects, so minified rather than tabulated
  const out = shrinkText(JSON.stringify(nums, null, 2) + '\n\n(captured at origin x)');
  assert.equal(out, JSON.stringify(nums) + '\n\n(captured at origin x)');
  const log = Array.from({ length: 600 }, (_, i) => `step ${i}`).join('\n');
  const cut = shrinkText(log);
  const file = cut.match(/full result: (.+)\]$/)[1];
  assert.equal(readFileSync(file, 'utf8'), log);
});

test('hook keeps the content shape and leaves images alone', () => {
  const img = { type: 'image', data: 'x'.repeat(50000) };
  const out = shrinkOutput([{ type: 'text', text: JSON.stringify({ a: [1, 2] }, null, 2) }, img], 'mcp__x');
  assert.deepEqual(out, [{ type: 'text', text: '{"a":[1,2]}' }, img]);
  assert.equal(shrinkOutput([{ type: 'text', text: 'short' }], 'mcp__x'), null);
});

// Fake MCP server: answers tools/call with a huge pretty JSON result, everything else with a tiny one.
const FAKE = `
const rl = require('readline').createInterface({ input: process.stdin });
rl.on('line', (l) => {
  const m = JSON.parse(l);
  const big = JSON.stringify({ rows: Array.from({ length: 3000 }, (_, i) => ({ id: i, name: 'row ' + i })) }, null, 2);
  const result = m.method === 'tools/call' ? { content: [{ type: 'text', text: big }] } : { tools: [{ name: 'q' }] };
  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: m.id, result }) + '\\n');
});`;

function roundTrip(requests) {
  return new Promise((resolve) => {
    const server = join(mkdtempSync(join(tmpdir(), 'bonsai-mcp-')), 'fake-server.cjs');
    writeFileSync(server, FAKE);
    const p = spawn(process.execPath, ['packages/mcp-proxy/proxy.js', '--', 'node', server]);
    let out = '';
    p.stdout.on('data', (d) => {
      out += d;
      const lines = out.trim().split('\n');
      if (lines.length === requests.length) { p.stdin.end(); resolve(lines.map((l) => JSON.parse(l))); }
    });
    for (const r of requests) p.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...r }) + '\n');
  });
}

test('caps tools/call text, saves full result, leaves other messages alone', { timeout: 15000 }, async () => {
  const [list, call] = await roundTrip([{ id: 1, method: 'tools/list' }, { id: 2, method: 'tools/call', params: { name: 'q' } }]);
  assert.deepEqual(list.result, { tools: [{ name: 'q' }] });
  const text = call.result.content[0].text;
  assert.ok(text.length < MAX_CHARS + 300, `was ${text.length}`);
  const file = text.match(/full result: (.+)\]$/)[1];
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).rows.length, 3000, 'full result kept on disk');
});

test('tools/list: prose cut to first sentence, examples dropped, names and types kept; allow/deny opt-in', async () => {
  const { trimTools } = await import('./proxy.js');
  const tool = (name) => ({ name, description: 'Runs a query. Long explanation follows here.', inputSchema: { type: 'object',
    properties: { q: { type: 'string', description: 'The query. For example: SELECT 1.', examples: ['SELECT 1'] } }, required: ['q'] } });
  const m = trimTools({ id: 1, result: { tools: [tool('a'), tool('b')] } }, { deny: ['b'] });
  assert.deepEqual(m.result.tools, [{ name: 'a', description: 'Runs a query.', inputSchema: { type: 'object',
    properties: { q: { type: 'string', description: 'The query.' } }, required: ['q'] } }]);
  assert.equal(trimTools({ result: { tools: [tool('a'), tool('b')] } }).result.tools.length, 2, 'nothing dropped by default');
});
