// Shrink command output for an LLM: keep what explains the result (errors, failures, summary), drop the noise.
// Quality rule: a line that looks like a problem is never dropped, and the full log stays on disk.
const ANSI = /\x1b\[[0-9;?]*[ -\/]*[@-~]|\x1b\][^\x07]*\x07/g;
const IMPORTANT = /\b(error|err!|fail(ed|ure|ing)?|fatal|panic|exception|traceback|warn(ing)?|assert(ion)?|expected|received|denied|not found|cannot|undefined|segfault|timed? ?out)\b|✗|✖|×|^\s+at\s|^\s*File ".*", line \d+|:\d+:\d+/i;
const NOISE = /^\s*(✓|✔|√|ok\b|PASS\b|passed\b|\.+$|#+\s*\d+%|\[=*>?\s*\]|\d+%\s*\||(downloading|resolving|fetching|compiling|building|installing|added|progress)\b)/i;

export const KEEP_HEAD = 15, KEEP_TAIL = 40, CONTEXT = 2;

export function squeeze(raw, { budget = 120 } = {}) {
  // Carriage-return redraws (progress bars) keep only their final state.
  let lines = raw.replace(ANSI, '').split(/\r?\n/).map((l) => l.split('\r').pop().trimEnd());
  // Collapse runs of identical lines.
  const dedup = [];
  for (const l of lines) {
    const last = dedup[dedup.length - 1];
    if (last && last.text === l && l.trim()) last.n++; else dedup.push({ text: l, n: 1 });
  }
  lines = dedup.map((d) => (d.n > 1 ? `${d.text}  [x${d.n}]` : d.text));
  if (lines.length <= budget) return { text: lines.join('\n'), kept: lines.length, total: lines.length };

  const keep = new Set();
  const mark = (i) => { if (i >= 0 && i < lines.length) keep.add(i); };
  for (let i = 0; i < KEEP_HEAD; i++) mark(i);
  for (let i = lines.length - KEEP_TAIL; i < lines.length; i++) mark(i); // summaries live at the end
  lines.forEach((l, i) => {
    if (IMPORTANT.test(l)) for (let k = -CONTEXT; k <= CONTEXT * 3; k++) mark(i + k); // stack traces run downward
  });
  // Drop pure noise even inside kept windows, unless it is itself important.
  const out = [];
  let gap = 0;
  lines.forEach((l, i) => {
    if (keep.has(i) && !(NOISE.test(l) && !IMPORTANT.test(l))) {
      if (gap) out.push(`... ${gap} lines omitted ...`);
      out.push(l); gap = 0;
    } else gap++;
  });
  if (gap) out.push(`... ${gap} lines omitted ...`);
  return { text: out.join('\n'), kept: out.length, total: lines.length };
}
