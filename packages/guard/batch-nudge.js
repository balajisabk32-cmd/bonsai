#!/usr/bin/env node
// PostToolUse hook: every API call re-sends the whole context, so a chain of one-tool turns (Read, Read, Read...)
// costs a full context per step. After STREAK such turns in a row, tell the agent once to batch independent calls.
import { on, knob } from '../mode.js';
import { readFileSync, existsSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const STREAK = knob('BONSAI_BATCH_STREAK', 4, 3);

// Trailing run of assistant API calls that each made exactly one tool call, back to the last user prompt.
export function singleToolStreak(lines) {
  const calls = new Map(); // message id -> tool_use count, newest first
  for (let i = lines.length - 1; i >= 0; i--) {
    let r; try { r = JSON.parse(lines[i]); } catch { continue; }
    if (r.type === 'user' && typeof r.message?.content === 'string') break; // a typed prompt starts a new task
    if (r.type !== 'assistant' || !r.message?.id) continue;
    const n = (r.message.content || []).filter((b) => b.type === 'tool_use').length;
    calls.set(r.message.id, (calls.get(r.message.id) || 0) + n);
  }
  let streak = 0;
  for (const n of calls.values()) { if (n !== 1) break; streak++; }
  return streak;
}

if (process.argv[1]?.replace(/\\/g, '/').endsWith('guard/batch-nudge.js') && on('passive')) {
  try {
    const { transcript_path, session_id } = JSON.parse(readFileSync(0, 'utf8').replace(/^﻿/, ''));
    const streak = existsSync(transcript_path) ? singleToolStreak(readFileSync(transcript_path, 'utf8').split('\n')) : 0;
    const mark = join(tmpdir(), `bonsai-batch-${session_id}`);
    if (streak >= STREAK && !existsSync(mark)) {
      writeFileSync(mark, ''); // once per session: a nudge every few turns would itself cost tokens
      process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext:
        `bonsai: the last ${streak} turns each made one tool call, and every turn re-sends the whole context. ` +
        `Decide what you need next and request independent reads, searches and commands together in one turn.` } }));
    }
  } catch { /* never block the agent */ }
  process.exit(0);
}
