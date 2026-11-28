#!/usr/bin/env node
// Claude Code statusLine command: one line with Bonsai's live state for this session.
//   bonsai prune · ctx 48k/60k · saved ~12k tok
import { readFileSync } from 'node:fs';
import { mode } from '../mode.js';
import { WARN, lastContextTokens } from './context-nudge.js';
import { gainFromLines } from '../stats/gain.js';

const k = (n) => `${Math.round(n / 1000)}k`;

export function band(lines, m = mode()) {
  if (m === 'rest') return 'bonsai rest (off)';
  const ctx = lastContextTokens(lines);
  const saved = Object.values(gainFromLines(lines)).reduce((a, v) => a + v.tokens, 0);
  return `bonsai ${m} · ctx ${k(ctx)}/${k(WARN)}${ctx > WARN ? ' /clear?' : ''} · saved ~${k(saved)} tok`;
}

if (process.argv[1]?.replace(/\\/g, '/').endsWith('guard/band.js')) {
  try {
    const { transcript_path } = JSON.parse(readFileSync(0, 'utf8').replace(/^﻿/, ''));
    process.stdout.write(band(transcript_path ? readFileSync(transcript_path, 'utf8').split('\n') : []));
  } catch { process.stdout.write(`bonsai ${mode()}`); }
}
