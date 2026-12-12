# argus: status

Updated: 2026-12-13

## Current objective

Develop and qualify argus, a minimal dependency-free terminal coding agent (four tools: `read`, `write`, `edit`, `bash`), under the direction recorded in [docs/product-direction.md](docs/product-direction.md).

## State

The project now uses `gpt-6.3-astra` with `xhigh` reasoning over the OpenAI Responses API. The local configuration and [setup template](.env.example) agree. Resumed sessions keep their saved model. See [Configuration](README.md#configuration) for switching an existing session.

## Latest evidence

For documentation changes, use the [verification guide](docs/conventions.md#verification). The transition check is recorded in [PROGRESS.md](PROGRESS.md).

The offline suite and a mock CLI session restart passed. OpenAI returned the expected model ID through the configured proxy with `NODE_USE_ENV_PROXY=1`. Astra generation and tool choice remain unmeasured. The 18/18 E0 result from 2026-12-05 belongs to GPT-6.2 Sol. See [PROGRESS.md](PROGRESS.md) for the checks and earlier qualification runs.

## Current outputs

For maintenance, use the [module map](docs/architecture.md#module-map) and [tool registry contract](docs/tools.md#registry-contract).

Working source in this checkout with offline tests and evaluation harnesses ([eval/](eval/)). A local `.env` (gitignored, mode 600) holds the OpenAI endpoint, model, Responses style, effort, and key. The package is private and not published to npm.

## Decisions, open questions, and blockers

- The default tool set stays at four tools and the runtime stays dependency-free; a fifth tool or dependency needs the admission case in [docs/tool-surface.md](docs/tool-surface.md).
- Responses mode is stateless and replays reasoning items; open qualification includes Responses-session crash recovery, interrupted-run cross-protocol resume, and provider variation ([GAPS.md](GAPS.md) §6).
- Small E0 samples are a local baseline, not a provider ranking; repeat trials after material changes.

## Next step

The next opt-in comparison is to repeat the six E0 coding fixtures on Astra at `xhigh` using the same three trials per fixture as the Sol baseline.

See [NEXT_STEPS.md](NEXT_STEPS.md) for the interruption, disk-full, concurrent-edit, and context retrieval checks.
