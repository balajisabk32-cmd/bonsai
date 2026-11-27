# Deferred work

Not in scope until Phases 1 to 3 show stable hook behavior.

## State capsule
- **Passive ledger (zero LLM calls):** touched files, modified symbols, git diff hunks, latest test exit status and failing test names, from `PostToolUse` hooks.
- **Agent-authored notes:** `workset_note(decision, ruled_out, reason)`. Model-driven, because passive tracking cannot know why an approach was abandoned.
- Injected via `PreCompact`/`PostCompact`/`SessionStart`.
- Evaluate by whether resumed sessions avoid re-exploration and the "stuck-region" repetition seen after lossy compaction.

## Platform ports
Antigravity and other platforms considered only after the state capsule is validated.
