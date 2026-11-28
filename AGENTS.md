# Token rules (Bonsai)

Copy this section into any project's `AGENTS.md` (Codex, Cursor, Aider, Gemini CLI, others) or `CLAUDE.md` (Claude Code).

- Run noisy commands through Bonsai: tests, builds, type checks, linters, installs, dependency trees, long `git log`/`diff`.
  `node <bonsai>/packages/squeeze/run.js -- <command>`
  It keeps errors, failures and the summary, keeps the exit code, and prints the path of the full log.
  If the summary is not enough, read only the lines you need from that log; do not rerun the command.
- Every turn re-sends the whole conversation, so use fewer turns: decide up front which files and commands you
  need, then request them together in one turn (several tool calls at once, or commands chained with `&&`).
  Use the repo map given at session start instead of exploring folder by folder.
- Before reading a big file in full, get its outline first (search for definitions, or read a range) and read only the parts you need.
- Do not re-read a file you already read unless it changed. After editing, check your change with `git diff`
  instead of re-reading the whole file.
- Send wide, noisy exploration (tracing through many files, reading library docs, bisecting a failure) to a
  subagent that returns a short summary, so the raw material never enters the main conversation.
- Keep `.bonsai/notes.md` current during long work: decisions made, approaches ruled out and why, open questions,
  next step. A few short bullets, updated when something is settled. It is handed back after `/clear` or compaction,
  so the session can be cleared often without losing progress.
- Prefer `grep`/search with a narrow pattern over listing or dumping whole directories. Always cap search output
  (a result limit, `files_with_matches` first, then content for the few files that matter).
- Browser work: read the page as text (page text, accessibility tree, a `find` for the element) before taking a
  screenshot. Take a screenshot only to check how something looks, and then zoom or crop to the region that matters
  at reduced scale. Batch several browser steps into one call, with at most one screenshot at the end.
- Screenshots come back at half size. If text is too small to read, zoom into that region (full detail, few
  tokens) instead of retaking the whole page at full scale.
- Scripts run in the page must return only the values you need (a count, a few fields), never whole DOM trees or objects.

## Writing code (output is the most expensive token)

- Think first: state assumptions, and ask when the request is unclear instead of building the wrong thing.
- Simplest change that fully works: no speculative features, options, abstractions or "for later" code.
- Surgical edits: change only the lines the task needs, with Edit, never rewrite whole files. Touch nothing unrelated.
- Goal-driven: define the check that proves it works (a test, a command), run it, stop when it passes. Run all
  checks in one shell call (`typecheck && lint && test`), not one turn each.
- Short replies: what changed and what is not verified. No recaps, no restating the code.
- Between build steps: update `.bonsai/notes.md`, then `/clear` (or start a new session) for the next step.
