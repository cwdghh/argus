# argus: status

Updated: 2026-12-05

## Current objective

Develop and qualify argus, a minimal dependency-free terminal coding agent (four tools: `read`, `write`, `edit`, `bash`), under the direction recorded in [docs/product-direction.md](docs/product-direction.md).

## State

Imported as a clone of `cwdghh/argus` at `main`; housekeeping is merged. The stateless Responses API client (`ARGUS_API_STYLE=responses`) is implemented and committed, and the first E0 baseline was measured against OpenAI `gpt-6.2-sol` at `xhigh` ("Extra High"): **18/18 coding trials passed**. Local `.env` points at that configuration. Authoritative records: [PROGRESS.md](PROGRESS.md) (history), [GAPS.md](GAPS.md) (open design questions), [NEXT_STEPS.md](NEXT_STEPS.md) (ranked work).

## Latest evidence

From 2026-12-05: `npm run verify` checked 94 modules and 19 live documents with 397/397 offline tests passing on macOS / Node v24.22.1. The E0 run (commit `859a168`, clean tree) completed all six fixtures three times each with `completed` outcomes and no infrastructure errors; usage was 381,616 input / 13,316 output (4,243 reasoning) tokens, roughly $0.4 at list prices. Qualification slices added write-failure and interruption tests, real permission failures at run-start/checkpoint/run-end/publication, live mid-tool SIGTERM/SIGKILL continuation on GPT-6.2 Sol over Responses, evidence/context tests (prose-independent checks, truncated output, explicit attribution limits, superseded-decision retention, missing artifacts), a live `not_run` check beside a requested success claim, and a one-sample live retention A/B where both projections answered correctly. A live Chat Completions continuation matrix (`gpt-5.6-sol`, reasoning off) now matches the Responses result for mid-tool SIGTERM and SIGKILL. A larger C1 A/B (60–100 synthetic turns) scored 12/12 correct at every secret placement, but compacted retrieval still used more prompt tokens than full context at that scale. A disposable-image probe recorded real `ENOSPC` on checkpoint, context publication, and `write`-tool paths. Records are in PROGRESS.

## Current outputs

Working source in this checkout with offline tests and evaluation harnesses ([eval/](eval/)). A local `.env` (gitignored, mode 600) holds the OpenAI endpoint, model, Responses style, effort, and key. The package is private and not published to npm.

## Decisions, open questions, and blockers

- The default tool set stays at four tools and the runtime stays dependency-free; a fifth tool or dependency needs the admission case in [docs/tool-surface.md](docs/tool-surface.md).
- Responses mode is stateless and replays reasoning items; open qualification includes Responses-session crash recovery, interrupted-run cross-protocol resume, and provider variation ([GAPS.md](GAPS.md) §6).
- Small E0 samples are a local baseline, not a provider ranking; repeat trials after material changes.

## Next step

Continue the qualification matrix: the remaining interruption points (including interrupted-run cross-protocol resume), run-start/run-end disk-full appends and APFS behavior for E2–E3/I1–I2, V1's concurrent-edit observations (a live false-success claim is model-dependent), and near-budget C1 comparisons with cheaper retrieval per [NEXT_STEPS.md](NEXT_STEPS.md).
