#!/usr/bin/env node
// PreToolUse hook on Bash: run noisy commands (tests, builds, linters, installs, dependency trees, git log/diff)
// through bonsai-run automatically, so the agent does not have to remember. The command is passed base64-encoded
// and runs in the same shell, with the same exit code. No permissionDecision is returned: Claude Code's normal
// permission check still applies (to the wrapped command).
import { on, knob } from '../mode.js';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const RUN = join(dirname(fileURLToPath(import.meta.url)), 'run.js').replace(/\\/g, '/');
const NOISY = new RegExp([
  '\\b(npm|pnpm|yarn|bun)\\s+(test|t|ls|install|i|ci|add|run\\s+(test|build|lint|typecheck|check)\\b)',
  '\\b(npx\\s+)?(jest|vitest|mocha|pytest|tsc|eslint|prettier\\s+--check|next\\s+build|vite\\s+build)\\b',
  '\\b(cargo|go)\\s+(test|build|check|clippy)\\b', '\\b(mvn|gradle|gradlew|make|dotnet\\s+(build|test))\\b',
  '\\bpip\\s+install\\b', '\\bgit\\s+(log|diff)\\b(?!.*(-n\\s*\\d|-\\d+\\b|--oneline))', // already-short git output is left alone
].join('|'));
// Never wrap: already wrapped, interactive or long-running servers/watchers.
const SKIP = /squeeze\/run\.js|\b(dev|start|serve|watch)\b|--watch|\s-w\b/;

export function wrap(command, tool = 'Bash') {
  if (!command || !NOISY.test(command) || SKIP.test(command)) return null;
  return `node "${RUN}" --b64 ${Buffer.from(command, 'utf8').toString('base64')}${tool === 'PowerShell' ? ' --ps' : ''}`;
}

if (process.argv[1]?.replace(/\\/g, '/').endsWith('squeeze/autowrap.js') && on('passive')) {
  try {
    const { tool_name, tool_input } = JSON.parse(readFileSync(0, 'utf8').replace(/^﻿/, ''));
    const command = ['Bash', 'PowerShell'].includes(tool_name) ? wrap(tool_input?.command, tool_name) : null;
    if (command) process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', updatedInput: { ...tool_input, command } } }));
  } catch { /* never block a command */ }
  process.exit(0);
}
