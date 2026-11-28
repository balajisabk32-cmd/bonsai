# Bonsai

**Prune what the agent reads. Keep what matters. Measure the real bill.**

Bonsai (formerly SlimContext) is an evidence-gated program to cut the cost and clutter of AI coding agents' context, starting with Claude Code. It is a sequence of experiments with kill gates, not a bundled plugin pitch. Each phase ships something useful on its own, and the riskiest idea (program slicing) is built last and only if the data supports it.

Status: planning. Version: v4 (v3 plan + fixes from the v3 audit).

---

## 1. Thesis

> Conservative, compiler-resolved dataflow slices of large TypeScript functions can reduce billed cost without hurting resolve rate, and without breaking Claude Code's prompt cache or edit-safety checks.

This is a **hypothesis, not a finding.** Everything below exists to test it cheaply and cut it cleanly if it fails.

### What is NOT claimed
- That slicing closes the ~9-point quality gap reported for Codebase-Memory (its failure mode is not proven to be intra-function mutations; the paper's own analysis says it lost on questions needing full source or exhaustive call-site search).
- That token reduction equals cost reduction. Prompt caching can make "fewer tokens" cost more.
- Any vendor-reported number (e.g. Semgrep Mandoline's 65%) as Bonsai's own result.

### Non-goals
- No MCP schema-trimming proxy (Claude Code already defers MCP tool schemas natively).
- Multi-language from the start for the read guard (regex outline, any language). Only the slicer stays TypeScript-only in v1.
- No inter-procedural whole-program slicing in v1.
- No Antigravity or other-platform port until Claude Code results are validated.
- No custom edit tool (`patch_symbol`) unless Phase 0 proves native `Edit` fails with partial reads.

---

## 2. Components

| # | Component | Purpose | Ships independently? |
|---|---|---|---|
| 0 | Read guard (`packages/guard`) | Deny the first full read of a big file and return its outline; agent reads ranges | Yes (built) |
| 0b | Output squeezer (`bonsai-run`) | Keep errors + summary of noisy commands, full log on disk; any agent via AGENTS.md | Yes (built) |
| 0c | MCP proxy (`bonsai-mcp`) | Minify, squeeze and cap `tools/call` text; full result on disk; any MCP client | Yes (built) |
| 1 | `bonsai stats` | Parse Claude Code session transcripts into real, API-equivalent cost breakdowns | Yes |
| 2 | `bonsai slice` (MCP tool `slice_code`, `slice_from_failure`) | Return a syntactically valid, conservative dependence slice of a function | Only if gates pass |
| 3 | `bonsai verify` | Dynamic oracles that test slice soundness against real test runs | Supports #2 |
| 4 | Handle store (`read_handle`) | Replace oversized tool output with digest + content-addressed handle, append-only | Yes, gated |
---

## 3. Design

### 3.1 Cache-safe by construction
- Fixed, tiny MCP tool surface that never changes mid-session (keeps the system + tool prefix cache-locked).
- Earlier turns are never rewritten. Large outputs are replaced at the moment they are produced; later retrieval is a new append-only turn.
- Measure cache effects directly (cache read vs. write, prefix-invalidation events); never assume.

### 3.2 Slicer (component 2)

**Front-end:** TypeScript Compiler API (`ts.createLanguageService`, `ts.TypeChecker`) for scope and symbol binding. Tree-sitter or TS AST ranges only for fast elision.

**Open risk:** the control-flow `FlowNode` structures are internal, not a stable public API. Plan A is to spike what is reachable and pin the TS version. Plan B is to build our own CFG over the public AST + symbol APIs. Budget accordingly (see timeline).

**v1 scope:** intra-function backward and forward slicing, plus one-hop callee effect summaries.

**Conservative by default.** A silently missing mutation is worse than reading the whole file. Every slice carries a confidence tier:
- `exact`: local primitives and immutable bindings.
- `conservative`: heap/object properties with may-alias inclusions, annotated (`MAY-ALIAS`, `MAY-MUTATE`, `CLOSURE-CAPTURE`, `ASYNC-BOUNDARY`, `UNKNOWN-EFFECT`).
- `fallback_full_fn`: return the whole enclosing function when dynamic constructs (`eval`, `Proxy`, computed property writes, uncontrolled aliasing) prevent safe bounding.

**Keeping slices small (the precision problem):**
- Treat `Readonly<T>` params, `readonly` fields, primitive args, and known-pure stdlib calls (`Array.prototype.map/filter/slice`, `Math.*`, `Object.keys`) as non-mutating.
- Cached one-hop callee summaries, keyed by content hash: `mutates(paramIndex, propPath) ∈ {yes, no, unknown}`. `no` elides the call; `yes`/`unknown` keeps it annotated.
- Return `unknown` in v1 for: method calls on `this`/class instances, interface dispatch, higher-order functions, getters/setters with side effects. Log how often each category occurs so the most frequent one is fixed first.

**Output contract:**
- Every slice parses with zero syntax diagnostics (`ts.createSourceFile`): function header kept, braces balanced, elisions as valid comments.
- Anchors are `(file_path, symbol_id, sha256_prefix)`; line numbers are display hints only.
- Elided blocks show line range, hash prefix and line count.
- All example output in docs is generated by the tool, never hand-written.

**Criteria from symptoms, not answers.** Debugging starts from a failing test or stack trace, not from a known `(file, line, var)`.
- `slice_from_failure(test_output_or_trace)` deterministically parses Vitest/Jest/Node stack frames (project frames only) and `Expected/Received` assertion diffs into candidate criteria.
- `slice_code(file, line, target_expr, direction)` remains for manual follow-up.
- All benchmarks start from issue text and failing tests, never ground-truth line numbers.

### 3.3 `bonsai verify` (soundness oracles)

Line coverage proves a line ran, not that it affected a value. Two causal checks over the repo's existing tests:

1. **Write-site oracle.** Instrument writes to the target (AST transform for locals, setter/Proxy wrapper for object fields) and fail if any observed write site is missing from the slice.
   - Limits: only sees writes that tests execute; cannot observe every local-primitive write via Proxy.
   - Mitigation: report recall with a confidence interval and per-function branch coverage; sample functions with decent branch coverage or add fuzzed inputs; gate 100% recall on the `exact` tier only.
2. **Elision-deletion mutation oracle.** Replace sampled elided statements with type-preserving no-ops and check the target's runtime value trace is unchanged.
   - Limits: deletion can crash, change control flow, or interact with nondeterminism.
   - Mitigation: seed/mock time, random and IO; treat crashes as **inconclusive**, not divergence; hand-label a sample of flagged cases to estimate the oracle's false-positive rate.

### 3.4 Claude Code hook integration (all to be verified in Phase 0)

| Need | Approach | Known risk |
|---|---|---|
| Force use of the slicer on big reads | `PreToolUse` on `Read`: deny unconstrained reads of `.ts/.tsx` files that contain a function ≥150 lines (same threshold as the gates and Stratum A) with a message pointing to `slice_code` or `offset`/`limit` | A denial costs a turn; agent may retry blindly. A `Read` deny rule may also block `Edit`. |
| Edits after slicing | Prefer targeted `Read(offset, limit)` then native `Edit` | Partial reads historically did not satisfy `Edit`'s "file has been read" gate on older versions |
| Shrink built-in `Bash` output | `PostToolUse` `updatedToolOutput` if it works on the pinned version; else explicit MCP `run_captured` tool | Historically MCP-only; multi-hook ordering and `permissionDecision: "allow"` bypass issues in RTK-style rewriting |
| Shrink downstream MCP output | `PostToolUse` `updatedMCPToolOutput` | Payload limits unknown |
| Stale slices after edits | Invalidate cache on `Edit`/`Write`/`FileChanged` | None known |
| Compaction | Do not build a 65% trigger (compaction thresholds are already configurable). Use `PreCompact`/`PostCompact`/`SessionStart` to persist and re-inject state | Hooks cannot force `/clear` |

Rule: never emit `permissionDecision: "allow"` alongside `updatedInput`; preserve Claude Code's normal permission gate.

### 3.5 Handle store (component 4)
- Intercept oversized MCP/shell output; store verbatim in SQLite; return a deterministic structural digest (error signatures, schema skeleton, line offsets) plus handle `ctx://h/<id>`.
- Retrieval: `read_handle(id, lines="410-450")`.
- Storage: `~/.cache/bonsai/<repo-hash>/state.db` (`%LOCALAPPDATA%\bonsai\<repo-hash>\state.db` on Windows), owner-only access (`chmod 0600`; owner-only ACL on Windows), outside the repo, 24h TTL auto-purge, `bonsai purge`.
- Redaction: regex + entropy secret scrubbing before write. **Best-effort only; never claimed as a guarantee.**
- Injection defense: per-handle random nonce delimiters, e.g. `<untrusted_handle_data nonce="8c41f9a2">…</untrusted_handle_data_8c41f9a2>`, with any occurrence of the closing nonce escaped inside the payload.

---

## 4. Phases and kill gates

Thresholds below are **pre-registered**: commit this file, the metric definitions and the analysis script (timestamped) to the repo or OSF before collecting Phase 1 data (Gate 1) and again, with power-simulation results, before running Phase 2B. Failing a gate triggers a pivot, not more building.

### Phase 0: Platform mechanics spike (2 days, pinned Claude Code version)
Treat as **qualitative**; do not quote compliance rates from 15 trials.
1. Does `Read(file, offset, limit)` satisfy `Edit` on an untouched file?
2. Does a `PreToolUse` `Read` denial also block later `Edit` calls on that file?
3. When `Read` is denied, does the agent switch to an MCP tool or blindly retry with arbitrary `offset/limit`?
4. Does `PostToolUse` `updatedToolOutput` replace built-in `Bash` output when it matches the native response shape?
5. `updatedMCPToolOutput` payload limits.
6. **TS compiler spike:** exactly which API surface is needed for def-use and control flow; is `FlowNode` reachable; what does the native (Go) compiler port change, if anything. This decides the slicer's real timeline.

Results so far (Claude Code 2.1.330, 2026-11-28):
- Q1: yes. `Read(offset, limit)` on a never-read file satisfies `Edit`.
- Q4/Q5 (MCP side): yes. `PostToolUse` `updatedMCPToolOutput` replaces built-in MCP tool output (desktop browser), so
  `packages/mcp-proxy/hook.js` covers tools no proxy can wrap. Claude Code also offloads very large MCP results to a
  file natively; Bonsai's cap matters for the mid-size results below that limit.

Output: a short findings doc. Decisions that change the design: drop the `Read` deny hook, drop `PreToolUse` rewriting, add `patch_symbol`, or switch to a custom CFG.

### Phase 1: `bonsai stats` + opportunity sizing (about 1 week)
Features:
- Parse Claude Code JSONL transcripts including **subagent transcripts**.
- Pin and log `claude --version`; warn on unknown record types (schema drift).
- Model **5-minute and 1-hour cache TTL** write/read pricing.
- Report **API-equivalent USD** (subscription users don't see per-token bills), plus turns per task and wall-clock time.
- Breakdown: reads, `Bash`, MCP, subagents, system/conversation overhead.

**Attribution model (fixed before the first run):**
- Parse each `Read` result with the TS parser, map line ranges to enclosing functions; split whole-file reads proportionally to function line counts.
- Include **carry-forward cost**: the cumulative cache-read cost of each blob over every later turn it stays in context, not just first-read input cost.
- Report results under two attribution rules (proportional vs. by-requested-range) so the gate does not hinge on one choice.

Data: at least 50 real TypeScript sessions from at least **3 repos** and **2 or more people**. The source (own sessions, volunteers, public transcripts) and sampling rule are pre-registered with Gate 1.

> **Gate 1:** Let `S` = share of total API-equivalent cost (input + cache write + cumulative cache read) spent on reads of functions ≥150 lines, `R` = expected line reduction (0.7, from Gate 2A's 30% kept-line target), `O` = estimated tool-call overhead as a share of cost. **Abort the slicer** unless `S × R − O ≥ 0.20` (the Gate 2B cost target), i.e. roughly `S ≥ 30%`. Continue with stats + handles.

> **Decision 2026-11-28: Gate 1 failed, slicer stopped.** All file reads together were under 3% of API-equivalent
> cost across ~10 sessions and the A/B benchmark, so reads of functions ≥150 lines (a subset) are under 3%, far
> below the ~30% needed. No per-function attribution is needed to show this. Revisit only if total file reads
> climb past ~15–20% as more sessions accumulate. Effort moves to conversation overhead (58–68%) and output.

### Phase 2A: Slicer prototype and precision gate (4 to 6 weeks, no agent eval) — stopped at Gate 1
(Original 2-week estimate was too optimistic given the CFG risk; revise after the Phase 0 compiler spike.)

Build: `ts.LanguageService` binding, CFG/reaching definitions, one-hop callee summaries, syntax-validity check, `slice_from_failure`, `bonsai verify`.

Evaluate offline on **3 to 5 real open-source TS repos**, sampling at least 200 targets in functions ≥150 lines. **Targets come from realistic sources**: lines changed in real bug-fix commits and stack-trace frames of failing tests, not random expressions.

> **Gate 2A:**
> - `fallback_full_fn` rate ≤ **40%** on functions ≥150 lines.
> - Median kept-line ratio on non-fallback slices ≤ **30%**, **and** estimated net USD saved (via the `stats` pricing model, including cache write/read effects and tool-call overhead) is positive.
> - Write-site recall = **100% on the `exact` tier**; reported with CI and coverage level for `conservative`.
> - Syntax-parse pass rate = **100%**.
> - Mutation-oracle false-positive rate estimated from a hand-labeled sample and reported.
>
> Fail: stop slicing; ship stats + handles.

Also report the frequency of each `unknown`-effect category (this-calls, interface dispatch, higher-order, getters/setters) to prioritize fixes.

### Phase 2B: Agent benchmark (only if Gates 1 and 2A pass)

**Pre-work (before collecting data):**
- Check that **at least 40 qualifying tasks** with ≥150-line functions actually exist (Stratum A).
- Run a **power simulation** using pilot variance. Seeds do not add independent tasks, so the CI on resolve rate is wide with 80 tasks per stratum. Either scale to a few hundred tasks per stratum or widen the margin.
- Prefer issues created **after the model's training cutoff** to avoid benchmark memorization.
- **Budget:** runs = conditions × strata × tasks × seeds. At ~$1–3 per run, the full matrix (10 × 2 × 300 × 3 ≈ 18,000 runs) costs $18k–54k. Fix a hard run cap and funding source before the power simulation; size tasks to fit it. Core conditions (1, 2, 4, best Bonsai ablation) run first; the rest only if budget remains.

**Design:**
- Strata: **A** (functions ≥150 lines) and **B** (<150 lines, to check for regressions from hook overhead).
- Paired design: same tasks across conditions, ≥3 seeds, paired bootstrap 95% CI clustered by task (10,000 resamples), multiple-comparison correction across conditions.
- Primary endpoint: **cost** (API-equivalent USD). Resolve rate is a **guardrail** (non-inferiority).

**Conditions:**
1. Vanilla Claude Code (pinned version + model)
2. Vanilla + prompt hint to use `grep` + ranged `Read` (cheapest competitor)
3. Built-in LSP tool
4. Serena MCP
5. Codebase-Memory MCP
6. Semgrep Mandoline, only if access is obtained; otherwise documented as unavailable
7. Bonsai ablations: slicer + instructions only; slicer + deny hook; handles only; slicer + handles

**Metrics (per stratum):** resolve rate; USD per resolved task, **USD per attempted task**, and USD restricted to tasks all compared conditions resolved (guards against survivorship bias); cache hit rate; median turns; wall-clock; `Read`-denial retries.

> **Gate 2B (pre-registered):**
> - Non-inferiority: lower bound of paired 95% CI on resolve-rate difference vs. vanilla ≥ **−5 pp** in both strata (tighten only if the power simulation supports it).
> - Cost win on Stratum A: median USD per **attempted** task down **≥ 20%** vs. vanilla and **≥ 10%** vs. Serena/Codebase-Memory, confirmed on tasks all compared conditions resolved. USD per resolved task is reported but not gated.
> - Latency guard: median turns +≤ **15%**, wall-clock +≤ **10%**.

### Phase 3: Handle store (ships if justified by Phase 1 data)
Precondition: `Bash` + MCP output is ≥ **25%** of session cost in Phase 1 data.

> **Gate 3:** resolve rate non-inferior to vanilla on a task set, **and** the rate of `read_handle` calls immediately following a digest is reported. A high rate means the digests are hiding what the agent needed; improve digests before shipping.

### Phase 4: State capsule (built, minimal)
`packages/guard/capsule.js`: passive activity ledger + agent-kept `.bonsai/notes.md`, re-injected on `SessionStart`.
Platform ports remain out of scope; see `docs/later.md`.

---

## 5. Timeline (indicative)

| Weeks | Work |
|---|---|
| 1 | Phase 0 spike (incl. TS compiler API spike) |
| 2 | Gate 1 pre-registration commit (thresholds, data source, sampling rule) |
| 2 to 4 | Phase 1: `bonsai stats`, collect 50 sessions, Gate 1 |
| 5 to 11 | Phase 2A slicer + verify (if Gate 1 passes) |
| 11 | Budget cap, power simulation, Stratum A feasibility check, Phase 2B pre-registration commit |
| 12 to 15 | Phase 2B benchmark (if Gate 2A passes) |
| In parallel | Phase 3 handle store, if its precondition holds |

If any gate fails, the pivot target is always the same: `bonsai stats` + secure handle store.

---

## 6. Risks

| Risk | Likelihood | Mitigation |
|---|---|---|
| Large-function reads are a small share of cost | Medium | Gate 1 kills the slicer cheaply |
| Conservative aliasing bloats slices to fallback | High | Purity filters, callee summaries, Gate 2A fallback-rate limit |
| `FlowNode` not accessible; native TS port changes APIs | Medium | Phase 0 spike; custom CFG fallback; pin TS version |
| `Read`/`Edit` gate or hooks behave differently than assumed | High | Phase 0 before any production code |
| Anthropic or Semgrep ship an equivalent natively | Medium | `stats` + handles are the durable core; keep slicer scope narrow |
| Results go stale as Claude Code and models change | High | Publish the harness and rerun script, not only numbers |
| Secrets or prompt injection via stored logs | Medium | Out-of-repo `0600` store, TTL purge, best-effort redaction, nonce delimiters |
| Transcript JSONL format drifts | Medium | Version pinning, schema-drift warnings |
| Underpowered benchmark gives false negative or positive | High | Power simulation, paired design, wider margin, cost as primary endpoint |

---

## 7. Landscape (verification status)

Status key: **unverified** means not yet independently checked by the author of this plan; **vendor-reported** means from the vendor's own materials.

| Area | Prior work | Notes | Status |
|---|---|---|---|
| MCP schema deferral | Claude Code MCP Tool Search (`defer_loading`) | Default since Jan 2026; makes schema-trimming proxies obsolete | Check docs |
| Code knowledge graphs | Codebase-Memory (arXiv:2603.27277) | 0.83 vs. 0.92 quality, ~10× fewer tokens, 31 repos; loses on full-source / exhaustive call-site questions | Read failure analysis |
| LSP symbolic tools | Serena MCP | Strong symbol navigation/editing baseline | Unverified benchmark claims |
| Program slicers for agents | Semgrep Mandoline (research preview, Nov 2026) | Closed to Semgrep customers; 65% token reduction is **vendor-reported** | Vendor-reported |
| Shell rewriters / hooks | RTK, Claude Code hooks issues (rtk#260, rtk#506, claude-code#32105, #54196) | Permission-bypass and hook-ordering problems; built-in output replacement status changing | Re-verify on pinned version |
| Read/Edit gate | claude-code#10437 and related | Partial `Read` historically did not satisfy `Edit` | Phase 0 |

Positioning versus Mandoline: **open-source, local, compiler-typed TypeScript, general debugging plus cost observability.** Not closed AppSec taint analysis.

---

## 8. Repository layout

```
bonsai/
  plan.md                  # this file (pre-registration commit)
  packages/
    stats/                 # transcript parser, pricing model, attribution
    slicer/                # TS LanguageService, CFG, effect summaries
    verify/                # write-site + mutation oracles
    handles/               # SQLite store, digests, redaction
    mcp-server/            # fixed tool surface
    hooks/                 # Claude Code hook scripts
  bench/
    tasks/                 # task lists, stratum definitions
    harness/               # runner, seeds, version pinning
    analysis/              # pre-registered scripts (power sim, bootstrap)
  docs/
    phase0-findings.md
    decisions.md           # decision log, updated at every gate
    later.md               # deferred: state capsule, platform ports
```

---

## 9. Success definition

- **Best case:** slicing passes Gates 2A and 2B, giving a publishable result (slices close part of the AST-vs-full-read gap at lower billed cost) plus a usable open-source tool.
- **Likely good case:** slicing fails a gate, and Bonsai ships as `bonsai stats` + a gated handle store: honest, measured cost observability that no marketing-number compressor provides.
- **Failure that is still a result:** Gate 1 shows large-function reads are not where the money goes. That finding itself is worth publishing.

## 10. Immediate next actions

1. Run the Phase 0 spike and write `docs/phase0-findings.md`.
2. Fix the Gate 1 attribution model, data source and sampling rule in writing; commit the Gate 1 pre-registration; then build `bonsai stats`.
3. Collect at least 50 sessions (3+ repos, 2+ people) and evaluate Gate 1.
4. Set the Phase 2B run cap and funding, then run the power simulation and Stratum A feasibility check.
5. Commit the Phase 2B pre-registration (metrics, budget, analysis scripts) before any benchmark run.
