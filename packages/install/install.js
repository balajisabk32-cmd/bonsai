#!/usr/bin/env node
// bonsai install | uninstall: add or remove every Bonsai hook in ~/.claude/settings.json (all projects).
//   install --rules <project dir>  also appends the agent rules (AGENTS.md) to that project's CLAUDE.md
// Idempotent: entries are found by this repo's path, replaced on install, removed on uninstall.
// The previous settings are kept in settings.json.bonsai-backup.
import { readFileSync, writeFileSync, existsSync, copyFileSync, mkdirSync, rmSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..').replace(/\\/g, '/');
const cmd = (file, arg = '') => `node "${ROOT}/packages/${file}"${arg ? ` ${arg}` : ''}`;

export const HOOKS = {
  SessionStart: [{ hooks: [
    { type: 'command', command: cmd('guard/capsule.js', 'inject') },
    { type: 'command', command: cmd('guard/repomap.js') },
  ] }],
  UserPromptSubmit: [{ hooks: [{ type: 'command', command: cmd('guard/context-nudge.js') }] }],
  PreToolUse: [
    { matcher: 'Read', hooks: [{ type: 'command', command: cmd('guard/read-guard.js') }] },
    { matcher: 'Bash|PowerShell', hooks: [{ type: 'command', command: cmd('squeeze/autowrap.js') }] },
    { matcher: 'Grep|Glob', hooks: [{ type: 'command', command: cmd('guard/search-guard.js') }] },
    { matcher: 'Write', hooks: [{ type: 'command', command: cmd('guard/write-guard.js') }] },
    { matcher: 'mcp__.*__(computer|browser_batch)', hooks: [{ type: 'command', command: cmd('mcp-proxy/shot.js') }] },
  ],
  PostToolUse: [
    { matcher: 'Edit|Write|MultiEdit|NotebookEdit|Bash|PowerShell', hooks: [{ type: 'command', command: cmd('guard/capsule.js', 'record') }] },
    { matcher: 'mcp__.*', hooks: [{ type: 'command', command: cmd('mcp-proxy/hook.js') }] },
    { matcher: '.*', hooks: [{ type: 'command', command: cmd('guard/batch-nudge.js') }] },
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
  const band = { type: 'command', command: cmd('guard/band.js') };
  const ourBand = s.statusLine?.command?.includes(`${ROOT}/packages/`);
  if (install && (!s.statusLine || ourBand)) s.statusLine = band; // never replace the user's own status line
  else if (!install && ourBand) delete s.statusLine;
  return s;
}

export function addRules(projectDir) {
  const target = join(projectDir, 'CLAUDE.md');
  const rules = readFileSync(join(ROOT, 'AGENTS.md'), 'utf8').replaceAll('<bonsai>', ROOT);
  const current = existsSync(target) ? readFileSync(target, 'utf8') : '';
  const start = current.indexOf('# Token rules (Bonsai)');
  // Already there: replace that block with the current rules (they are always the file's last section).
  const before = (start >= 0 ? current.slice(0, start) : current).trimEnd();
  const next = before ? `${before}\n\n${rules}` : rules;
  if (next === current) return false;
  writeFileSync(target, next);
  return true;
}

// Plugin hooks: the same HOOKS table, with paths relative to the plugin root. `install.js plugin` rewrites the file.
export const pluginHooks = () => JSON.stringify({ hooks: HOOKS }, null, 2).replaceAll(ROOT, '${CLAUDE_PLUGIN_ROOT}') + '\n';

// Per-project effort: lower thinking for projects that only get routine tasks. Writes <dir>/.claude/settings.json.
export function setEffort(projectDir, level) {
  const LEVELS = ['low', 'medium', 'high', 'xhigh'];
  if (!LEVELS.includes(level)) throw new Error(`effort must be one of ${LEVELS.join(', ')}`);
  const path = join(projectDir, '.claude', 'settings.json');
  const s = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : {};
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify({ ...s, effortLevel: level }, null, 2) + '\n');
  return path;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const [action, flag, dir] = process.argv.slice(2);
  if (action === 'plugin') {
    mkdirSync(join(ROOT, 'hooks'), { recursive: true });
    writeFileSync(join(ROOT, 'hooks', 'hooks.json'), pluginHooks()); console.log('wrote hooks/hooks.json'); process.exit(0);
  }
  if (action === 'mode') {
    const { mode, setMode, MODES } = await import('../mode.js');
    if (flag) setMode(flag);
    console.log(`bonsai mode: ${mode()} (${MODES.join(' | ')})`); process.exit(0);
  }
  if (action === 'effort') { console.log(`effortLevel "${flag}" set in ${setEffort(resolve(dir || '.'), flag)}`); process.exit(0); }
  if (!['install', 'uninstall'].includes(action)) { console.error('usage: bonsai install [--rules <project dir>] | bonsai uninstall'); process.exit(2); }
  const path = join(homedir(), '.claude', 'settings.json');
  const before = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : {};
  if (existsSync(path)) copyFileSync(path, `${path}.bonsai-backup`);
  writeFileSync(path, JSON.stringify(apply(before, action === 'install'), null, 2) + '\n');
  console.log(`${action === 'install' ? 'installed' : 'removed'} Bonsai hooks in ${path} (backup: settings.json.bonsai-backup)`);
  const command = join(homedir(), '.claude', 'commands', 'bonsai.md');
  if (action === 'install') {
    mkdirSync(dirname(command), { recursive: true });
    writeFileSync(command, `---\ndescription: Set Bonsai mode (rest | watch | prune | shape), or show it\nargument-hint: [rest|watch|prune|shape]\n---\n` +
      `Run \`node "${ROOT}/packages/install/install.js" mode $ARGUMENTS\` and report its one-line output. Nothing else.\n`);
  } else if (existsSync(command)) rmSync(command);
  if (action === 'install' && flag === '--rules' && dir) {
    console.log(addRules(resolve(dir)) ? `added rules to ${join(resolve(dir), 'CLAUDE.md')}` : 'rules already present');
  }
  console.log('Takes effect in new sessions.');
}
