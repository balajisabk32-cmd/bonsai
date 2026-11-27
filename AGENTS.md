# Token rules (Bonsai)

Copy this section into any project's `AGENTS.md` (Codex, Cursor, Aider, Gemini CLI, others) or `CLAUDE.md` (Claude Code).

- Run noisy commands through Bonsai: tests, builds, type checks, linters, installs, dependency trees, long `git log`/`diff`.
  `node <bonsai>/packages/squeeze/run.js -- <command>`
  It keeps errors, failures and the summary, keeps the exit code, and prints the path of the full log.
  If the summary is not enough, read only the lines you need from that log; do not rerun the command.
- Before reading a big file in full, get its outline first (search for definitions, or read a range) and read only the parts you need.
- Do not re-read a file you already read unless it changed.
- Prefer `grep`/search with a narrow pattern over listing or dumping whole directories.
