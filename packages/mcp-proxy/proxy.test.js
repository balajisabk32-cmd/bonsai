import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MAX_CHARS } from './proxy.js';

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
