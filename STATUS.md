# Argus status

Updated 2026-12-13

## Current objective

Follow the [current CLI priority](docs/product-direction.md#current-priority).
Keep a terminal coding task easy to inspect, interrupt, continue and verify.
The [product decisions](docs/product-direction.md) and [tool contract](docs/tool-surface.md)
define the scope. This checkout runs directly on Node. The source repository
is public. The npm package remains private.

## Working state

- Named launches check the selected project before sending new prompts.
  Narrow headers keep a numbered alert. Tab switch errors show the full
  path and a recovery hint appropriate to the launch command.
  See [starting from any folder](README.md#start-from-any-folder) for how to
  explicitly return to a project.

- Use [one trusted configuration](README.md#configuration) across projects
  with `ARGUS_ENV_FILE`. Diagnostic flags cannot submit a prompt. Ambiguous
  tool batches stop before dispatch. Session retention protects file aliases.

- [Provider setup](README.md#configuration) includes minimal Chat and experimental
  Messages. Check the host and protocol with `argus doctor`. Messages has only
  been exercised against scripted servers.

- [Project tabs](README.md#work-on-several-projects) can launch together,
  open a read-only review and identify a background approval by number.
  Verification reports now surface missing Git evidence.

- [Related reads](docs/tools.md#read) share a budget. Explicit continuation can
  retry unmet checks and [saved reviews](README.md#review-later) show earlier edits.

- The [conversation core](docs/architecture.md#conversation-core) now owns
  recovery, steering, model selection and publication for both CLI modes.
  The [license](README.md#license) is included in the private install archive.
- [Interactive and scripted use](README.md#interactive-use) preserve a synced
  recovery prefix if a turn fails to save.
- The [context budget](README.md#context-budget) is shared by live and
  resumed sessions. Rejected first prompts can be edited without losing
  pending steering or earlier continuation decisions. A malformed explicit
  request limit blocks live runs while offline review stays available.
- Official Astra requests preserve [cache boundaries](docs/architecture.md)
  across tool calls, including when the remaining step count changes.
- [Local review](README.md#review-later) connects past turns, shows reported
  usage from the request ledger and compares a verified handoff with the selected working tree.
  `/usage` and `--usage` break down cache reuse and estimated cost by session,
  turn and request, including reasons for missing prices.
- [Concurrent conversations](README.md#work-on-several-projects) run within
  one terminal. Saved sessions reject stale writers before the next request.
- The [terminal display](README.md#terminal-display) supports compact and
  expanded transcripts, live palette changes and grapheme-aware prompt editing.
- The [configuration template](.env.example) targets Astra over Responses.
  Saved sessions retain their model. Use [configuration](README.md#configuration)
  to change it.

## Evidence and limits

The [run log](PROGRESS.md) distinguishes offline regression tests, real
terminal exercises and paid trials on specific revisions. It covers live
concurrent work on two small projects and split input during a tab change.
The six-task baseline predates these changes.

The [remaining questions](GAPS.md) include cross-provider interruption,
filesystem durability and context retrieval cost. Git comparisons omit
ignored files and external dependencies. Use trusted projects.

## Installation

The [first-run guide](README.md#start-from-any-folder) covers launching
from another project with the checkout's configuration, including a
[Chinese walkthrough](README.md#中文快速上手). The optional
[sponsorship image](README.md#support-argus) stays in the README.

The [private bundle](README.md#install-as-argus) includes an offline
installation check. List saved projects and reopen several conversations
from the command line without submitting work. The switcher shows queued
checks, and a failed switch identifies the tab that remains active.
A shared terminal parser keeps split pastes together across tab changes.

## Next step

Extend the scripted multi-module comparison to model-selected reads.
Check protocol and usage consistency after a provider interruption. See [priorities](NEXT_STEPS.md) and the
[module map](docs/architecture.md#module-map).
