#!/usr/bin/env node
// bonsai-mcp -- <server command>: stdio MCP proxy. Passes everything through untouched, except tools/call results,
// whose text is minified (JSON), squeezed (logs) and capped; the full text goes to a log file the agent can read.
// Works with any MCP client (Claude Code, Codex, Cursor, Gemini CLI, ...).
import { on, knob } from '../mode.js';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { squeeze } from '../squeeze/squeeze.js';

export const MAX_CHARS = knob('BONSAI_MCP_MAX_CHARS', 8000, 4000); // ~2000 tokens

const logDir = () => join(process.env.LOCALAPPDATA || join(homedir(), '.cache'), 'bonsai', 'logs');

export function shrinkText(text, tag = 'mcp') {
  const table = tabulate(text);
  // Table rows are data, not log noise: never squeeze them, only cap by size below.
  const t = table ?? squeeze(minifyJson(text)).text;
  const lossy = table != null || t !== minifyJson(text); // a table drops JSON types: keep the original
  if (!lossy && t.length <= MAX_CHARS) return t;
  // Anything dropped must stay recoverable: save the original and say where.
  mkdirSync(logDir(), { recursive: true });
  const file = join(logDir(), `${Date.now()}-${tag.replace(/\W/g, '_')}.txt`);
  writeFileSync(file, text, { mode: 0o600 });
  const shown = t.length > MAX_CHARS ? t.slice(0, MAX_CHARS) : t;
  return `${shown}\n[bonsai: shortened from ${text.length} chars; full result: ${file}]`;
}

// Lists of same-shaped objects become header-first TSV: keys once instead of on every row.
// Applies to a top-level array, or to array-valued properties of a top-level object. Null when nothing qualifies.
export const MIN_ROWS = 5;
export function tabulate(text) {
  const end = Math.max(text.lastIndexOf('}'), text.lastIndexOf(']'));
  if (end < 0 || !/^\s*[[{]/.test(text)) return null;
  let v;
  try { v = JSON.parse(text.slice(0, end + 1)); } catch { return null; }
  const tail = text.slice(end + 1);
  const cell = (x) => (x === null || typeof x !== 'object') && !/[\t\n]/.test(String(x ?? '')) ? String(x ?? '') : JSON.stringify(x);
  const tsv = (rows) => {
    if (!Array.isArray(rows) || rows.length < MIN_ROWS || !rows.every((r) => r && typeof r === 'object' && !Array.isArray(r))) return null;
    const keys = [...new Set(rows.flatMap(Object.keys))];
    if (keys.length > 20) return null; // ragged or wide objects read better as JSON
    return [keys.join('\t'), ...rows.map((r) => keys.map((k) => (k in r ? cell(r[k]) : '')).join('\t'))].join('\n');
  };
  const top = tsv(v);
  if (top) return `[table: ${v.length} rows]\n${top}${tail}`;
  if (Array.isArray(v) || typeof v !== 'object' || v === null) return null;
  let any = false;
  const parts = Object.entries(v).map(([k, val]) => {
    const t = tsv(val);
    if (t) { any = true; return `${k} [table: ${val.length} rows]\n${t}`; }
    return `${k}: ${JSON.stringify(val)}`;
  });
  return any ? parts.join('\n') + tail : null;
}

// Lossless: drop pretty-print whitespace from JSON, also when a tool appends a note after it ("{...}\n\n(note)").
export function minifyJson(text) {
  const end = Math.max(text.lastIndexOf('}'), text.lastIndexOf(']'));
  if (end < 0 || !/^\s*[[{]/.test(text)) return text;
  try { return JSON.stringify(JSON.parse(text.slice(0, end + 1))) + text.slice(end + 1); } catch { return text; }
}

// shortcut: only text content is shrunk; structuredContent and images pass through. Extend if those prove large.
export function shrinkResult(msg, tool) {
  for (const c of msg.result?.content || []) if (c.type === 'text' && typeof c.text === 'string') c.text = shrinkText(c.text, tool);
  return msg;
}

// tools/list is re-sent every turn: keep names, types and structure, cut prose to its first sentence, drop examples.
// allow/deny (tool names) are opt-in; nothing is dropped by default.
const firstSentence = (s, max) => { const t = s.split(/(?<=[.!?])\s|\n\n/)[0].trim(); return t.length > max ? t.slice(0, max - 1) + '…' : t; };
export function trimSchema(node) {
  if (Array.isArray(node)) return node.map(trimSchema);
  if (!node || typeof node !== 'object') return node;
  const out = {};
  for (const [k, v] of Object.entries(node)) {
    if (k === 'examples' || k === 'example') continue;
    out[k] = k === 'description' && typeof v === 'string' ? firstSentence(v, 120) : trimSchema(v);
  }
  return out;
}
export function trimTools(msg, { allow, deny } = {}) {
  if (!Array.isArray(msg.result?.tools)) return msg;
  msg.result.tools = msg.result.tools
    .filter((t) => (!allow || allow.includes(t.name)) && !deny?.includes(t.name))
    .map((t) => ({ ...t, description: typeof t.description === 'string' ? firstSentence(t.description, 300) : t.description,
      ...(t.inputSchema && { inputSchema: trimSchema(t.inputSchema) }) }));
  return msg;
}

if (process.argv[1]?.replace(/\\/g, '/').endsWith('mcp-proxy/proxy.js')) {
  let args = process.argv.slice(2);
  const filter = {};
  while (args[0] === '--allow' || args[0] === '--deny') { filter[args[0].slice(2)] = args[1].split(','); args = args.slice(2); }
  const [cmd, ...rest] = args[0] === '--' ? args.slice(1) : args;
  if (!cmd) { console.error('usage: bonsai-mcp [--allow a,b] [--deny c] -- <mcp server command> [args]'); process.exit(2); }
  const lists = new Set(); // request ids of tools/list
  const child = spawn(cmd, rest, { stdio: ['pipe', 'pipe', 'inherit'], shell: process.platform === 'win32' });
  const pending = new Map(); // request id -> tool name, for tools/call only

  createInterface({ input: process.stdin }).on('line', (line) => {
    try {
      const m = JSON.parse(line);
      if (m.method === 'tools/call' && m.id != null) pending.set(m.id, m.params?.name || 'tool');
      if (m.method === 'tools/list' && m.id != null) lists.add(m.id);
    } catch { /* not ours to judge: forward as is */ }
    child.stdin.write(line + '\n');
  });
  process.stdin.on('end', () => child.stdin.end());

  createInterface({ input: child.stdout }).on('line', (line) => {
    let out = line;
    try {
      const m = JSON.parse(line);
      if (m.id != null && pending.has(m.id)) {
        const tool = pending.get(m.id);
        pending.delete(m.id);
        if (m.result) out = JSON.stringify(shrinkResult(m, tool));
      } else if (m.id != null && lists.delete(m.id) && on('passive')) out = JSON.stringify(trimTools(m, filter));
    } catch { /* forward unparseable lines untouched */ }
    process.stdout.write(out + '\n');
  });
  child.on('exit', (code) => process.exit(code ?? 1));
}
