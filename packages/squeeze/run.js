#!/usr/bin/env node
// bonsai run -- <command>: run it, print a squeezed result, keep the exit code, save the full log.
// Agent-agnostic: any coding agent that runs shell commands can use it.
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { createHash } from 'node:crypto';
import { squeeze } from './squeeze.js';
import { repeatRef } from './seen.js';

const args = process.argv.slice(2);
// --b64: the command arrives encoded (from the auto-wrap hook), so its pipes, quotes and && stay intact.
const cmd = args[0] === '--b64' ? Buffer.from(args[1] || '', 'base64').toString('utf8')
  : (args[0] === '--' ? args.slice(1) : args).join(' ');
if (!cmd) { console.error('usage: bonsai-run -- <command>'); process.exit(2); }

// Run in the caller's shell (e.g. Git Bash on Windows) so the command means what the agent wrote.
const opts = { encoding: 'utf8', maxBuffer: 512 * 1024 * 1024 };
let r;
if (args.includes('--ps')) {
  // From the PowerShell tool: run in Windows PowerShell, passed as -EncodedCommand so nothing gets re-quoted.
  // Exit code: the last native command's code, or 1 if the last cmdlet failed.
  // No progress records: piped, PowerShell 5.1 emits them as CLIXML noise.
  const ps = `$ProgressPreference = 'SilentlyContinue'\n$global:LASTEXITCODE = 0\n${cmd}\nif (-not $?) { if ($LASTEXITCODE) { exit $LASTEXITCODE } else { exit 1 } }\nexit $LASTEXITCODE`;
  r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(ps, 'utf16le').toString('base64')], opts);
} else {
  const shell = process.env.SHELL;
  // POSIX shells: merge stderr into stdout at the source so errors stay in the order they were printed.
  const script = shell && /(ba|z|)sh(\.exe)?$/i.test(shell) ? `{ ${cmd}\n} 2>&1` : cmd;
  r = spawnSync(script, { ...opts, shell: shell || true });
}
const raw = (r.stdout || '') + (r.stderr ? `\n${r.stderr}` : '') + (r.error ? `\n${r.error.message}` : '');
const code = r.status ?? 1;
const s = squeeze(raw, { budget: Number(process.env.BONSAI_RUN_BUDGET || 120) });

let file = null;
if (s.kept < s.total) {
  // Full log on disk, owner-only, outside the repo: the agent can read exact lines when the summary is not enough.
  const dir = join(process.env.LOCALAPPDATA || join(homedir(), '.cache'), 'bonsai', 'logs');
  mkdirSync(dir, { recursive: true });
  file = join(dir, `${Date.now()}-${createHash('sha256').update(cmd).digest('hex').slice(0, 8)}.log`);
  writeFileSync(file, raw, { mode: 0o600 });
}
// Scope = command + working dir: the same output from the same command in the same place is a repeat.
const ref = repeatRef(`run|${process.cwd()}|${cmd}`, raw, file);
const body = ref ?? (file ? `${s.text}\n[bonsai: shortened from ${raw.length} chars; full log: ${file}]` : s.text);
process.stdout.write(`${body}\n[exit ${code}]\n`);
process.exit(code);
