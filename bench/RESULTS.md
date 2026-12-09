# Edit benchmark, 2026-11-28

**−6% cost [95% CI −8%, −3%] · −31% turns · −21% input · −22% output · hidden checks 9/9 → 9/9**

Three multi-turn edit tasks, each in a fresh copy of a small shop app built by
[make-fixture.mjs](edit/make-fixture.mjs) (planted bugs, noisy failing tests, a 305-line module, a 1,500-line log).
After each run a hidden check the agent never sees ([checks.mjs](edit/checks.mjs)) decides pass or fail; every
check was confirmed to fail on the untouched fixture and pass on a correct fix.

- Headless Claude Code 2.1.330, `claude-sonnet-5-5`, $1 cap per run, 3 runs per task per side (18 sessions).
- Off = all hooks disabled and the global Bonsai rules moved aside. Both arms run with `--strict-mcp-config`.
- Statistic: geometric mean of per-task cost ratios, 95% bootstrap CI (2,000 resamples of runs within task and side).
- Script: [edit/edit.ps1](edit/edit.ps1); comparison: [compare.js](compare.js).

| Task | Cost off → on | Change | Turns off → on | Input | Output | Hidden checks |
|---|---|---|---|---|---|---|
| trace (bug from a noisy log) | $0.140 → $0.117 | **−17%** | 9.7 → 7.0 | −34% | −20% | 3/3 → 3/3 |
| fix (failing tests) | $0.101 → $0.100 | −1% | 8.0 → 4.0 | +3% | −33% | 3/3 → 3/3 |
| refactor (rename across callers) | $0.093 → $0.094 | +2% | 5.0 → 4.7 | −18% | −10% | 3/3 → 3/3 |
| **All** | **$0.111 → $0.104** | **−6%** [−8%, −3%] | **7.6 → 5.2** | **−21%** | **−22%** | **9/9 → 9/9** |

**What went wrong first, and was fixed:**
- Round 1 of this benchmark planted a coupon bug that the visible test did not catch ($100 − 10% equals $100 − 10),
  so agents correctly fixed only the bug they could see and failed the hidden check. The visible test was changed.
- Round 2 showed +2% cost. The transcripts showed the on arm starting with ~4k more tokens, of which ~3.1k was MCP
  tool lists that loaded only in that arm; Bonsai's own share is ~1.2k. `--strict-mcp-config` now keeps both arms
  equal. The read-only rounds below ran before this fix and likely understate Bonsai.

**Limits:** short tasks (~$0.10 each) and 3 runs per side. Not tested: longer sessions (where the capsule and repeat
references matter), Opus, and the MCP output shrinking (no MCP servers in this benchmark).

# Read-only A/B benchmark, 2026-11-28

Same read-only task in a real Next.js app (review a 2,000-line TSX file, run `tsc --noEmit`, run `npm ls --all`),
headless Claude Code 2.1.330, `claude-opus-5-5`, 2 runs per side. Off = all hooks disabled and the global Bonsai
rules moved aside. Script: [ab.ps1](ab.ps1), comparison: [compare.js](compare.js).

| Run | Cost (API-equivalent) | Turns | Input tokens | Output tokens | Bonsai-saved tokens |
|---|---|---|---|---|---|
| off-1 | $0.683 | 23 | 504,054 | 4,667 | 0 |
| off-2 | $0.635 | 12 | 340,009 | 2,371 | 0 |
| on-1 | $0.408 | 15 | 523,808 | 3,218 | 37,162 |
| on-2 | $0.531 | 10 | 259,455 | 2,272 | 37,163 |
| **Off average** | **$0.659** | **17.5** | 422,032 | 3,519 | |
| **On average** | **$0.469 (−29%)** | **12.5 (−29%)** | 391,632 (−7%) | 2,745 (−22%) | |

Quality: all four runs found the same real bug (answers can be changed after they are revealed) and the clean type
check. One Bonsai run also found that both dialogs are dead code. No run edited files.

Caveat: 2 runs per side is a small sample, and the off runs alone differ by 11 turns. Treat −29% as an early
signal, not a settled number; more tasks and runs are needed before it is quoted as a result.

## Round 3 (3 runs per side, all Bash allowed)

| | Off (avg of 3) | On (avg of 3) | Change |
|---|---|---|---|
| Cost | $0.403 | $0.443 | **+10%** |
| Turns | 12.3 | 9.7 | −21% |
| Input tokens | 319,934 | 234,175 | −27% |
| Output tokens | 2,601 | 2,215 | −15% |

Quality: 5 of 6 runs found the main bug (off-3 missed it). Two "on" runs wrote ~25k more tokens to the 1-hour cache,
which outweighed the smaller input. Flaw found: agents tried the PowerShell tool first, which this run did not allow,
on both sides; and Bonsai's auto-wrap only covers Bash, so PowerShell commands go unsqueezed.

**Pooled, rounds 1 + 3 (5 runs per side): off $0.505, on $0.454, −10%.** Tokens and turns fall consistently
(input −7% to −27%, turns −21% to −29%); the dollar saving is not yet separated from run-to-run noise
(single runs range from $0.29 to $0.68).

## Round 4 (3 tasks × 2 runs per side, Bash and PowerShell allowed, 0 blocked commands)

| Task | Cost off → on | Turns off → on | Input tokens | Quality |
|---|---|---|---|---|
| review (2,000-line file, tsc, npm ls) | $0.339 → $0.288 (**−15%**) | 10.5 → 8.0 (−24%) | −20% | 1 of 4 runs flagged the answer-lock gap (an "on" run); the rest called it not a bug |
| lint (130 warnings) | $0.301 → $0.291 (−3%) | 5.5 → 5.0 (−9%) | +5% | all 4 found the same 130 problems |
| trace (route + 29,806-line data file) | $0.263 → $0.285 (+8%) | 7.5 → 6.0 (−20%) | −8% | all 4 gave the same findings |
| **All tasks** | **$0.301 → $0.288 (−4%)** | **7.8 → 6.3 (−19%)** | −9% | equal |

Observations: in one lint run the shortened output made the agent re-run ESLint with `-f json` to count problems,
which cost a turn. The trace runs found the data file by searching, so the low-signal stub never fired.

**All valid rounds pooled (1, 3, 4; 11 runs per side): $0.394 → $0.363 per task (−8%), turns −19% to −29% in every
round.** Bonsai reliably cuts turns and input; on short tasks like these most of the bill is the fixed prompt and the
conversation, so the dollar saving is modest. Larger savings show up when outputs are big (files, logs, browser).

## Real-use savings (from session transcripts, `node packages/stats/gain.js days N`)

Counts each saved token once on entry plus once for every later API call that would have re-sent it (cache reads).
Ignores compaction, so long compacted sessions read slightly high.

| Window (to 2026-12-09) | Sessions | Context read | Saved on entry | Not re-sent | Share saved |
|---|---|---|---|---|---|
| Last 7 days | 96 | 928.7M | 0.4M | 26.7M | 2.8% |
| Last 24 hours | 41 | 378.3M | 0.3M | 21.3M | 5.4% |

Last 24 hours by kind: shorten 9.6M, stub 5.5M, outline 3.8M, repeat 2.5M, screenshot 0.1M, reread 0.1M.
