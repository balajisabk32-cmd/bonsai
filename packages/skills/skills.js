#!/usr/bin/env node
// bonsai skills: every installed skill's name + description is sent on every API call. Find the ones never used,
// and park them (move, not delete) so sessions stop paying for them. `--restore` moves them all back.
//   bonsai-skills                      report
//   bonsai-skills --park [--keep a,b]  move unused skills to ~/.claude/skills-parked
//   bonsai-skills --restore            move everything back
import { readdirSync, readFileSync, statSync, existsSync, mkdirSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';

const HOME = join(homedir(), '.claude');
const SKILLS = join(HOME, 'skills'), PARKED = join(HOME, 'skills-parked'), PROJECTS = join(HOME, 'projects');

// Used = called through the Skill tool, or typed as a /command.
export function usedSkills(lines) {
  const used = new Map();
  const add = (n) => used.set(n, (used.get(n) || 0) + 1);
  for (const l of lines) {
    for (const m of l.matchAll(/"name":"Skill","input":\{"skill":"([^"]+)"/g)) add(m[1].split(':').pop());
    for (const m of l.matchAll(/<command-name>\/?([\w:.-]+)<\/command-name>/g)) add(m[1].split(':').pop());
  }
  return used;
}

// Context size of the first API call of a session.
export function firstContext(lines) {
  for (const l of lines) {
    if (!l.includes('"usage"')) continue;
    try { const u = JSON.parse(l).message?.usage; if (u) return (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0); } catch { /* partial line */ }
  }
  return 0;
}

function* jsonl(dir) {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) yield* jsonl(p); else if (n.endsWith('.jsonl')) yield p;
  }
}

// Skill dir -> the names it answers to (dir name and frontmatter name).
function installed(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((d) => statSync(join(dir, d)).isDirectory()).map((d) => {
    let name = d, size = 0;
    try {
      const md = readFileSync(join(dir, d, 'SKILL.md'), 'utf8');
      name = md.match(/^name:\s*["']?([^"'\n]+)/m)?.[1].trim() || d;
      size = (md.match(/^description:[\s\S]*?(?=\n\w+:|\n---)/m)?.[0] || '').length;
    } catch { /* no SKILL.md: still a dir the loader may scan */ }
    return { dir: d, names: [d, name], descChars: size };
  });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const args = process.argv.slice(2);
  if (args.includes('--restore')) {
    let n = 0;
    for (const d of existsSync(PARKED) ? readdirSync(PARKED) : []) {
      if (existsSync(join(SKILLS, d))) { console.error(`skip ${d}: already in skills`); continue; }
      renameSync(join(PARKED, d), join(SKILLS, d)); n++;
    }
    console.log(`restored ${n} skills`); process.exit(0);
  }
  const used = new Map(), starts = [];
  for (const f of existsSync(PROJECTS) ? jsonl(PROJECTS) : []) {
    const lines = readFileSync(f, 'utf8').split('\n');
    for (const [k, v] of usedSkills(lines)) used.set(k, (used.get(k) || 0) + v);
    const first = firstContext(lines);
    if (first) starts.push([statSync(f).mtimeMs, first]);
  }
  // Startup context = fixed overhead paid on every turn of a session (system prompt, tools, skills, memory, hooks).
  const recent = starts.sort((a, b) => b[0] - a[0]).slice(0, 20).map((s) => s[1]).sort((a, b) => a - b);
  if (recent.length) console.log(`startup context (median of last ${recent.length} sessions): ~${Math.round(recent[recent.length >> 1] / 1000)}k tokens on every call`);
  const keepArg = args[args.indexOf('--keep') + 1];
  const keep = new Set(args.includes('--keep') && keepArg ? keepArg.split(',').map((s) => s.trim()) : []);
  const all = installed(SKILLS);
  const isUsed = (s) => s.names.some((n) => used.has(n) || keep.has(n) || [...keep].some((k) => k.endsWith('*') && n.startsWith(k.slice(0, -1))));
  const unused = all.filter((s) => !isUsed(s));
  const chars = unused.reduce((a, s) => a + s.descChars, 0);
  console.log(`installed: ${all.length}  used or kept: ${all.length - unused.length}  unused: ${unused.length}`);
  console.log(`unused descriptions: ~${Math.round(chars / 4)} tokens sent on every API call (upper bound; long lists get truncated)`);
  // Memory files are sent on every call too. Flag big ones; rarely needed parts belong in docs read on demand.
  for (const f of [join(HOME, 'CLAUDE.md'), join(process.cwd(), 'CLAUDE.md'), join(process.cwd(), 'AGENTS.md')]) {
    if (!existsSync(f)) continue;
    const tokens = Math.round(readFileSync(f, 'utf8').length / 4);
    console.log(`${f}: ~${tokens} tokens on every call${tokens > 2000 ? '  <- big: move rarely needed sections to separate docs and link them' : ''}`);
  }
  console.log(`used: ${[...used].sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k}(${v})`).join(', ')}`);
  if (args.includes('--park')) {
    mkdirSync(PARKED, { recursive: true });
    for (const s of unused) renameSync(join(SKILLS, s.dir), join(PARKED, s.dir));
    console.log(`parked ${unused.length} skills in ${PARKED}. Undo: bonsai-skills --restore`);
  }
}
