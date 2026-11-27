// Repeated outputs: if the exact same output was already returned in this scope recently, say so instead of
// sending it again. The earlier copy is in the agent's context (or in the saved file).
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';

export const MIN_CHARS = 500, WINDOW_MS = 30 * 60e3; // small outputs are cheap; old ones may be compacted away

// Returns a short reference when `text` repeats, else null (and remembers it).
export function repeatRef(scope, text, file, { dir = join(tmpdir(), 'bonsai-seen'), now = Date.now() } = {}) {
  if (text.length < MIN_CHARS) return null;
  mkdirSync(dir, { recursive: true });
  const hash = createHash('sha256').update(text).digest('hex');
  const p = join(dir, createHash('sha256').update(`${scope}|${hash}`).digest('hex').slice(0, 24));
  if (existsSync(p)) {
    const prev = JSON.parse(readFileSync(p, 'utf8'));
    if (now - prev.at < WINDOW_MS) {
      writeFileSync(p, JSON.stringify({ ...prev, at: now }));
      const mins = Math.max(1, Math.round((now - prev.at) / 60e3));
      return `[bonsai: identical to the output returned ${mins} min ago (shortened from ${text.length} chars)` +
        `${prev.file ? `; full copy: ${prev.file}` : ''}]`;
    }
  }
  writeFileSync(p, JSON.stringify({ at: now, file }));
  return null;
}
