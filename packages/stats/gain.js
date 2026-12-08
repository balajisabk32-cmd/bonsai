#!/usr/bin/env node
// bonsai gain: what Bonsai saved, counted from its own markers in the session transcripts.
// Savings = original size in the marker minus what the agent actually received.
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, basename } from 'node:path';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';

const RULES = [
  ['repeat', /identical to the output returned .*?\(shortened from (\d+) chars\)/],
  // Newer markers say "from X to Y": Y is what the agent got, even when other output shares the tool result.
  ['shorten', /bonsai: shortened from (\d+)(?: to (\d+))? chars/],
  // shortcut: counts the denied read as saved even if the agent re-requested the full file; read the
  // follow-up Read to correct this if the numbers drive a decision.
  ['outline', /bonsai: .+? is large \((\d+) chars\)/],
  ['stub', /bonsai: .+? is low-signal \((\d+) chars\)/],
  ['reread', /unchanged since you read it in full earlier in this session \((\d+) chars\)/],
];
const SHOT = /Screenshot size: (\d+)x(\d+) 0\.49-scale view; coordinate frame: (\d+)x(\d+)/; // Bonsai's marker scale

const textOf = (c) => (typeof c === 'string' ? c : Array.isArray(c) ? c.map((b) => b.text || '').join('\n') : '');

export function gainFromLines(lines) {
  const g = {}, at = [], ids = new Set();
  let calls = 0;
  // resent: a saved token is also not re-sent on each later API call (as a cache read).
  // shortcut: ignores compaction, which drops old results early; overcounts long compacted sessions.
  const add = (k, tokens) => { g[k] ??= { events: 0, tokens: 0, resent: 0 }; g[k].events++; g[k].tokens += Math.max(0, tokens); at.push([k, Math.max(0, tokens), calls]); };
  for (const line of lines) {
    if (line.includes('"usage"')) { try { const id = JSON.parse(line).message?.id; if (id && !ids.has(id)) { ids.add(id); calls++; } } catch { /* partial line */ } }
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
          if (m[2] != null) { add(kind, (Number(m[1]) - Number(m[2])) / 4); continue; }
          add(kind, (Number(m[1]) - received) / 4);
          received = 0;
        }
        rest = rest.replace(new RegExp(re.source, 'g'), ''); // "repeat" also contains "shortened from"
      }
      const s = text.match(SHOT);
      if (s) add('screenshot', (s[3] * s[4] - s[1] * s[2]) / 750); // image tokens ~ width*height/750
    }
  }
  for (const [k, t, c] of at) g[k].resent += t * (calls - c);
  return g;
}

// Every token the model read on every call: the cost Bonsai is measured against.
export function contextRead(lines) {
  let sum = 0; const ids = new Set();
  for (const l of lines) {
    if (!l.includes('"usage"')) continue;
    try {
      const m = JSON.parse(l).message; const u = m?.usage;
      if (u && !ids.has(m.id)) { ids.add(m.id); sum += (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0); }
    } catch { /* partial line */ }
  }
  return sum;
}

function* jsonl(dir) {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) yield* jsonl(p); else if (n.endsWith('.jsonl')) yield p;
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const [mode, ...rest] = ['here', 'sessions', 'days'].includes(process.argv[2]) ? process.argv.slice(2) : [null, process.argv[2]];
  if (mode === 'days') {
    // days [N]: every session touched in the last N days, with re-sends and share of all context read.
    const since = Date.now() - (Number(rest[0]) || 7) * 864e5, proj = join(homedir(), '.claude', 'projects');
    const total = {}; let ctx = 0, n = 0;
    for (const f of existsSync(proj) ? jsonl(proj) : []) {
      if (statSync(f).mtimeMs < since) continue;
      const lines = readFileSync(f, 'utf8').split('\n'); n++; ctx += contextRead(lines);
      for (const [k, v] of Object.entries(gainFromLines(lines))) {
        total[k] ??= { events: 0, tokens: 0, resent: 0 };
        for (const x of ['events', 'tokens', 'resent']) total[k][x] += v[x];
      }
    }
    const first = Object.values(total).reduce((a, v) => a + v.tokens, 0), resent = Object.values(total).reduce((a, v) => a + v.resent, 0);
    const k = (x) => `${Math.round(x / 1000).toLocaleString()}k`;
    console.log(`${n} sessions, last ${Number(rest[0]) || 7} days. Context read: ${k(ctx)} tokens.`);
    console.log(`Saved: ${k(first)} on entry + ${k(resent)} not re-sent = ${(100 * (first + resent) / (ctx + first + resent || 1)).toFixed(1)}% of what would have been read.`);
    for (const [name, v] of Object.entries(total).sort((a, b) => b[1].tokens + b[1].resent - a[1].tokens - a[1].resent)) {
      console.log(`  ${name.padEnd(11)} ${String(v.events).padStart(5)} times  ${k(v.tokens + v.resent)}`);
    }
    process.exit(0);
  }
  if (mode) {
    // here: newest session of this folder. sessions [N]: newest N sessions across all projects.
    const proj = join(homedir(), '.claude', 'projects');
    const files = [...(existsSync(proj) ? jsonl(proj) : [])].map((f) => [f, statSync(f).mtimeMs]).sort((a, b) => b[1] - a[1]);
    const mine = files.filter(([f]) => f.includes(process.cwd().replace(/[^A-Za-z0-9]/g, '-')));
    const pick = mode === 'here' ? mine.slice(0, 1) : files.slice(0, Number(rest[0]) || 10);
    for (const [f, t] of pick) {
      const g = gainFromLines(readFileSync(f, 'utf8').split('\n'));
      const sum = Object.values(g).reduce((a, v) => a + v.tokens, 0);
      const parts = Object.entries(g).sort((a, b) => b[1].tokens - a[1].tokens).map(([k, v]) => `${k} ${v.events}x`).join(', ');
      console.log(`${new Date(t).toISOString().slice(0, 16).replace('T', ' ')}  ${basename(f).slice(0, 8)}  ~${Math.round(sum).toLocaleString().padStart(8)} tokens  ${parts}`);
    }
    if (!pick.length) console.log('No session found.');
    process.exit(0);
  }
  const root = rest[0] || join(homedir(), '.claude', 'projects');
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
