// Any-language outline: definition lines with their line ranges, like an aider repo map or a ctags list.
// shortcut: regex + indentation, not a real parser; misses defs in odd styles. Upgrade to tree-sitter if outlines prove too lossy.
const DEF = new RegExp('^\\s*(?:' + [
  '(?:export\\s+)?(?:default\\s+)?(?:async\\s+)?function\\b',                 // JS/TS
  '(?:export\\s+)?(?:abstract\\s+)?class\\b', 'interface\\b', '(?:export\\s+)?(?:type|enum)\\s+\\w+',
  '(?:export\\s+)?(?:const|let|var)\\s+\\w+\\s*=\\s*(?:async\\s*)?(?:\\([^)]*\\)|\\w+)\\s*=>',
  '(?:async\\s+)?def\\b',                                                        // Python, Ruby
  'func\\b', 'type\\s+\\w+\\s+(?:struct|interface)\\b',                          // Go
  '(?:pub(?:\\([^)]*\\))?\\s+)?(?:async\\s+)?(?:fn|struct|enum|trait|impl|mod)\\b', // Rust
  '(?:(?:public|private|protected|internal|static|final|abstract|override|virtual|async|sealed|partial)\\s+)+[\\w<>\\[\\],\\s]*?\\w+\\s*\\(', // Java/C#/Kotlin/PHP
  '(?:module|namespace|object|record)\\s+\\w+',
  '#{1,3}\\s+\\S',                                                               // Markdown headings
].join('|') + ')');

export function outline(text) {
  const lines = text.split(/\r?\n/);
  const indent = (s) => s.match(/^\s*/)[0].replace(/\t/g, '    ').length;
  const defs = [];
  lines.forEach((l, i) => { if (DEF.test(l)) defs.push({ line: i + 1, depth: indent(l), sig: l.trim().slice(0, 120) }); });
  // A def ends just before the next def at the same or lower indentation (or at end of file).
  defs.forEach((d, k) => {
    const next = defs.slice(k + 1).find((n) => n.depth <= d.depth);
    d.end = next ? next.line - 1 : lines.length;
  });
  return { total: lines.length, defs };
}

export function formatOutline({ total, defs }, maxDefs = 200) {
  const shown = defs.slice(0, maxDefs).map((d) => `${' '.repeat(Math.min(d.depth, 12))}L${d.line}-${d.end}  ${d.sig}`);
  if (defs.length > maxDefs) shown.push(`... ${defs.length - maxDefs} more definitions`);
  return `${total} lines, ${defs.length} definitions:\n${shown.join('\n')}`;
}
