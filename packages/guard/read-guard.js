#!/usr/bin/env node
// PreToolUse hook on Read. A full read of a big file is denied once and the agent gets the file's outline instead,
// so it can read only the ranges it needs. Asking for the same full read again is allowed (no dead ends).
import { on, knob } from '../mode.js';
import { readFileSync, writeFileSync, existsSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { outline, formatOutline } from './outline.js';

export const MAX_LINES = knob('BONSAI_READ_MAX_LINES', 300, 150);
const MAX_BYTES = 5e6; // never slurp huge or binary-ish files in a hook

// Files that are large but carry little a model can use: lockfiles, minified bundles, source maps, base64 blobs.
// Returns a one-line description of the file, or null.
export function lowSignal(path, text) {
  if (text.length < 20000) return null;
  const lines = text.split('\n').length;
  const kind = /(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|Cargo\.lock|poetry\.lock|composer\.lock)$/i.test(path) ? 'lockfile'
    : /\.min\.(js|css)$/i.test(path) ? 'minified bundle'
    : /\.map$/i.test(path) ? 'source map'
    : text.length / lines > 1000 ? 'very long lines (minified or generated)'
    : (text.match(/[A-Za-z0-9+/]{200,}={0,2}/g) || []).join('').length > text.length / 2 ? 'mostly base64 data'
    : /\.svg$/i.test(path) ? 'SVG image'
    : null;
  if (!kind) return null;
  let keys = '';
  try { const j = JSON.parse(text); if (j && typeof j === 'object' && !Array.isArray(j)) keys = `; top-level keys: ${Object.keys(j).slice(0, 15).join(', ')}`; } catch { /* not JSON */ }
  return `${kind}, ${lines} lines${keys}`;
}

// Words from the user's latest prompt, to point the agent at the lines of a big file that matter for this task.
const STOP = new Set('this that with from have what when where which there their they them then than will would should could into about make just also only some more like need want please file code read change update every does done'.split(' '));
export function taskTerms(transcriptPath) {
  if (!transcriptPath || !existsSync(transcriptPath)) return [];
  const lines = readFileSync(transcriptPath, 'utf8').split('\n');
  for (let i = lines.length - 1; i >= 0; i--) {
    if (!lines[i].includes('"type":"user"')) continue;
    let c; try { c = JSON.parse(lines[i]).message?.content; } catch { continue; }
    const text = typeof c === 'string' ? c : Array.isArray(c) ? c.filter((b) => b.type === 'text').map((b) => b.text).join(' ') : '';
    if (!text.trim() || text.startsWith('<')) continue; // tool results and hook/system injections are not the task
    return [...new Set(text.toLowerCase().match(/[a-z_][\w-]{3,}/g) || [])].filter((w) => !STOP.has(w)).slice(0, 20);
  }
  return [];
}

export function matchingLines(text, terms, max = 12) {
  if (!terms.length) return '';
  const hits = [];
  text.split('\n').forEach((l, i) => { if (hits.length < max && terms.some((t) => l.toLowerCase().includes(t))) hits.push(`${i + 1}: ${l.trim().slice(0, 120)}`); });
  return hits.length ? `\n\nLines matching your task (${terms.slice(0, 6).join(', ')}):\n${hits.join('\n')}` : '';
}

export function decide(input, { stateDir = tmpdir() } = {}) {
  const t = input.tool_input || {};
  if (input.tool_name !== 'Read' || !t.file_path || t.offset != null || t.limit != null) return null;
  if (!existsSync(t.file_path) || statSync(t.file_path).size > MAX_BYTES) return null;
  const text = readFileSync(t.file_path, 'utf8');
  if (text.includes('\u0000')) return null; // binary: let Read handle images/PDFs
  const key = createHash('sha256').update(`${input.session_id}|${t.file_path}`).digest('hex').slice(0, 16);
  const deny = (reason) => ({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason } });

  // Re-read of an unchanged file: deny once (it is already in context); a repeat request goes through,
  // e.g. after compaction dropped it.
  const hash = createHash('sha256').update(text).digest('hex');
  const seen = join(stateDir, `bonsai-read-${key}`);
  if (existsSync(seen) && readFileSync(seen, 'utf8') === hash) {
    writeFileSync(seen, ''); // next request passes
    return deny(`bonsai: ${t.file_path} is unchanged since you read it in full earlier in this session (${text.length} chars). ` +
      `Use that copy. If it is no longer in your context, request the same Read again.`);
  }

  const o = outline(text);
  const big = o.total > MAX_LINES && o.defs.length >= 2; // small or unstructured: outline would not help
  const stub = lowSignal(t.file_path, text);
  // One-shot per session+file: the second full-read request goes through.
  const mark = join(stateDir, `bonsai-guard-${key}`);
  if ((!big && !stub) || existsSync(mark)) { writeFileSync(seen, hash); return null; }
  writeFileSync(mark, '');
  if (stub) {
    return deny(`bonsai: ${t.file_path} is low-signal (${text.length} chars): ${stub}. ` +
      `Search it for what you need (grep) or read a range. If you truly need all of it, request the same Read again.`);
  }

  return {
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
      permissionDecisionReason:
        `bonsai: ${t.file_path} is large (${text.length} chars). Outline below. Read only what you need with offset/limit ` +
        `(e.g. offset=<start line>, limit=<end-start+1>). If you truly need the whole file, request the same full Read again.\n\n` +
        formatOutline(o) + matchingLines(text, taskTerms(input.transcript_path)),
    },
  };
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/').split('/').pop()) && on('block')) {
  try {
    const out = decide(JSON.parse(readFileSync(0, 'utf8').replace(/^﻿/, '')));
    if (out) process.stdout.write(JSON.stringify(out));
  } catch { /* a broken hook must never block the agent */ }
  process.exit(0);
}
