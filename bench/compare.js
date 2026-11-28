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
// Labels are "<task>-<off|on>-<n>" (older rounds: "<off|on>-<n>"). Averages per task, then overall.
const parse = (run) => { const m = run.match(/^(?:(.+)-)?(off|on)-\d+$/); return { task: m?.[1] || 'all', side: m?.[2] }; };
const avg = (s, k) => s.reduce((a, r) => a + (r[k] || 0), 0) / (s.length || 1);
for (const task of [...new Set(rows.map((r) => parse(r.run).task)), '(all tasks)']) {
  const pick = (side) => rows.filter((r) => parse(r.run).side === side && (task === '(all tasks)' || parse(r.run).task === task));
  const [off, on] = [pick('off'), pick('on')];
  const pct = (k) => `${(100 * (avg(on, k) / avg(off, k) - 1)).toFixed(0)}%`;
  console.log(`${task.padEnd(12)} off $${avg(off, 'usd').toFixed(3)} / on $${avg(on, 'usd').toFixed(3)} (${pct('usd')}) | ` +
    `turns ${avg(off, 'turns').toFixed(1)} / ${avg(on, 'turns').toFixed(1)} (${pct('turns')}) | input ${pct('input')} | output ${pct('output')}`);
}
for (const r of rows) console.log(`\n[${r.run}] ${r.answer}`);
