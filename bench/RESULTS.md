# A/B benchmark, 2026-11-28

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
