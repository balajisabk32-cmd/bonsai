# Bonsai

Cut what Claude Code reads, and measure the real bill. Works for any language.

## Install

```
git clone https://github.com/balajisabk32-cmd/bonsai && cd bonsai
node packages/install/install.js install --rules /path/to/your/project
```

Adds every Claude Code hook below to `~/.claude/settings.json` (all projects; your own hooks are kept, a backup is
written to `settings.json.bonsai-backup`) and appends the agent rules to that project's `CLAUDE.md`. Re-running is
safe. Undo with `node packages/install/install.js uninstall`. Takes effect in new sessions.
Other agents: copy [AGENTS.md](AGENTS.md) into the project's `AGENTS.md`.

## Read guard (cuts tokens)

When the agent asks for a **full read of a big file** (over 300 lines), the hook denies it once and hands back the
file's outline (every class, function and heading with its line range). The agent then reads only the ranges it needs.
If it asks for the same full read again, the read goes through, so the agent never gets stuck.

Works on JS/TS, Python, Go, Rust, Java, C#, Kotlin, PHP, Ruby and Markdown. Small, binary or unstructured files are untouched.

Install by adding this to `.claude/settings.json` (project) or `~/.claude/settings.json` (all projects):

```json
{
  "hooks": {
    "PreToolUse": [
      { "matcher": "Read", "hooks": [{ "type": "command", "command": "node /path/to/bonsai/packages/guard/read-guard.js" }] }
    ]
  }
}
```

Threshold: `BONSAI_READ_MAX_LINES` (default 300).

The same hook also blocks a second full read of a file that has not changed since the agent read it in full in this
session (it is already in context). Asking again goes through, e.g. after compaction.

## Context nudge

Every message re-sends the whole conversation. A `UserPromptSubmit` hook shows a one-line note when the context
passes 120k tokens (then every +50k): if this is a new task, `/clear` first. It never blocks the prompt.

```json
{ "hooks": { "UserPromptSubmit": [ { "hooks": [{ "type": "command",
  "command": "node /path/to/bonsai/packages/guard/context-nudge.js" }] } ] } }
```

Threshold: `BONSAI_CONTEXT_WARN`.

## Output squeezer (cuts tokens, any agent)

```
node packages/squeeze/run.js -- npm test
```

Runs the command, keeps errors (with their stack lines), failures, warnings and the summary, drops passing lines,
progress bars and repeats, and keeps the exit code. When it cuts anything, it saves the full log
(owner-only, outside the repo) and prints the path, so the agent can read exact lines instead of rerunning.
Budget: `BONSAI_RUN_BUDGET` (default 120 lines).

Works with any agent that runs shell commands: copy [AGENTS.md](AGENTS.md) into your project's `AGENTS.md` or `CLAUDE.md`.

Claude Code wraps noisy commands automatically (installed by `bonsai install`): a `PreToolUse` hook on `Bash`
reroutes tests, builds, linters, installs, dependency trees and long `git log`/`diff` through `bonsai-run`. The
command travels base64-encoded and runs in the same shell, so pipes, quotes and `&&` keep their meaning, the exit
code is unchanged, and errors stay in the order they were printed. Dev servers and watchers are never wrapped. The
hook returns no permission decision, so Claude Code's own permission check still applies, to the wrapped command;
allow-rules written for the plain command (e.g. `Bash(npm test:*)`) no longer match it, which means more prompts,
never fewer.

Measured on a real Next.js frontend: `npm ls --all` 76k → 3.8k characters (95% less).

## MCP proxy (cuts tokens, any MCP client)

Wrap any stdio MCP server. Everything passes through untouched except `tools/call` results: their text is
minified if it is JSON (lossless), squeezed if it is a log, and capped at about 2,000 tokens. When it caps, the full
result is saved (owner-only, outside the repo) and the path is in the reply.

```json
{ "mcpServers": { "github": { "command": "node",
  "args": ["/path/to/bonsai/packages/mcp-proxy/proxy.js", "--", "npx", "-y", "@modelcontextprotocol/server-github"] } } }
```

Cap: `BONSAI_MCP_MAX_CHARS` (default 8000). Measured on test payloads: 166k-char JSON → 8k (95%), small 2k-char
pretty JSON → 1k (50%, lossless). Remote (HTTP) MCP servers and `structuredContent` are not handled yet.

### Claude Code: built-in MCP tools too (desktop app browser, etc.)

Built-in tools cannot be wrapped by a proxy, so Claude Code gets a `PostToolUse` hook with the same rules:

```json
{ "hooks": { "PostToolUse": [ { "matcher": "mcp__.*",
  "hooks": [{ "type": "command", "command": "node /path/to/bonsai/packages/mcp-proxy/hook.js" }] } ] } }
```

Verified live on Claude Code 2.1.330 with the desktop app's browser: an 18k-char page-script result came back
minified and capped at 8k, with the full result saved. Images in results are never altered.

Screenshots: a `PreToolUse` hook gives every browser screenshot without an explicit `scale` a default of 0.5
(about a quarter of the image tokens; `BONSAI_SHOT_SCALE`). Clicks stay in the full-size coordinate frame, and an
explicit scale from the agent always wins. Verified live: 799x609 page captured at 400x305, text still readable.

```json
{ "matcher": "mcp__.*__(computer|browser_batch)",
  "hooks": [{ "type": "command", "command": "node /path/to/bonsai/packages/mcp-proxy/shot.js" }] }
```
(goes in `hooks.PreToolUse`)

## Skill parking (cuts fixed overhead)

Every installed skill's name and description goes out on every API call. One measured session spent 68% of its
cost on this fixed overhead.

```
node packages/skills/skills.js                          # report: installed vs ever used, tokens per call
node packages/skills/skills.js --park --keep "a,b,hunt*" # move unused to ~/.claude/skills-parked
node packages/skills/skills.js --restore                 # move them all back
```

"Used" means called through the Skill tool or typed as a /command in any session under `~/.claude/projects`.
Parking moves folders, never deletes them.

## State capsule (long sessions)

Clear often without losing the thread. Two hooks and one agent rule:

- `PostToolUse` on `Edit|Write|MultiEdit|NotebookEdit|Bash` → `capsule.js record`: keeps the last 30 edited files
  and 10 commands in `<project>/.bonsai/activity.json`.
- The agent keeps `<project>/.bonsai/notes.md` (decisions, ruled out, next step), per [AGENTS.md](AGENTS.md).
- `SessionStart` → `capsule.js inject`: after `/clear`, compaction or resume, hands both back to the agent.

`.bonsai/` ignores itself in git. Combined with the context nudge: when the conversation grows big, `/clear` and
keep going.

## Repeated outputs

`bonsai-run` (same command, same folder) and the MCP hook (same tool, same session) reply with a one-line reference
when the output is identical to one returned in the last 30 minutes, instead of sending it again. Outputs under
500 characters always pass through.

## Gain (what Bonsai saved)

```
node packages/stats/gain.js
```

Counts every Bonsai marker in the transcripts: shortened outputs, repeats, outlines, blocked re-reads, and
Bonsai-scaled screenshots (default scale 0.49, so they are told apart from scales the agent picks itself).
`bonsai-skills` also prints how many tokens CLAUDE.md and AGENTS.md add to every call, and flags files over ~2k tokens.

## Stats (measures)

```
npm run stats              # all sessions in ~/.claude/projects
npm run stats -- <dir> --json
```

API-equivalent USD per category (reads, shell, MCP, subagents, output, overhead), counting cache writes and the
cost of every later turn a tool result stays in context. Run it before and after installing the guard to see the saving.

## Prior art

Same idea, different trade-offs: aider's repo map and Repomix `--compress` (outlines instead of full files),
Serena (LSP symbol tools over MCP), RTK (shell output rewriting). Bonsai stays a single hook with no dependencies.

## Test

```
npm test
```
