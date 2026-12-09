#!/usr/bin/env node
// bonsai stats: API-equivalent cost of Claude Code sessions from JSONL transcripts.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';

const PRICING = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'pricing.json'), 'utf8'));
const KNOWN_TYPES = new Set(['user', 'assistant', 'system', 'attachment', 'summary', 'custom-title', 'agent-name', 'mode',
  'atis-latch', 'tools-used', 'derived-from', 'file-history-snapshot', 'file-history-delta', 'queue-operation',
  'data-flow-records', 'last-prompt', 'api-request-shape', 'api-request-blob', 'api-request', 'cost-state']);
const M = 1e6;

// Bucket a tool call by what it is; Gate 1 needs TS reads split out.
export function category(name, input = {}) {
  if (name === 'Read') return /\.(ts|tsx|mts|cts)$/i.test(input.file_path || '') ? 'read_ts' : 'read_other';
  if (name === 'Bash' || name === 'PowerShell') return 'shell';
  if (name.startsWith('mcp__')) return 'mcp';
  if (name === 'Agent' || name === 'Task') return 'subagent_call';
  return 'other_tools';
}

// shortcut: chars/4 token estimate for tool results, replace with count_tokens if Gate 1 is close to its threshold.
const estTokens = (content) => Math.ceil((typeof content === 'string' ? content : JSON.stringify(content ?? '')).length / 4);

export function analyzeLines(lines, { subagent = false } = {}) {
  const out = { cost: 0, byCategory: {}, unpricedModels: new Set(), unknownTypes: new Set(), versions: new Set(),
    calls: 0, prompts: 0, first: null, last: null, gaps5to60: 0, gaps: 0,
    // Where input money goes: many turns show up as cache reads; a busted prompt prefix as big mid-session writes.
    byType: { uncached: 0, cacheWrite: 0, cacheRead: 0, output: 0 }, spikes: 0, spikeCost: 0,
    spikeCauses: {}, tools: new Set(), models: new Set() };
  let lastCall = null, lastModel = null, compacted = false; // a 5-min cache expires on gaps over 5 min; a 1-h cache survives gaps up to 60 min
  const add = (k, v) => { out.byCategory[k] = (out.byCategory[k] || 0) + v; };
  const toolCat = new Map();   // tool_use id -> category
  let live = [];               // tool-result blobs still in context: { cat, tokens, written }
  const seen = new Set();      // usage is repeated on every content block of one API message

  for (const line of lines) {
    if (!line.trim()) continue;
    let r; try { r = JSON.parse(line); } catch { continue; }
    if (!KNOWN_TYPES.has(r.type)) out.unknownTypes.add(r.type);
    if (r.version) out.versions.add(r.version);
    if (r.timestamp) { out.first ??= r.timestamp; out.last = r.timestamp; }
    if (r.type === 'system' && r.subtype === 'compact_boundary') { live = []; compacted = true; }

    if (r.type === 'user') {
      const c = r.message?.content;
      if (typeof c === 'string' && !r.isMeta) out.prompts++;
      for (const b of Array.isArray(c) ? c : []) {
        if (b.type === 'tool_result') live.push({ cat: toolCat.get(b.tool_use_id) || 'other_tools', tokens: estTokens(b.content), written: false });
        else if (b.type === 'text' && !r.isMeta) out.prompts++;
      }
      continue;
    }
    if (r.type !== 'assistant') continue;
    for (const b of r.message?.content || []) if (b.type === 'tool_use') { toolCat.set(b.id, category(b.name, b.input)); out.tools.add(b.name); }
    const id = r.message?.id, u = r.message?.usage;
    if (!u || seen.has(id)) continue;
    seen.add(id);
    const p = PRICING[r.message.model];
    if (!p) { out.unpricedModels.add(r.message.model); continue; }
    out.calls++;
    out.models.add(r.message.model);
    let gapMin = 0;
    if (r.timestamp) {
      const t = Date.parse(r.timestamp);
      if (lastCall != null) { out.gaps++; gapMin = (t - lastCall) / 6e4; if (gapMin > 5 && gapMin <= 60) out.gaps5to60++; }
      lastCall = t;
    }

    const w1h = u.cache_creation?.ephemeral_1h_input_tokens ?? 0;
    const w5m = (u.cache_creation_input_tokens ?? 0) - w1h;
    const inputCost = (u.input_tokens * p.in + w5m * p.cw5m + w1h * p.cw1h + (u.cache_read_input_tokens ?? 0) * p.cr) / M;
    const outputCost = u.output_tokens * p.out / M;
    out.cost += inputCost + outputCost;
    const writeCost = (w5m * p.cw5m + w1h * p.cw1h) / M;
    out.byType.uncached += u.input_tokens * p.in / M;
    out.byType.cacheWrite += writeCost;
    out.byType.cacheRead += (u.cache_read_input_tokens ?? 0) * p.cr / M;
    out.byType.output += outputCost;
    // shortcut: 20k-token write after the first call = prefix rebuilt (cache expiry, compaction or a changed prefix);
    // telling those apart needs the gap and compaction markers, add them if spikes turn out to matter.
    if (out.calls > 1 && w5m + w1h > 20000) {
      out.spikes++; out.spikeCost += writeCost;
      // Most likely cause, in order. "prefix change" on a quick turn = something rewrote the prompt prefix
      // (a hook injecting context, the MCP tool list, an edited CLAUDE.md, an effort toggle).
      const cause = compacted ? 'compaction' : r.message.model !== lastModel ? 'model switch'
        : gapMin > (w1h > 0 ? 60 : 5) ? 'cache expired (pause)' : 'prefix change (quick turn)';
      const c = (out.spikeCauses[cause] ??= { n: 0, cost: 0 }); c.n++; c.cost += writeCost;
    }
    compacted = false; lastModel = r.message.model;
    if (subagent) { add('subagents', inputCost + outputCost); continue; }
    add('output', outputCost);

    // Carry-forward: a blob is written to cache once, then read on every later call while it stays in context.
    const wRate = w1h > 0 ? p.cw1h : p.cw5m;
    const share = {};
    for (const blob of live) {
      share[blob.cat] = (share[blob.cat] || 0) + blob.tokens * (blob.written ? p.cr : wRate) / M;
      blob.written = true;
    }
    const attributed = Object.values(share).reduce((a, b) => a + b, 0);
    const scale = attributed > inputCost ? inputCost / attributed : 1; // estimates must never exceed the real bill
    for (const [k, v] of Object.entries(share)) add(k, v * scale);
    add('system_and_conversation', inputCost - attributed * scale);
  }
  return out;
}

// A subagent that ran only on a flagship model and used only read/search tools: a cheaper model would likely do.
const READ_ONLY = new Set(['Read', 'Grep', 'Glob', 'WebFetch', 'WebSearch', 'LS']);
export const flagshipReadOnly = (s) => s.models.size > 0 && [...s.models].every((m) => /opus|fable/i.test(m)) &&
  [...s.tools].every((n) => READ_ONLY.has(n));

function* jsonlFiles(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) yield* jsonlFiles(p);
    else if (name.endsWith('.jsonl')) yield p;
  }
}

export function run(root) {
  const total = { cost: 0, byCategory: {}, sessions: 0, calls: 0, prompts: 0, wallMs: 0, gaps: 0, gaps5to60: 0,
    byType: { uncached: 0, cacheWrite: 0, cacheRead: 0, output: 0 }, spikes: 0, spikeCost: 0, spikeCauses: {}, subagentCost: 0, flagshipReadOnly: 0,
    unpriced: new Set(), unknown: new Set(), versions: new Set() };
  for (const f of jsonlFiles(root)) {
    const subagent = /[\\/]subagents[\\/]/.test(f);
    const s = analyzeLines(readFileSync(f, 'utf8').split('\n'), { subagent });
    if (!subagent && s.calls) total.sessions++;
    total.cost += s.cost; total.calls += s.calls; total.prompts += s.prompts;
    total.gaps += s.gaps; total.gaps5to60 += s.gaps5to60;
    total.spikes += s.spikes; total.spikeCost += s.spikeCost;
    for (const [k, v] of Object.entries(s.spikeCauses)) { const c = (total.spikeCauses[k] ??= { n: 0, cost: 0 }); c.n += v.n; c.cost += v.cost; }
    if (subagent) { total.subagentCost += s.cost; if (flagshipReadOnly(s)) total.flagshipReadOnly += s.cost; }
    for (const [k, v] of Object.entries(s.byType)) total.byType[k] += v;
    if (!subagent && s.first) total.wallMs += Date.parse(s.last) - Date.parse(s.first);
    for (const [k, v] of Object.entries(s.byCategory)) total.byCategory[k] = (total.byCategory[k] || 0) + v;
    s.unpricedModels.forEach((m) => total.unpriced.add(m));
    s.unknownTypes.forEach((t) => total.unknown.add(t));
    s.versions.forEach((v) => total.versions.add(v));
  }
  return total;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const root = process.argv[2] || join(homedir(), '.claude', 'projects');
  const t = run(root);
  const json = process.argv.includes('--json');
  const rows = Object.entries(t.byCategory).sort((a, b) => b[1] - a[1]);
  if (json) {
    console.log(JSON.stringify({ ...t, unpriced: [...t.unpriced], unknown: [...t.unknown], versions: [...t.versions] }, null, 2));
  } else {
    console.log(`Sessions: ${t.sessions}  API calls: ${t.calls}  Prompts: ${t.prompts}  Wall-clock: ${(t.wallMs / 3.6e6).toFixed(1)} h`);
    console.log(`API-equivalent cost: $${t.cost.toFixed(2)}\n`);
    for (const [k, v] of rows) console.log(`${k.padEnd(26)} $${v.toFixed(2).padStart(9)}  ${(100 * v / t.cost).toFixed(1).padStart(5)}%`);
    // 1h writes cost 2x input vs 1.25x for 5m, but a 5m cache re-writes the whole context after every pause over 5 min.
    console.log('\nBy token type:');
    for (const [k, v] of Object.entries(t.byType)) console.log(`  ${k.padEnd(11)} $${v.toFixed(2).padStart(9)}  ${(100 * v / t.cost).toFixed(1).padStart(5)}%`);
    console.log(`  Cache-write spikes (>20k tokens mid-session): ${t.spikes}, $${t.spikeCost.toFixed(2)}` +
      (t.byType.cacheRead > t.byType.cacheWrite ? '. Cache reads dominate: cut turns.' : '. Writes dominate: look for prefix changes.'));
    for (const [k, v] of Object.entries(t.spikeCauses).sort((a, b) => b[1].cost - a[1].cost)) console.log(`    ${k.padEnd(28)} ${String(v.n).padStart(4)}  $${v.cost.toFixed(2)}`);
    if (t.subagentCost) console.log(`\nSubagents: $${t.subagentCost.toFixed(2)}, of which $${t.flagshipReadOnly.toFixed(2)} (${(100 * t.flagshipReadOnly / t.subagentCost).toFixed(0)}%) was a flagship model doing read-only work.`);
    const pct = t.gaps ? (100 * t.gaps5to60) / t.gaps : 0;
    console.log(`\nCache TTL: ${pct.toFixed(1)}% of gaps between calls are 5-60 min. ` +
      (pct > 2 ? 'Keep the 1-hour cache (pauses would expire a 5-minute one).' : 'Few pauses: promptCacheTtl "5m" is likely cheaper.'));
    console.log(`\nClaude Code versions: ${[...t.versions].join(', ') || 'unknown'}`);
  }
  if (t.unpriced.size) console.error(`warning: no price for models: ${[...t.unpriced].join(', ')} (excluded from cost)`);
  if (t.unknown.size) console.error(`warning: unknown record types (schema drift?): ${[...t.unknown].join(', ')}`);
}
