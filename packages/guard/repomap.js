#!/usr/bin/env node
// SessionStart hook: a short map of the project (folders with file counts, and the top-level definitions of the
// biggest source files), so the agent knows where things are without spending turns exploring.
// Only for git repos with enough files to be worth it; capped at ~MAX_CHARS.
import { on, knob } from '../mode.js';
import { execFileSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import { join, extname, dirname } from 'node:path';
import { outline } from './outline.js';

export const MAX_CHARS = Number(process.env.BONSAI_MAP_CHARS || 2400), MIN_FILES = 15, TOP_FILES = 8;
const SOURCE = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.py', '.go', '.rs', '.java', '.kt', '.cs', '.php', '.rb', '.swift', '.vue', '.svelte']);
const SKIP = /(^|\/)(node_modules|dist|build|out|\.next|vendor|coverage|__snapshots__)\//;

export function buildMap(files, readText) {
  const src = files.filter((f) => SOURCE.has(extname(f)) && !SKIP.test(f));
  if (files.length < MIN_FILES) return null;
  // Folders, two levels deep, with how many files each holds.
  const dirs = new Map();
  for (const f of files) {
    if (SKIP.test(f)) continue;
    const d = dirname(f).split('/').slice(0, 2).join('/');
    dirs.set(d, (dirs.get(d) || 0) + 1);
  }
  const lines = [`[bonsai repo map: ${files.length} tracked files. Use it to go straight to the right file.]`, 'Folders:'];
  for (const [d, n] of [...dirs].sort((a, b) => b[1] - a[1]).slice(0, 20)) lines.push(`  ${d === '.' ? '(root)' : d}/  ${n} files`);
  // Biggest source files and their top-level definitions: where most of the logic lives.
  const sized = src.map((f) => { const t = readText(f); return t == null ? null : { f, t }; }).filter(Boolean)
    .sort((a, b) => b.t.length - a.t.length).slice(0, TOP_FILES);
  if (sized.length) lines.push('Biggest source files:');
  for (const { f, t } of sized) {
    const o = outline(t);
    const top = o.defs.filter((d) => d.depth === 0).map((d) => d.sig.replace(/\s*[{(=].*$/, '').replace(/^export\s+(default\s+)?/, '')).slice(0, 8);
    lines.push(`  ${f} (${o.total} lines): ${top.join('; ') || 'no top-level definitions found'}`);
  }
  let map = lines.join('\n');
  if (map.length > MAX_CHARS) map = map.slice(0, MAX_CHARS) + '\n...';
  return map;
}

if (process.argv[1]?.replace(/\\/g, '/').endsWith('guard/repomap.js') && on('passive')) {
  try {
    const { cwd } = JSON.parse(readFileSync(0, 'utf8').replace(/^﻿/, ''));
    const files = execFileSync('git', ['ls-files'], { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] })
      .split('\n').filter(Boolean);
    const read = (f) => { try { const p = join(cwd, f); return statSync(p).size > 2e6 ? null : readFileSync(p, 'utf8'); } catch { return null; } };
    const map = buildMap(files, read);
    if (map) process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: map } }));
  } catch { /* not a git repo, or git missing: no map */ }
  process.exit(0);
}
