#!/usr/bin/env node
// State capsule: lets you /clear often without losing the thread.
//   capsule.js record  (PostToolUse on Edit|Write|MultiEdit|NotebookEdit|Bash): log touched files and commands
//   capsule.js inject  (SessionStart): hand the notes + activity back to the agent after /clear, compaction or resume
// Files live in <project>/.bonsai/: notes.md (written by the agent: decisions, ruled out, next steps)
// and activity.json (written by this hook). The folder ignores itself in git.
import { on, knob } from '../mode.js';
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

export const MAX_FILES = 30, MAX_CMDS = 10, MAX_NOTES = 6000;

function dir(cwd) {
  const d = join(cwd, '.bonsai');
  if (!existsSync(d)) { mkdirSync(d, { recursive: true }); writeFileSync(join(d, '.gitignore'), '*\n'); }
  return d;
}

export function record(input) {
  const t = input.tool_input || {};
  const path = join(dir(input.cwd), 'activity.json');
  const a = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : { files: [], commands: [] };
  const push = (list, item, max) => { const i = list.indexOf(item); if (i >= 0) list.splice(i, 1); list.push(item); list.splice(0, list.length - max); };
  if (t.file_path || t.notebook_path) push(a.files, t.file_path || t.notebook_path, MAX_FILES);
  if (['Bash', 'PowerShell'].includes(input.tool_name) && t.command) push(a.commands, t.command.slice(0, 200), MAX_CMDS);
  writeFileSync(path, JSON.stringify(a, null, 1));
}

export function inject(input) {
  const d = join(input.cwd, '.bonsai');
  const notesPath = join(d, 'notes.md'), actPath = join(d, 'activity.json');
  if (!existsSync(notesPath) && !existsSync(actPath)) return null;
  let notes = existsSync(notesPath) ? readFileSync(notesPath, 'utf8').trim() : '';
  if (notes.length > MAX_NOTES) notes = '...\n' + notes.slice(-MAX_NOTES); // newest notes matter most
  const a = existsSync(actPath) ? JSON.parse(readFileSync(actPath, 'utf8')) : { files: [], commands: [] };
  const parts = ['[bonsai capsule: state from earlier in this project. Trust the files over this summary if they differ.]'];
  if (notes) parts.push(`Notes (.bonsai/notes.md):\n${notes}`);
  if (a.files.length) parts.push(`Recently edited files:\n${a.files.map((f) => `- ${f}`).join('\n')}`);
  if (a.commands.length) parts.push(`Recent commands:\n${a.commands.map((c) => `- ${c}`).join('\n')}`);
  return { hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: parts.join('\n\n') } };
}

if (process.argv[1]?.replace(/\\/g, '/').endsWith('guard/capsule.js') && on('passive')) {
  try {
    const input = JSON.parse(readFileSync(0, 'utf8').replace(/^﻿/, ''));
    if (input.cwd) {
      if (process.argv[2] === 'record') {
        record(input);
        // A commit is a natural boundary: the work is saved, so a fresh context costs nothing.
        if (['Bash', 'PowerShell'].includes(input.tool_name) && /\bgit\s+commit\b/.test(input.tool_input?.command || '')) {
          process.stdout.write(JSON.stringify({ systemMessage:
            'bonsai: committed. If the next step is a new task, update .bonsai/notes.md and /clear: notes and recent edits come back.' }));
        }
      }
      if (process.argv[2] === 'inject') { const out = inject(input); if (out) process.stdout.write(JSON.stringify(out)); }
    }
  } catch { /* never break the session */ }
  process.exit(0);
}
