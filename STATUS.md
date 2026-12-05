# argus: status

Updated: 2026-12-05

## Current objective

Develop and qualify argus, a minimal dependency-free terminal coding agent (four tools: `read`, `write`, `edit`, `bash`), under the direction recorded in [docs/product-direction.md](docs/product-direction.md).

## State

Imported as a clone of `cwdghh/argus` at `main` (`dfaac2a`); housekeeping is merged. A stateless Responses API client now exists (`ARGUS_API_STYLE=responses`, [src/responses.mjs](src/responses.mjs)), and the local `.env` runs OpenAI `gpt-6.2-sol` at `xhigh` ("Extra High") through it. Live text, tool, and two-turn session checks passed; Chat Completions remains the default. The priority remains E0: measuring coding usefulness on the six provider-backed tasks. Authoritative records: [PROGRESS.md](PROGRESS.md), [GAPS.md](GAPS.md), [NEXT_STEPS.md](NEXT_STEPS.md).

## Latest evidence

From the 2026-12-05 entries: `npm run verify` checked 94 modules and 19 live documents, with 381/381 offline tests passing on macOS / Node v24.22.1. Paid live turns against GPT-6.2 Sol at `xhigh` over the Responses API: text turn, `read`-tool turn, and a two-turn named session that recalled a value across turns. No E0 coding baseline has run.

## Current outputs

Working source in this checkout with offline tests and evaluation harnesses ([eval/](eval/)). A local `.env` (gitignored, mode 600) holds the OpenAI endpoint, model, Responses style, effort, and key. The package is private and not published to npm.

## Uncommitted local changes

The workspace guidance additions (`AGENTS.md`, README `Kind`/`Created` lines), `STATUS.md`, and the 2026-12-05 work (`ARGUS_REASONING_EFFORT`, `ARGUS_API_STYLE` + Responses adapter, README rewrite, `.env.example`, `GAPS.md`, `PROGRESS.md`, architecture/session docs) await the owner's review and commit.

## Decisions, open questions, and blockers

- The default tool set stays at four tools and the runtime stays dependency-free; a fifth tool or dependency needs the admission case in [docs/tool-surface.md](docs/tool-surface.md).
- Responses mode is stateless and replays reasoning items; open qualification includes Responses-session crash recovery, cross-protocol session resume, and provider variation ([GAPS.md](GAPS.md) §6).
- The E0 baseline is still not run and may incur API cost.

## Next step

Run the E0 coding tasks for repeated trials against `gpt-6.2-sol` at `xhigh` over the Responses API, record raw outcomes and usage, and use that baseline for later comparisons.
