#!/usr/bin/env node
// PreToolUse hook for Claude Code's built-in browser: screenshots without an explicit scale get BONSAI_SHOT_SCALE
// (default 0.5 = about a quarter of the image tokens). Click coordinates stay in the full-size frame, so actions are unaffected.
// An explicit scale from the agent always wins.
import { on, knob } from '../mode.js';
import { readFileSync } from 'node:fs';

// 0.49, not 0.5: agents pick round scales themselves, so this value marks Bonsai's screenshots for `bonsai gain`.
export const SCALE = Number(process.env.BONSAI_SHOT_SCALE || 0.49);
// zoom stays full scale: it is how the agent reads small text in a region.
const isShot = (a) => a && a.action === 'screenshot' && a.scale == null;

// Returns the new tool input, or null when nothing changes.
export function scaleShots(tool, input) {
  if (/__computer$/.test(tool) && isShot(input)) return { ...input, scale: SCALE };
  if (/__browser_batch$/.test(tool) && Array.isArray(input?.actions)) {
    let changed = false;
    const actions = input.actions.map((a) => {
      if (a?.name === 'computer' && isShot(a.input)) { changed = true; return { ...a, input: { ...a.input, scale: SCALE } }; }
      return a;
    });
    return changed ? { ...input, actions } : null;
  }
  return null;
}

if (process.argv[1]?.replace(/\\/g, '/').endsWith('mcp-proxy/shot.js') && on('passive')) {
  try {
    const { tool_name, tool_input } = JSON.parse(readFileSync(0, 'utf8').replace(/^﻿/, ''));
    const updated = scaleShots(tool_name || '', tool_input);
    // No permissionDecision: the normal permission check still applies.
    if (updated) process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', updatedInput: updated } }));
  } catch { /* never block a tool call */ }
  process.exit(0);
}
