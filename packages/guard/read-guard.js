#!/usr/bin/env node
// PreToolUse hook on Read. A full read of a big file is denied once and the agent gets the file's outline instead,
// so it can read only the ranges it needs. Asking for the same full read again is allowed (no dead ends).
import { readFileSync, writeFileSync, existsSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { outline, formatOutline } from './outline.js';

export const MAX_LINES = Number(process.env.BONSAI_READ_MAX_LINES || 300);
const MAX_BYTES = 5e6; // never slurp huge or binary-ish files in a hook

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
  // One-shot per session+file: the second full-read request goes through.
  const mark = join(stateDir, `bonsai-guard-${key}`);
  if (!big || existsSync(mark)) { writeFileSync(seen, hash); return null; }
  writeFileSync(mark, '');

  return {
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
      permissionDecisionReason:
        `bonsai: ${t.file_path} is large (${text.length} chars). Outline below. Read only what you need with offset/limit ` +
        `(e.g. offset=<start line>, limit=<end-start+1>). If you truly need the whole file, request the same full Read again.\n\n` +
        formatOutline(o),
    },
  };
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/').split('/').pop())) {
  try {
    const out = decide(JSON.parse(readFileSync(0, 'utf8').replace(/^﻿/, '')));
    if (out) process.stdout.write(JSON.stringify(out));
  } catch { /* a broken hook must never block the agent */ }
  process.exit(0);
}
