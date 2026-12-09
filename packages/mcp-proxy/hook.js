#!/usr/bin/env node
// PostToolUse hook for Claude Code: shrink text output of any MCP tool, including the desktop app's built-in ones
// (browser, etc.) that no proxy can wrap. Same rules as the proxy: minify JSON, squeeze logs, cap, full text on disk.
import { on, knob } from '../mode.js';
import { readFileSync, appendFileSync } from 'node:fs';
import { shrinkText } from './proxy.js';
import { repeatRef } from '../squeeze/seen.js';

// Same output from the same tool in the same session: a short reference instead of the whole thing.
export function repeatOutput(resp, tool, session) {
  const blocks = Array.isArray(resp) ? resp : Array.isArray(resp?.content) ? resp.content : null;
  if (!blocks || blocks.some((b) => b?.type !== 'text')) return null; // images: leave alone
  const ref = repeatRef(`mcp|${session}|${tool}`, blocks.map((b) => b.text).join('\n'), null);
  if (!ref) return null;
  const out = [{ type: 'text', text: ref }];
  return Array.isArray(resp) ? out : { ...resp, content: out };
}

// Returns the shrunk output in the shape it came in, or null when nothing changed.
export function shrinkOutput(resp, tool) {
  if (typeof resp === 'string') { const t = shrinkText(resp, tool); return t === resp ? null : t; }
  const blocks = Array.isArray(resp) ? resp : Array.isArray(resp?.content) ? resp.content : null;
  if (!blocks) return null;
  let changed = false;
  const out = blocks.map((b) => {
    if (b?.type !== 'text' || typeof b.text !== 'string') return b; // images pass through: quality first
    const text = shrinkText(b.text, tool);
    if (text !== b.text) changed = true;
    return { ...b, text };
  });
  if (!changed) return null;
  return Array.isArray(resp) ? out : { ...resp, content: out };
}

if (process.argv[1]?.replace(/\\/g, '/').endsWith('mcp-proxy/hook.js') && on('passive')) {
  try {
    const input = JSON.parse(readFileSync(0, 'utf8').replace(/^﻿/, ''));
    const log = process.argv[2] || process.env.BONSAI_HOOK_LOG; // debug only: what the hook received
    if (log) appendFileSync(log, JSON.stringify(input).slice(0, 4000) + '\n');
    const mcp = input.tool_name?.startsWith('mcp__');
    const updated = mcp ? (repeatOutput(input.tool_response, input.tool_name, input.session_id) ??
      shrinkOutput(input.tool_response, input.tool_name)) : null;
    if (updated) process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PostToolUse', updatedMCPToolOutput: updated } }));
  } catch { /* a broken hook must never break the tool call */ }
  process.exit(0);
}
