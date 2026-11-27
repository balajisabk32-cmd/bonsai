#!/usr/bin/env node
// Compare A/B benchmark runs (bench/results/*.json from `claude -p --output-format json`).
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { gainFromLines } from '../packages/stats/gain.js';

const dir = process.argv[2] || join(dirname(fileURLToPath(import.meta.url)), 'results');
const projects = join(homedir(), '.claude', 'projects');

function transcript(sessionId) {
  for (const p of readdirSync(projects)) {
    const f = join(projects, p, `${sessionId}.jsonl`);
    if (existsSync(f)) return readFileSync(f, 'utf8').split('\n');
  }
  return [];
}

const rows = readdirSync(dir).filter((f) => f.endsWith('.json')).sort().map((f) => {
  const r = JSON.parse(readFileSync(join(dir, f), 'utf8').replace(/^﻿/, ''));
  const u = r.usage || {};
  const g = gainFromLines(transcript(r.session_id));
  return {
    run: f.replace('.json', ''), usd: r.total_cost_usd, turns: r.num_turns, secs: Math.round((r.duration_ms || 0) / 1000),
    input: (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.cache_read_input_tokens || 0),
    output: u.output_tokens || 0,
    bonsaiSaved: Math.round(Object.values(g).reduce((a, v) => a + v.tokens, 0)),
    error: r.is_error ? r.subtype : '', answer: (r.result || '').replace(/\s+/g, ' ').slice(0, 160),
  };
});
console.table(rows.map(({ answer, ...rest }) => rest));
for (const side of ['off', 'on']) {
  const s = rows.filter((r) => r.run.startsWith(side));
  const avg = (k) => s.reduce((a, r) => a + (r[k] || 0), 0) / (s.length || 1);
  console.log(`${side}: avg $${avg('usd').toFixed(3)}, ${Math.round(avg('input'))} input tokens, ${Math.round(avg('output'))} output, ${avg('turns').toFixed(1)} turns`);
}
for (const r of rows) console.log(`\n[${r.run}] ${r.answer}`);
