#!/usr/bin/env node
// UserPromptSubmit hook: every call re-sends the whole conversation. When it has grown past BONSAI_CONTEXT_WARN tokens,
// tell the user (once per 50k growth) that a fresh session (/clear) for a new task is cheaper. Never blocks the prompt.
import { on, knob } from '../mode.js';
import { readFileSync, existsSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// 60k, not 120k: the capsule makes /clear cheap, and every turn past this point re-sends the whole history.
export const WARN = knob('BONSAI_CONTEXT_WARN', 60000, 40000);

// Time of the last API call, to spot an expired cache.
export function lastCallTime(lines) {
  for (let i = lines.length - 1; i >= 0; i--) {
    if (!lines[i].includes('"usage"')) continue;
    try { const r = JSON.parse(lines[i]); if (r.message?.usage && r.timestamp) return Date.parse(r.timestamp); } catch { /* partial line */ }
  }
  return null;
}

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

if (process.argv[1]?.replace(/\\/g, '/').endsWith('guard/context-nudge.js') && on('passive')) {
  try {
    const { transcript_path, session_id } = JSON.parse(readFileSync(0, 'utf8').replace(/^﻿/, ''));
    const lines = existsSync(transcript_path) ? readFileSync(transcript_path, 'utf8').split('\n') : [];
    const tokens = lastContextTokens(lines);
    // After an hour idle the cache has expired: this message would rewrite the whole history at the cache-write price.
    // Measured: 8 such rebuilds were ~$18 of $133 across all sessions.
    const idleMin = (Date.now() - (lastCallTime(lines) ?? Date.now())) / 6e4;
    if (idleMin > 60 && tokens > 20000) {
      process.stdout.write(JSON.stringify({ systemMessage:
        `bonsai: ${Math.round(idleMin)} min since the last reply, so the cache has expired and this message re-writes ` +
        `all ${Math.round(tokens / 1000)}k tokens of history. If you are starting something new, /clear is cheaper ` +
        `(notes and recent edits come back).` }));
      process.exit(0);
    }
    const step = Math.floor(tokens / 50000);
    const mark = join(tmpdir(), `bonsai-nudge-${session_id}`);
    const last = existsSync(mark) ? Number(readFileSync(mark, 'utf8')) : -1;
    if (tokens >= WARN && step > last) {
      writeFileSync(mark, String(step));
      // Also tell the model: users ignored the banner (220k average context), so the agent prepares the rotation itself.
      process.stdout.write(JSON.stringify({ systemMessage:
        `bonsai: this conversation is ${Math.round(tokens / 1000)}k tokens and every message re-sends it. ` +
        `If this is a new task, /clear first (or start a new session). ` +
        `Notes in .bonsai/notes.md and recent edits are handed back after /clear.`,
      hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext:
        `bonsai: context is ${Math.round(tokens / 1000)}k tokens. While doing this request, bring .bonsai/notes.md up to date ` +
        `(decisions, open questions, next step; a few bullets). At a natural break, end your reply with one line asking the user to /clear.` } }));
    }
  } catch { /* never block the prompt */ }
  process.exit(0);
}
