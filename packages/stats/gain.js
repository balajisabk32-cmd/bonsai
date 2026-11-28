#!/usr/bin/env node
// bonsai gain: what Bonsai saved, counted from its own markers in the session transcripts.
// Savings = original size in the marker minus what the agent actually received.
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';

const RULES = [
  ['repeat', /identical to the output returned .*?\(shortened from (\d+) chars\)/],
  ['shorten', /bonsai: shortened from (\d+) chars/],
  // shortcut: counts the denied read as saved even if the agent re-requested the full file; read the
  // follow-up Read to correct this if the numbers drive a decision.
  ['outline', /bonsai: .+? is large \((\d+) chars\)/],
  ['stub', /bonsai: .+? is low-signal \((\d+) chars\)/],
  ['reread', /unchanged since you read it in full earlier in this session \((\d+) chars\)/],
];
const SHOT = /Screenshot size: (\d+)x(\d+) 0\.49-scale view; coordinate frame: (\d+)x(\d+)/; // Bonsai's marker scale

const textOf = (c) => (typeof c === 'string' ? c : Array.isArray(c) ? c.map((b) => b.text || '').join('\n') : '');

export function gainFromLines(lines) {
  const g = {};
  const add = (k, tokens) => { g[k] ??= { events: 0, tokens: 0 }; g[k].events++; g[k].tokens += Math.max(0, tokens); };
  for (const line of lines) {
    if (!line.includes('bonsai') && !line.includes('scale view')) continue;
    let r; try { r = JSON.parse(line); } catch { continue; }
    for (const b of Array.isArray(r.message?.content) ? r.message.content : []) {
      if (b.type !== 'tool_result') continue;
      const text = textOf(b.content);
      // One result can hold several markers (e.g. two commands in one shell call); count each once.
      // The text the agent actually received is shared, so subtract it once.
      let received = text.length, rest = text;
      for (const [kind, re] of RULES) {
        for (const m of rest.matchAll(new RegExp(re.source, 'g'))) {
          add(kind, (Number(m[1]) - received) / 4);
          received = 0;
        }
        rest = rest.replace(new RegExp(re.source, 'g'), ''); // "repeat" also contains "shortened from"
      }
      const s = text.match(SHOT);
      if (s) add('screenshot', (s[3] * s[4] - s[1] * s[2]) / 750); // image tokens ~ width*height/750
    }
  }
  return g;
}

function* jsonl(dir) {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) yield* jsonl(p); else if (n.endsWith('.jsonl')) yield p;
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const root = process.argv[2] || join(homedir(), '.claude', 'projects');
  const total = {};
  for (const f of existsSync(root) ? jsonl(root) : []) {
    for (const [k, v] of Object.entries(gainFromLines(readFileSync(f, 'utf8').split('\n')))) {
      total[k] ??= { events: 0, tokens: 0 }; total[k].events += v.events; total[k].tokens += v.tokens;
    }
  }
  const sum = Object.values(total).reduce((a, v) => a + v.tokens, 0);
  console.log(`Bonsai saved ~${Math.round(sum).toLocaleString()} tokens of tool output`);
  for (const [k, v] of Object.entries(total).sort((a, b) => b[1].tokens - a[1].tokens)) {
    console.log(`  ${k.padEnd(11)} ${String(v.events).padStart(5)} times  ~${Math.round(v.tokens).toLocaleString()} tokens`);
  }
  // Each saved token would also have been re-read from cache on every later call; this counts first entry only.
  console.log('First-entry tokens only; each would also have been re-sent on every later call.');
}
