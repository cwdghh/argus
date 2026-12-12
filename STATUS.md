# Argus status

Updated 2026-12-13

## Current objective

Keep a terminal coding task easy to inspect, interrupt, continue and verify.
The [product decisions](docs/product-direction.md) and [tool contract](docs/tool-surface.md)
define the scope. This checkout runs directly on Node. The package is private.

## Working state

- [Interactive and scripted use](README.md#interactive-use) share a single
  execution and session publication path. A failed save leaves the synced
  prefix available for recovery.
- [Local review](README.md#review-later) connects past turns, shows reported
  usage and compares a verified handoff with the selected working tree.
- The [configuration template](.env.example) targets Astra over Responses.
  Saved sessions retain their model. Use [configuration](README.md#configuration)
  to change it.

## Evidence and limits

The [run log](PROGRESS.md) distinguishes offline regression tests, real
terminal exercises and paid trials on specific revisions. The latest
lifecycle and review changes were tested with local fixtures and saved
sessions. No new provider result is implied by those checks.

The [remaining questions](GAPS.md) include cross-provider interruption,
filesystem durability and context retrieval cost. Git comparisons omit
ignored files and external dependencies. Use trusted projects.

## Next step

Repeat the larger pre-edited repository exercise at a fixed step limit and
compare the numbered trails. See [priorities](NEXT_STEPS.md) and the
[module map](docs/architecture.md#module-map).
