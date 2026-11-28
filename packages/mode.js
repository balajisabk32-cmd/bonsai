// Bonsai mode, read by every hook. Set with `bonsai mode <name>` or /bonsai; BONSAI_MODE overrides for one shell.
//   rest   every hook passes everything through
//   watch  passive only: squeezer, telemetry, capsule, repeat refs; never refuses a read, write or search
//   prune  the defaults (no config file means prune)
//   shape  tighter thresholds
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, dirname } from 'node:path';

export const MODES = ['rest', 'watch', 'prune', 'shape'];
export const CONFIG = join(homedir(), '.config', 'bonsai', 'config.json');

export function mode() {
  if (MODES.includes(process.env.BONSAI_MODE)) return process.env.BONSAI_MODE;
  try { const m = JSON.parse(readFileSync(CONFIG, 'utf8')).mode; if (MODES.includes(m)) return m; } catch { /* no config */ }
  return 'prune';
}

export function setMode(m) {
  if (!MODES.includes(m)) throw new Error(`mode must be one of ${MODES.join(', ')}`);
  mkdirSync(dirname(CONFIG), { recursive: true });
  writeFileSync(CONFIG, JSON.stringify({ mode: m }, null, 2) + '\n');
}

// Does a hook of this kind run? 'block' hooks can refuse a tool call; 'passive' ones only shrink or record.
export const on = (kind, m = mode()) => m !== 'rest' && !(kind === 'block' && m === 'watch');

// Threshold: an explicit env var wins, else the shape value in shape mode, else the default.
export const knob = (env, prune, shape = prune) => Number(process.env[env] || (mode() === 'shape' ? shape : prune));
