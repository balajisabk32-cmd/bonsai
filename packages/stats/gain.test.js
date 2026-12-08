import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gainFromLines } from './gain.js';
import { repeatRef } from '../squeeze/seen.js';

const result = (text) => JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', content: [{ type: 'text', text }] }] } });

test('gain counts each marker kind', () => {
  const short = 'x'.repeat(100) + '\n[bonsai: shortened from 4100 chars; full result: f]';
  const g = gainFromLines([
    result(short),
    result('Screenshot size: 392x294 0.49-scale view; coordinate frame: 800x600'),
    result('Screenshot size: 400x300 0.5-scale view; coordinate frame: 800x600'), // agent's own choice: not counted
    result('bonsai: a.py is large (8000 chars). Outline below.'),
    '{"type":"assistant"}',
  ]);
  assert.equal(g.shorten.events, 1);
  assert.equal(Math.round(g.shorten.tokens), Math.round((4100 - short.length) / 4));
  assert.equal(g.screenshot.events, 1);
  assert.equal(g.screenshot.tokens, (800 * 600 - 392 * 294) / 750);
  assert.equal(g.outline.events, 1);
});

test('two markers in one result are both counted', () => {
  const text = '[bonsai: shortened from 8000 chars; full log: a]\n[exit 0]\n' +
    '[bonsai: identical to the output returned 1 min ago (shortened from 8000 chars); full copy: a]';
  const g = gainFromLines([result(text)]);
  assert.equal(g.shorten.events, 1);
  assert.equal(g.repeat.events, 1);
  assert.equal(Math.round(g.shorten.tokens + g.repeat.tokens), Math.round((16000 - text.length) / 4));
});

test('repeat reference: same output in the same scope within the window', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bonsai-seen-'));
  const out = 'y'.repeat(600);
  assert.equal(repeatRef('s', out, 'f', { dir, now: 0 }), null);
  assert.match(repeatRef('s', out, 'f', { dir, now: 60e3 }), /identical .* 1 min ago .*full copy: f/);
  assert.equal(repeatRef('other', out, 'f', { dir, now: 60e3 }), null, 'other scope');
  assert.equal(repeatRef('s', out, 'f', { dir, now: 60e3 + 31 * 60e3 }), null, 'too old');
  assert.equal(repeatRef('s', 'short', 'f', { dir, now: 0 }), null, 'small outputs pass');
});

test('"from X to Y" markers count X-Y even when other output shares the result', () => {
  const text = 'y'.repeat(20000) + '\n[bonsai: shortened from 16000 to 1000 chars; full log: a]';
  const line = JSON.stringify({ message: { content: [{ type: 'tool_result', content: text }] } });
  assert.equal(gainFromLines([line]).shorten.tokens, 3750);
});

test('resent counts later API calls; contextRead sums usage once per message', async () => {
  const { contextRead } = await import('./gain.js');
  const call = (id) => JSON.stringify({ type: 'assistant', message: { id, usage: { input_tokens: 10, cache_read_input_tokens: 90 } } });
  const lines = [call('a'), result('[bonsai: shortened from 4000 to 0 chars; full log: f]'), call('b'), call('b'), call('c')];
  assert.equal(gainFromLines(lines).shorten.resent, 1000 * 2);
  assert.equal(contextRead(lines), 300);
});
