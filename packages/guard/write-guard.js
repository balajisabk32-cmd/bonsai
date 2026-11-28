#!/usr/bin/env node
// PreToolUse hook on Write: rewriting a whole existing file regenerates every line as output, the most expensive
// token. The first full overwrite of an existing file over MAX_LINES is denied with a pointer to Edit; asking again
// goes through (real rewrites stay possible).
import { on, knob } from '../mode.js';
import { readFileSync, existsSync, writeFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';

export const MAX_LINES = knob('BONSAI_WRITE_MAX_LINES', 100, 60);

export function decideWrite(input, { stateDir = tmpdir() } = {}) {
  const p = input.tool_input?.file_path;
  if (input.tool_name !== 'Write' || !p || !existsSync(p) || statSync(p).size > 5e6) return null;
  const lines = readFileSync(p, 'utf8').split('\n').length;
  if (lines <= MAX_LINES) return null;
  const mark = join(stateDir, `bonsai-write-${createHash('sha256').update(`${input.session_id}|${p}`).digest('hex').slice(0, 16)}`);
  if (existsSync(mark)) return null;
  writeFileSync(mark, '');
  return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason:
    `bonsai: ${p} already exists (${lines} lines). Rewriting it in full spends output tokens on every unchanged line. ` +
    `Use Edit for the parts that change. If a full rewrite is really needed, request the same Write again.` } };
}

if (process.argv[1]?.replace(/\\/g, '/').endsWith('guard/write-guard.js') && on('block')) {
  try {
    const out = decideWrite(JSON.parse(readFileSync(0, 'utf8').replace(/^﻿/, '')));
    if (out) process.stdout.write(JSON.stringify(out));
  } catch { /* never block a write because of a hook error */ }
  process.exit(0);
}
