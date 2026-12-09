<p align="center">
  <img src="docs/logo.webp" alt="Bonsai logo: a pruned bonsai tree with shears" width="160">
</p>

<h1 align="center">Bonsai</h1>

<p align="center">
  <strong>Prune what your coding agent reads. Keep what matters. Measure the real bill.</strong>
</p>

<p align="center">
  <img alt="dependencies: 0" src="https://img.shields.io/badge/dependencies-0-2f6b3f">
  <img alt="node 18 or newer" src="https://img.shields.io/badge/node-18%2B-2f6b3f">
  <img alt="agents: Claude Code + any shell or MCP agent" src="https://img.shields.io/badge/agents-Claude%20Code%20%2B%20any-8a9a5b">
  <img alt="status: v0.1" src="https://img.shields.io/badge/status-v0.1-c07f57">
</p>

---

Coding agents spend most of their budget re-reading things: whole files, noisy test logs, large tool results and
the growing conversation itself. Bonsai trims that input before it reaches the model, never loses the original
(anything cut is saved to disk and linked), and measures the effect in API-equivalent dollars, cache included.

It is a set of small, dependency-free Node scripts: Claude Code hooks, a command wrapper and an MCP proxy that any
agent can use, and reporting tools that show where the money goes.

## Results

<p align="center">
  <strong>−31% turns</strong> &nbsp;·&nbsp; <strong>−21% input tokens</strong> &nbsp;·&nbsp; <strong>−6% cost</strong> &nbsp;·&nbsp; <strong>9/9 hidden checks passed, same as without</strong>
</p>

**Edit benchmark** (2026-11-28): three multi-turn edit tasks (fix failing tests, rename across callers, trace a bug
from a noisy log), each run in a fresh copy of a small app and graded by a hidden check the agent never sees.
Claude Code 2.1.330, `claude-sonnet-5-5`, 3 runs per task per side, no MCP servers in either arm
([method and raw numbers](bench/RESULTS.md#edit-benchmark-2026-11-28)):

| Task | Without Bonsai | With Bonsai | Cost | Turns | Hidden checks |
|---|---|---|---|---|---|
| Trace a bug from a 1,500-line log | $0.140 | $0.117 | **−17%** | 9.7 → 7.0 | 3/3 → 3/3 |
| Fix failing tests | $0.101 | $0.100 | −1% | 8.0 → 4.0 | 3/3 → 3/3 |
| Rename across callers | $0.093 | $0.094 | +2% | 5.0 → 4.7 | 3/3 → 3/3 |
| **All tasks** | **$0.111** | **$0.104** | **−6%** [−8%, −3%] | **−31%** | **9/9 → 9/9** |

> Cost: geometric mean of per-task ratios, 95% bootstrap CI in brackets. The saving grows with noise: the task
> with a big log and module saves 17%, the two small ones break even because Bonsai's fixed setup (~1.2k tokens)
> roughly cancels what it trims. Short tasks (~$0.10 each), small sample; longer sessions and Opus not yet tested.

**Read-only benchmark**: tasks (code review, lint report, route and data trace) on a real 345-file Next.js
app, Claude Code 2.1.330, `claude-opus-5-5`, 11 runs per side over three rounds
([method and raw numbers](bench/RESULTS.md)):

| | Without Bonsai | With Bonsai | Change |
|---|---|---|---|
| Turns per task | | | **−19% to −29%** in every round |
| Cost per task (API-equivalent, pooled) | $0.394 | $0.363 | **−8%** |
| Best single task (code review) | $0.339 | $0.288 | −15% |
| Answer quality | | | equal across tasks |

> Bonsai reliably cuts turns and input. On short tasks most of the bill is the fixed prompt and the conversation,
> so the dollar saving is modest there; it grows with big outputs (large files, logs, browser results).
> Single runs vary from $0.25 to $0.68, so small differences are within noise.

**Per-tool measurements** on real output:

| Input | Before | After | Cut |
|---|---|---|---|
| 1,999-line TSX file (read guard outline) | 84k chars | 2k chars | 97% |
| `npm ls --all` (command squeezer) | 76k chars | 3.8k chars | 95% |
| `git log --stat -n 40` | 49k chars | 20k chars | 58% |
| Browser page-script result (MCP hook) | 18k chars | 8k chars | 56%, full copy saved |
| Browser screenshot | 799×609 | 392×298 | ~75% fewer image tokens |
| Identical repeated output | full output | one line | ~99% |

## Quick start

```bash
git clone https://github.com/balajisabk32-cmd/bonsai
cd bonsai
node packages/install/install.js install --rules ~/.claude   # hooks + rules for every project
```

- Adds the hooks to `~/.claude/settings.json`. Your own hooks are kept, and the previous file is saved as
  `settings.json.bonsai-backup`.
- `--rules <dir>` writes the agent rules ([AGENTS.md](AGENTS.md)) into `<dir>/CLAUDE.md`. Use `~/.claude` for all
  projects, or a project folder for one.
- Safe to re-run. Takes effect in **new** sessions.
- Undo: `node packages/install/install.js uninstall`.

**Other agents** (Codex, Cursor, Aider, Gemini CLI, …): copy [AGENTS.md](AGENTS.md) into the project's `AGENTS.md`
and use the command squeezer and MCP proxy below. The hooks are Claude Code only.

## How it works

| Component | What it prunes | How | Works with |
|---|---|---|---|
| **Read guard** | Full reads of big files | Denies the first full read of a file over 300 lines and returns its outline (every class, function and heading with line ranges); also blocks re-reading an unchanged file | Claude Code |
| **Command squeezer** | Test, build, lint, install and git output | Keeps errors with their stack lines, failures, warnings and the summary; drops passing lines, progress bars and repeats; keeps the exit code | Any agent |
| **Auto-wrap** | Same, without relying on the agent | Reroutes noisy Bash and PowerShell commands through the squeezer, in the same shell with pipes, quotes and exit code intact | Claude Code |
| **MCP proxy** | Tool results from local MCP servers | Minifies JSON losslessly, squeezes logs, caps at ~2k tokens | Any MCP client |
| **MCP hook** | Results from built-in tools (e.g. the desktop app's browser) | Same rules as the proxy, applied after the tool runs | Claude Code |
| **Screenshot scaling** | Browser screenshots | Captures at about half size; clicks keep full-size coordinates; zoom stays sharp | Claude Code |
| **Repeat references** | Identical output returned twice | Replies with a one-line reference to the earlier copy | Any agent / Claude Code |
| **Repo map** | Exploration turns | Hands the agent the folder layout and the biggest files' main definitions at session start | Claude Code |
| **State capsule** | Lost progress after `/clear` | Records edited files and commands; the agent keeps short notes; both come back after `/clear` or compaction | Claude Code |
| **Context nudge** | Long conversations | Suggests `/clear` once the context passes 60k tokens, and after each `git commit` | Claude Code |
| **Write guard** | Output spent rewriting whole files | Redirects the first full overwrite of an existing file over 100 lines to Edit; asking again goes through | Claude Code |
| **Skill parking** | Fixed per-call overhead | Moves never-used skills out of the load path (reversible) | Claude Code |
| **Agent rules** | Turns and output | Batch requests, edit surgically, outline before reading, short replies | Any agent |

**Nothing is lost.** Whenever Bonsai shortens something, the full original is written to an owner-only file outside
the repository and its path is included, so the agent can read exact lines instead of re-running anything.

**Nothing is forced.** A denied read or a capped result can always be requested again. Hooks never approve a tool
call; Claude Code's own permission checks still apply.

## Measuring

```bash
node packages/stats/stats.js        # where the money goes, per category, with cache writes and carry-forward
node packages/stats/gain.js         # what Bonsai saved, counted from its own markers in your transcripts
node packages/skills/skills.js      # unused skills and per-call overhead of CLAUDE.md / AGENTS.md
```

`stats` prices every API call from the session transcripts (input, 5-minute and 1-hour cache writes, cache reads,
output) and attributes each tool result's cost over every later turn it stays in context. It also reports whether
your pauses make the 1-hour or 5-minute cache cheaper.

## Using the pieces directly

<details>
<summary><strong>Command squeezer</strong></summary>

```bash
node packages/squeeze/run.js -- npm test
```

Prints the squeezed output, then `[exit N]`, and exits with the command's own code. If anything was cut, the last
line names the saved full log.
</details>

<details>
<summary><strong>MCP proxy</strong> (wrap any stdio server)</summary>

```json
{
  "mcpServers": {
    "github": {
      "command": "node",
      "args": ["/path/to/bonsai/packages/mcp-proxy/proxy.js", "--", "npx", "-y", "@modelcontextprotocol/server-github"]
    }
  }
}
```

Only `tools/call` results are changed; everything else passes through untouched.
</details>

<details>
<summary><strong>Skill parking</strong></summary>

```bash
node packages/skills/skills.js --park --keep "my-skill,hunt*"   # move never-used skills to ~/.claude/skills-parked
node packages/skills/skills.js --restore                        # move them all back
```

"Used" means loaded through the Skill tool or typed as a /command in any session. Folders are moved, never deleted.
</details>

<details>
<summary><strong>Per-project effort</strong></summary>

```bash
node packages/install/install.js effort low /path/to/project   # low | medium | high | xhigh
```
</details>

## Configuration

| Variable | Default | Controls |
|---|---|---|
| `BONSAI_READ_MAX_LINES` | `300` | File size at which the read guard returns an outline |
| `BONSAI_RUN_BUDGET` | `120` | Lines kept by the command squeezer |
| `BONSAI_MCP_MAX_CHARS` | `8000` | Cap on MCP tool results (~2k tokens) |
| `BONSAI_SHOT_SCALE` | `0.49` | Default screenshot scale |
| `BONSAI_CONTEXT_WARN` | `60000` | Context size that triggers the `/clear` nudge |
| `BONSAI_MAP_CHARS` | `2400` | Size cap of the repo map |
| `BONSAI_WRITE_MAX_LINES` | `100` | Existing-file size at which a full rewrite is redirected to Edit |

## Compared with other tools

| Area | Typical tool | Bonsai |
|---|---|---|
| Shell output | rtk | Squeezer + automatic wrapping, saved logs, repeat references |
| File reads | Repomix `--compress`, aider repo map | Read guard outline, repo map, re-read blocking |
| MCP responses | mcp-rtk, trimcp, Headroom | Proxy for any client, plus a hook for built-in tools no proxy can reach |
| Reply verbosity | Caveman | Agent rules |
| Startup overhead | token-optimizer | Skill parking, memory-file size check |
| Usage reports | ccusage | `stats` with cache-aware pricing, `gain` for measured savings |

Those tools go deeper on their own slice and are more mature. Bonsai's aim is coverage of every slice in one
dependency-free package, and numbers you can check on your own transcripts.

## Limits

- The outline uses pattern matching, not a full parser, so unusual code styles can be missed.
- The read guard, MCP hook, screenshot scaling, repo map, capsule and nudge rely on Claude Code hooks; other agents
  get the command squeezer, the MCP proxy and the rules.
- Remote (HTTP) MCP servers and `structuredContent` are not compressed yet.
- Benchmark sample sizes are small; see [bench/RESULTS.md](bench/RESULTS.md).

## Project layout

```
packages/
  guard/      read guard, outline, repo map, state capsule, context nudge
  squeeze/    command squeezer, auto-wrap, repeat references
  mcp-proxy/  MCP proxy, MCP hook, screenshot scaling
  stats/      cost report, savings report
  skills/     skill parking and overhead report
  install/    installer
bench/        A/B benchmark scripts and results
plan.md       research plan, gates and roadmap
```

## Development

```bash
npm test    # node --test, no dependencies
```

See [plan.md](plan.md) for the roadmap and the evidence gates each phase has to pass.
