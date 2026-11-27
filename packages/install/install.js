#!/usr/bin/env node
// bonsai install | uninstall: add or remove every Bonsai hook in ~/.claude/settings.json (all projects).
//   install --rules <project dir>  also appends the agent rules (AGENTS.md) to that project's CLAUDE.md
// Idempotent: entries are found by this repo's path, replaced on install, removed on uninstall.
// The previous settings are kept in settings.json.bonsai-backup.
import { readFileSync, writeFileSync, existsSync, copyFileSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..').replace(/\\/g, '/');
const cmd = (file, arg = '') => `node "${ROOT}/packages/${file}"${arg ? ` ${arg}` : ''}`;

export const HOOKS = {
  SessionStart: [{ hooks: [{ type: 'command', command: cmd('guard/capsule.js', 'inject') }] }],
  UserPromptSubmit: [{ hooks: [{ type: 'command', command: cmd('guard/context-nudge.js') }] }],
  PreToolUse: [
    { matcher: 'Read', hooks: [{ type: 'command', command: cmd('guard/read-guard.js') }] },
    { matcher: 'Bash', hooks: [{ type: 'command', command: cmd('squeeze/autowrap.js') }] },
    { matcher: 'mcp__.*__(computer|browser_batch)', hooks: [{ type: 'command', command: cmd('mcp-proxy/shot.js') }] },
  ],
  PostToolUse: [
    { matcher: 'Edit|Write|MultiEdit|NotebookEdit|Bash', hooks: [{ type: 'command', command: cmd('guard/capsule.js', 'record') }] },
    { matcher: 'mcp__.*', hooks: [{ type: 'command', command: cmd('mcp-proxy/hook.js') }] },
  ],
};

const ours = (entry) => entry.hooks?.some((h) => h.command?.includes(`${ROOT}/packages/`));

// Pure: settings in, settings out. Other hooks the user has are never touched.
export function apply(settings, install) {
  const s = structuredClone(settings);
  s.hooks ??= {};
  for (const event of new Set([...Object.keys(s.hooks), ...Object.keys(HOOKS)])) {
    const kept = (s.hooks[event] || []).filter((e) => !ours(e));
    const next = install ? [...kept, ...(HOOKS[event] || [])] : kept;
    if (next.length) s.hooks[event] = next; else delete s.hooks[event];
  }
  if (!Object.keys(s.hooks).length) delete s.hooks;
  return s;
}

export function addRules(projectDir) {
  const target = join(projectDir, 'CLAUDE.md');
  const rules = readFileSync(join(ROOT, 'AGENTS.md'), 'utf8').replaceAll('<bonsai>', ROOT);
  const current = existsSync(target) ? readFileSync(target, 'utf8') : '';
  if (current.includes('# Token rules (Bonsai)')) return false;
  writeFileSync(target, `${current}${current && !current.endsWith('\n') ? '\n' : ''}\n${rules}`);
  return true;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const [action, flag, dir] = process.argv.slice(2);
  if (!['install', 'uninstall'].includes(action)) { console.error('usage: bonsai install [--rules <project dir>] | bonsai uninstall'); process.exit(2); }
  const path = join(homedir(), '.claude', 'settings.json');
  const before = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : {};
  if (existsSync(path)) copyFileSync(path, `${path}.bonsai-backup`);
  writeFileSync(path, JSON.stringify(apply(before, action === 'install'), null, 2) + '\n');
  console.log(`${action === 'install' ? 'installed' : 'removed'} Bonsai hooks in ${path} (backup: settings.json.bonsai-backup)`);
  if (action === 'install' && flag === '--rules' && dir) {
    console.log(addRules(resolve(dir)) ? `added rules to ${join(resolve(dir), 'CLAUDE.md')}` : 'rules already present');
  }
  console.log('Takes effect in new sessions.');
}
