#!/usr/bin/env node
// PreToolUse hook on Grep and Glob. A search that would flood the context is denied once with a summary;
// asking for the same search again goes through (no dead ends).
//   Glob: more than MAX matches -> per-directory counts instead of the list.
//   Grep: head_limit 0 (unlimited) in content mode -> asked to narrow or cap it.
import { on, knob } from '../mode.js';
import { readFileSync, writeFileSync, existsSync, globSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { createHash } from 'node:crypto';

export const MAX = knob('BONSAI_GLOB_MAX', 200, 100);

export function decideSearch(input, { stateDir = tmpdir() } = {}) {
  const t = input.tool_input || {};
  let reason = null;
  if (input.tool_name === 'Glob' && t.pattern) {
    const cwd = t.path || input.cwd || process.cwd();
    let files;
    try { files = globSync(t.pattern, { cwd, exclude: (f) => /(^|[\\/])(node_modules|\.git)$/.test(f) }); } catch { return null; }
    if (files.length <= MAX) return null;
    const dirs = {};
    for (const f of files) { const d = dirname(f).replace(/\\/g, '/'); dirs[d] = (dirs[d] || 0) + 1; }
    const top = Object.entries(dirs).sort((a, b) => b[1] - a[1]).slice(0, 15).map(([d, n]) => `  ${d}/  ${n}`).join('\n');
    reason = `bonsai: Glob "${t.pattern}" matches ${files.length} files. Per folder (top 15):\n${top}\n` +
      `Narrow the pattern or path. If you truly need the full list, request the same Glob again.`;
  } else if (input.tool_name === 'Grep' && t.head_limit === 0 && t.output_mode === 'content') {
    reason = `bonsai: Grep "${t.pattern}" with head_limit 0 returns every matching line. Use files_with_matches first, ` +
      `or set a head_limit. If you truly need all of it, request the same Grep again.`;
  }
  if (!reason) return null;
  const key = createHash('sha256').update(`${input.session_id}|${input.tool_name}|${JSON.stringify(t)}`).digest('hex').slice(0, 16);
  const mark = join(stateDir, `bonsai-search-${key}`);
  if (existsSync(mark)) return null;
  writeFileSync(mark, '');
  return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason } };
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/').split('/').pop()) && on('block')) {
  try {
    const out = decideSearch(JSON.parse(readFileSync(0, 'utf8').replace(/^﻿/, '')));
    if (out) process.stdout.write(JSON.stringify(out));
  } catch { /* a broken hook must never block the agent */ }
  process.exit(0);
}
