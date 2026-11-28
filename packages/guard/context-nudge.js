#!/usr/bin/env node
// UserPromptSubmit hook: every call re-sends the whole conversation. When it has grown past BONSAI_CONTEXT_WARN tokens,
// tell the user (once per 50k growth) that a fresh session (/clear) for a new task is cheaper. Never blocks the prompt.
import { readFileSync, existsSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// 60k, not 120k: the capsule makes /clear cheap, and every turn past this point re-sends the whole history.
export const WARN = Number(process.env.BONSAI_CONTEXT_WARN || 60000);

// Context size of the last API call = everything the model read on it.
export function lastContextTokens(lines) {
  for (let i = lines.length - 1; i >= 0; i--) {
    if (!lines[i].includes('"usage"')) continue;
    try {
      const u = JSON.parse(lines[i]).message?.usage;
      if (u) return (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0);
    } catch { /* partial line */ }
  }
  return 0;
}

if (process.argv[1]?.replace(/\\/g, '/').endsWith('guard/context-nudge.js')) {
  try {
    const { transcript_path, session_id } = JSON.parse(readFileSync(0, 'utf8').replace(/^﻿/, ''));
    const tokens = existsSync(transcript_path) ? lastContextTokens(readFileSync(transcript_path, 'utf8').split('\n')) : 0;
    const step = Math.floor(tokens / 50000);
    const mark = join(tmpdir(), `bonsai-nudge-${session_id}`);
    const last = existsSync(mark) ? Number(readFileSync(mark, 'utf8')) : -1;
    if (tokens >= WARN && step > last) {
      writeFileSync(mark, String(step));
      process.stdout.write(JSON.stringify({ systemMessage:
        `bonsai: this conversation is ${Math.round(tokens / 1000)}k tokens and every message re-sends it. ` +
        `If this is a new task, /clear first (or start a new session). ` +
        `Notes in .bonsai/notes.md and recent edits are handed back after /clear.` }));
    }
  } catch { /* never block the prompt */ }
  process.exit(0);
}
