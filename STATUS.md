# Argus status

Updated 2026-12-13

## Current objective

Follow the [current CLI priority](docs/product-direction.md#current-priority).
Keep a terminal coding task easy to inspect, interrupt, continue and verify.
The [product decisions](docs/product-direction.md) and [tool contract](docs/tool-surface.md)
define the scope. This checkout runs directly on Node. The source repository
is public. The npm package remains private.

## Working state

- [Session discovery](docs/sessions.md#session-discovery) distinguishes live
  writers, prefers available work in the current folder and exposes activity
  in the CLI and JSON. Ctrl+T then `p` filters project history. The picker
  also marks a locally open session when another terminal owns its writer.
  Direct named opens check for a live writer before offering recovery.
- [Live measurements](eval/results/astra-0.8.6-synthetic.csv) include two
  isolated tool loops with independent checks. Large long-running projects
  and other providers need separate measurements.

- [Ctrl+T](README.md#work-on-several-projects) includes live and saved
  conversations. The composer yields its lower rule on short screens.
  Turn boundaries follow the original log numbering after rewind. The
  picker handles chained shortcuts and selection during history loading.
  With no other history it highlights the current tab. A narrow picker
  reserves up to two lines for similar Chinese session names. Short labels
  expose a distinguishing segment when the two ends coincide.
- If `OPENAI_BASE_URL` conflicts with the default and `ARGUS_BASE_URL`
  is absent, live startup and doctor now stop before connecting.

- [Conversation rewind](README.md#rewind-a-conversation) returns a saved
  prompt to the editor with Esc twice. [One proxy setting](README.md#proxy)
  covers Argus requests on compatible Node builds.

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
- [Prompt caching](README.md#prompt-caching) keeps dynamic guidance outside
  reusable boundaries on Astra and opt-in Chat or Messages requests.
  Local usage reports separate request hits from the input token share.
  `/status` includes exact context counts and the confirmed rate tier.
  Each partial dollar amount carries a coverage warning.
  The paired Astra trial measured equal costs with and without the developer
  marker. Recheck anonymous final-step writes on a future authorized live run.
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
