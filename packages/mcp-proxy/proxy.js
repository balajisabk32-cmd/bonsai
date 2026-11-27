#!/usr/bin/env node
// bonsai-mcp -- <server command>: stdio MCP proxy. Passes everything through untouched, except tools/call results,
// whose text is minified (JSON), squeezed (logs) and capped; the full text goes to a log file the agent can read.
// Works with any MCP client (Claude Code, Codex, Cursor, Gemini CLI, ...).
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { squeeze } from '../squeeze/squeeze.js';

export const MAX_CHARS = Number(process.env.BONSAI_MCP_MAX_CHARS || 8000); // ~2000 tokens

const logDir = () => join(process.env.LOCALAPPDATA || join(homedir(), '.cache'), 'bonsai', 'logs');

export function shrinkText(text, tag = 'mcp') {
  let t = text;
  try { t = JSON.stringify(JSON.parse(text)); } catch { /* not JSON: keep as is */ } // lossless: pretty-print whitespace
  t = squeeze(t).text;
  if (t.length <= MAX_CHARS) return t;
  mkdirSync(logDir(), { recursive: true });
  const file = join(logDir(), `${Date.now()}-${tag.replace(/\W/g, '_')}.txt`);
  writeFileSync(file, text, { mode: 0o600 });
  return `${t.slice(0, MAX_CHARS)}\n[bonsai: showed ${MAX_CHARS} of ${t.length} chars; full result: ${file}]`;
}

// shortcut: only text content is shrunk; structuredContent and images pass through. Extend if those prove large.
export function shrinkResult(msg, tool) {
  for (const c of msg.result?.content || []) if (c.type === 'text' && typeof c.text === 'string') c.text = shrinkText(c.text, tool);
  return msg;
}

if (process.argv[1]?.replace(/\\/g, '/').endsWith('mcp-proxy/proxy.js')) {
  const args = process.argv.slice(2);
  const [cmd, ...rest] = args[0] === '--' ? args.slice(1) : args;
  if (!cmd) { console.error('usage: bonsai-mcp -- <mcp server command> [args]'); process.exit(2); }
  const child = spawn(cmd, rest, { stdio: ['pipe', 'pipe', 'inherit'], shell: process.platform === 'win32' });
  const pending = new Map(); // request id -> tool name, for tools/call only

  createInterface({ input: process.stdin }).on('line', (line) => {
    try {
      const m = JSON.parse(line);
      if (m.method === 'tools/call' && m.id != null) pending.set(m.id, m.params?.name || 'tool');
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
      }
    } catch { /* forward unparseable lines untouched */ }
    process.stdout.write(out + '\n');
  });
  child.on('exit', (code) => process.exit(code ?? 1));
}
