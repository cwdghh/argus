# Architecture

Argus separates model requests, local execution, persistence, and presentation.
[AGENTS.md](../AGENTS.md) defines project constraints. [Conventions](conventions.md)
defines dependency boundaries and checks.

## Module map

Paths are relative to the repository root.

| Path | Purpose |
|------|---------|
| `src/main.mjs`, `src/cli.mjs` | Startup and frontend wiring, argument validation and bounded stdin |
| `src/core/conversation.mjs` | In-process conversation, resumption, pending instructions and structured results |
| `src/core/turn.mjs`, `src/core/restore.mjs` | Durable turn publication and replay, including editable drafts |
| `src/tui/rewind.mjs` | Idle prompt selector, cancellation and editable handoff |
| `src/tui/start.mjs` | Interactive launch, project tabs and session commands |
| `src/agent.mjs` | Turn coordinator (call model → run tools → repeat) |
| `src/response-cache.mjs` | Explicit developer and final-step boundaries on official Astra Responses requests |
| `src/usage-report.mjs` / `src/astra.mjs` | Offline request totals, cache attribution, endpoint eligibility and versioned reference rates |
| `src/agent/` | `context.mjs` (wire projection), `model-step.mjs` (stream retry), `tool-call.mjs` (dispatch), `tool-result.mjs` (bounds/spill), `turn-state.mjs` (protocol/loop guards), `usage.mjs` (accounting), `evidence.mjs` (task checks) |
| `src/endpoints.mjs` | Route matching, credential selection and endpoint validation |
| `src/llm.mjs` | Adapter selection, usage events and reply validation |
| `src/transport.mjs` | Shared HTTP, SSE pump, retries, timeout and cancellation |
| `src/messages.mjs` | Anthropic Messages request blocks, streaming and cache accounting |
| `src/sse.mjs` | Pure SSE framing + chat-delta folding (Chat protocol layer of `llm.mjs`) |
| `src/responses.mjs` | Pure Responses API translation + event folding (stateless, encrypted reasoning replay) |
| `src/tools.mjs` | Model-visible tool registry and file-tool adapters |
| `src/tools/read.mjs` | Single and grouped reads, result budgets and range coverage |
| `src/tools/inspection.mjs` | Directory paging and optional read-only path checks |
| `src/tools/approval.mjs` | Credential path checks and shell approval reasons |
| `src/tools/` | `bash.mjs` (shell policy), `shell-process.mjs` (supervised execution), `validate.mjs` (schema validation), `atomic-write.mjs` (file replacement) |
| `src/edit-engine.mjs` | Pure exact/fuzzy/range text-edit engine |
| `src/read-bounds.mjs` | Bounded-memory file scanning + read line/byte caps |
| `src/tool-state.mjs` | Same-turn read coverage/hash state for safe range edits |
| `src/compact.mjs` | Context compaction |
| `src/session/` | `paths.mjs` (naming), `catalog.mjs` (discovery/housekeeping), `reader.mjs` (streaming loads), `journal.mjs` (crash prefixes), `ownership.mjs` (single writer), `context.mjs` (source artifacts), `store.mjs` (writer), `resume.mjs` (folder matching), `data.mjs` (reconstruction) — import from `index.mjs` |
| `src/headless.mjs` | One-shot CLI mode (no TUI) |
| `src/review.mjs`, `src/history.mjs` | Single-turn summaries, numbered trails and current verification |
| `src/agent/workspace.mjs` | Bounded asynchronous Git fingerprints and comparison |
| `src/tui/tabs.mjs`, `src/tui/session-picker.mjs`, `src/tui/tab-frame.mjs` | Open conversations, focus, project selection and the live switcher |
| `src/tui/review.mjs` | Local trail, turn review and diff commands |
| `src/tui/git.mjs` | Local Git status badge and bounded diff preview |
| `src/tui.mjs` + `src/tui/*.mjs` | Terminal controller, input, editor, keys, suggestions, commands and lifecycle |
| `src/tui/transcript.mjs`, `src/tui/welcome.mjs` | Interactive history, folded results and empty-session hints |
| `src/graphemes.mjs` | Grapheme boundaries and length-bounded display excerpts |
| `src/format.mjs` | Neutral value formatting (durations, tokens, result summaries) |
| `src/transcript.mjs` | Shared transcript block folding (used by TUI + headless) |
| `src/theme.mjs` | Colors / styling tokens |
| `src/config.mjs` | Env-driven config |
| `src/proxy.mjs` | Opt-in process proxy configuration for CLI and evaluation entry points |
| `src/doctor.mjs` | Read-only CLI installation diagnostics |
| `docs/` | Architecture, tool contract, tool-surface decisions, self-updating guide, debugging saved sessions |
| `docs/improvements-plan.md` | Stable work IDs, dependencies, and future-session briefs — consult for planned capability work |
| `docs/product-direction.md` | Selected product direction and decision ledger |
| `docs/design/` | Remaining execution, context, and evaluation qualifications; proposed provider design |
| `docs/conventions.md` | Code, testing, commit, and reference-tag conventions |
| `docs/sessions.md` | Session record format, compatibility, and recovery |
| `scripts/` | Offline repository checks and isolated test runner |
| `eval/` | Opt-in provider evaluations; coding fixtures also have offline scoring tests |
| `.github/workflows/verify.yml` | CI verification matrix |
| `docs/archive/` | Frozen history & executed one-time plans (read only when needed) |
| `PROGRESS.md` | What we've done (append on real change) |
| `GAPS.md` | Open design questions |
| `NEXT_STEPS.md` | Candidate next directions, ranked by impact |

## Conversation core

Both CLI modes use the same Node.js interface. The CLI resolves the
environment, chooses the project and handles process signals. Interactive
startup loads the terminal modules on demand. The core and its dependencies
can run without a terminal, a rendering library or a process exit handler.

```text
Terminal UI ─┐
             ├─ Conversation.submit → runRecordedTurn → runTurn → model and tools
Headless ────┘          │                   │
                        │                   └─ durable checkpoints and publication
                        └─ model selection, recovery, queued instructions, review
```

The [rewind marker](sessions.md#conversation-rewind) is appended by the
session writer. The conversation reconstructs replay, checks and context
from the retained turns. The terminal only selects a turn and edits the draft.

Use `openConversation(config, { name, cwd })` from
`src/core/conversation.mjs` to open a named task. The result contains a
`conversation` and the restored blocks, editable prompts and warnings.
Omit the name for an in-memory task. Supply `requireExisting: true` when
the caller intends only to reopen an existing session.

- Call `conversation.submit(text, { signal, onEvent, authorize })` for one
  task. Each conversation accepts one active turn. Different conversations
  can run concurrently. The session writer also detects competing processes.
- The host owns cancellation and approval UI. Pass an AbortSignal for
  cancellation and an asynchronous authorization decision for guarded
  actions. Without a decision callback those actions are blocked.
- Call `steer(text)` during an active saved turn. A pending instruction is
  carried into the next prompt by either client. Inspect uncertain effects
  before calling `resolve("retry")` or `resolve("abandon")`. Use
  `submit("", { continueRun: true })` to resume.
- The resolved `report` carries the same outcome, check and usage fields
  as headless JSON. Internal results also retain raw replay data. Keep
  config, session objects, tool arguments and provider events within a
  trusted process. Any future process boundary needs a separate allowlist.

This is an internal interface. [Core tests](../test/core.test.mjs) exercise
it without an interactive terminal. See [product direction](product-direction.md#current-priority)
for client scope.

## Turn execution

`runRecordedTurn` installs the persistence callbacks and builds the saved
transcript independently of client buffers. The TUI uses the same event
projection for live rendering. Local UI notices cannot become model history
or saved tool results. Only after publication does the conversation advance
its replay state. A failure after run start requires reopening the recoverable
prefix. See [session recovery](sessions.md).

`src/agent.mjs` coordinates the turn. Its supporting modules in `src/agent/`
own model-step retries, tool dispatch, result bounds/spill files, pure turn
bookkeeping, usage aggregation, and task check evidence. None imports a frontend
or session storage. The host supplies awaited run-start, checkpoint, and context
revision callbacks. A persistence failure stops dependent effects.
The coordinator returns one run result with `outcome` (`completed`,
`interrupted`, `truncated`, `failed`, or `limited`), a stable `reason`, human
`message`, messages, partial text/reasoning, cwd, display usage, and request/tool
attempt records plus optional check evidence and context revision. `completed`
means the model ended normally, not that the task is
correct. Operational endings return this result; unexpected programming errors
still throw with completed turn state for the frontends to preserve.

`src/transport.mjs` owns HTTP requests, retry behavior and streaming.
`src/llm.mjs` selects a protocol and checks the assembled reply before dispatch. `src/sse.mjs` owns pure Chat Completions
SSE framing and delta assembly; `src/responses.mjs` owns Responses API request
translation and event folding. Responses requests are stateless (`store: false`)
and replay each assistant message's recorded `response_items`, including
reasoning items with encrypted content. The request string measured before
network I/O is reused for each transport attempt.
POST retries and pre-content stream retries have separate ownership. Once visible
text or reasoning has streamed, the step is not replayed automatically.
Each network attempt gets a local ID. Its reported usage remains attached to
that attempt; missing usage stays unknown. Model steps and tool attempts also
have run-scoped local IDs, separate from provider tool-call IDs.

### Stream completion

All adapters share the stream reader and cleanup path. Chat accepts
a normal finish reason or the `[DONE]` sentinel for text and collects late usage.
A Chat tool batch requires `finish_reason: tool_calls`. Every adapter requires
nonempty call IDs unique within the batch. A refusal is displayed once,
terminates the turn and cannot trigger tool dispatch or automatic retries.
Responses needs a terminal response event. Its final output list drives both
tool dispatch and replay. If the provider omits the list, the adapter uses
completed output items in order. A final text suffix fills missing deltas
without repeating text already displayed.

The Messages adapter uses the [versioned Messages API](https://platform.claude.com/docs/en/api/messages/create)
with `anthropic-version: 2023-06-01` and `x-api-key`. It translates text
and client tool blocks, grouping results into the adjacent user message.
A tool requires closed blocks, a matching stop reason, valid JSON objects
and [message_stop](https://platform.claude.com/docs/en/build-with-claude/streaming).
Unconfirmed calls do not run. Initial output is provisional. The cumulative
output replaces earlier counts. [Input](https://platform.claude.com/docs/en/build-with-claude/prompt-caching)
includes normal tokens, cache writes and reads once each. No price schedule is
assumed. The adapter has local protocol tests only.

Malformed data frames and an unmarked connection close fail the step.
Visible text is retained as partial and unconfirmed calls never execute.
Responses can finish before the HTTP connection closes. The reader releases
the body when processing ends.

Requests ask the provider for one tool call. Providers that return a batch are
accepted and executed sequentially. Truncated replies are retained with a flag;
their tool calls receive explicit unexecuted results and never run. Every
completed or failed turn keeps assistant/tool pairing intact. Step limits reserve
a follow-up model response; repeated unchanged calls and alternating no-progress
cycles are bounded. Exact tool guarantees belong in [tools.md](tools.md).
In the last six steps the wire projection adds a countdown if space
permits. On the official Astra Responses endpoint (`src/astra.mjs`), a
stable developer message starts the input and the countdown rides in
top-level instructions. This preserves each user and tool boundary for
[implicit cache lookup](https://developers.openai.com/api/docs/guides/prompt-caching).
With explicit Chat or Messages caching the countdown follows the marked content.
Other endpoints keep it on the latest prompt or tool result.
It stays out of recorded history and tool evidence. The hard stop applies even if
the provider ignores the notice.
Observed partial text is retained once on interruption or stream failure;
incomplete tool arguments are not executed. Local `partial`/`truncated` message
metadata is removed from outgoing provider requests; `response_items` is
replayed by Responses requests and stripped from Chat Completions requests.
Persisted steering is consumed after a completed model response or tool result,
before the next tool dispatch. Obsolete calls get local `not_executed` results;
the accepted correction becomes a new user message in the linked run. A final
reply that wins the race leaves steering as a visible next-turn draft.

### Prompt caching

[OpenAI documents exact prefix reuse](https://developers.openai.com/api/docs/guides/prompt-caching).
Argus keeps tool order and developer text stable, preserves returned
reasoning and tool IDs, and appends new messages. Tab titles, elapsed
time, directories and turn labels from the terminal stay out of this
prefix. A change in model, tool availability or compacted history can
start a new prefix. Rewind excludes removed turns, even if those turns
might have provided a cache hit.

The [Codex regression suite](https://github.com/openai/codex/blob/cc9222fb046b046abc02e57ef1d53540bee9c5fa/codex-rs/core/tests/suite/prompt_caching.rs#L474-L566)
suggests a useful invariant. Compare consecutive outgoing requests through
the last reusable boundary. Argus exercises its own stateless projection
with changing countdowns, opaque reasoning and tool calls. No session ID
is sent as a cache key. On Astra the key can partition accounting and
does not improve routing.

The default developer breakpoint makes the static prefix eligible when
questions differ. Implicit lookup stays active for the growing history.
An anonymous command with exactly one allowed step left cannot append a
follow-up. For that request Argus uses explicit mode and marks up to four
earlier endpoints, including the developer message and recent user or
complete tool groups. Unmarked new material avoids a write premium.
A tight request limit can drop optional controls and fall back to provider
defaults. An explicit opt-out stays in effect even at the limit.
[Settings and tradeoffs](../README.md#prompt-caching) apply per protocol.

A small paired test on 2026-12-13 used synthetic text, public tool schemas,
fixed low effort and Standard pricing. Each long arm used three different
questions and a follow-up. Separate prefixes identified the two arms.

| Requests per arm | Implicit reads / input | With developer boundary | Estimated cost per arm |
| --- | --- | --- | --- |
| Two short requests | 0 / 1,818 | 0 / 1,818 | $0.014944 |
| Four long requests | 3,937 / 5,305 | 3,937 / 5,305 | $0.0160308 |

Both long arms had three hits, 1,356 write tokens and 20 output tokens.
The extra marker had no measurable advantage here. The experiment covered
neither the anonymous final-step optimization nor a live tool round trip.
[Regression tests](../test/prompt-cache.test.mjs) replay the numeric sample
and check the final-step request shape with a scripted provider.

## Tools and filesystem boundaries

`src/tools.mjs` owns the registry. It delegates shell approval classification,
supervised execution, recursive schema validation, and atomic file replacement to
`src/tools/`. Pure edit matching/range resolution lives in `edit-engine.mjs`;
bounded file scanning lives in `read-bounds.mjs`.

The coordinator creates one `tool-state.mjs` freshness tracker per turn. Successful
reads record hashes and displayed line coverage. Range edits consume that evidence;
file mutations invalidate the path, and executed shell commands invalidate all
read evidence. Nothing restores freshness from persisted sessions.

The model sees tool names, descriptions, and schemas. Risk classification,
authorization callbacks, validation, and execution remain local. The shell policy
is a best-effort approval backstop, not process isolation. The canonical surface
and admission rule are in [tool-surface.md](tool-surface.md).

## Frontends

The agent emits `user`, `assistant_start`, `thinking_delta`, `text_delta`,
`assistant_stop`, `assistant_end`, `tool_call`, `tool_result`, `cwd_change`,
`tool_output`, `steering`, `usage`, `request_attempt`, `request_usage`, `approval`, `compacted`, and
`retrying` events. `transcript.mjs` owns the
shared projection of relevant events into persisted display blocks. `format.mjs`
owns labels, previews, durations, and usage formatting.

The [Codex resume picker](https://github.com/openai/codex/blob/cc9222fb046b046abc02e57ef1d53540bee9c5fa/codex-rs/tui/src/resume_picker.rs)
illustrates the separation of discovery, cursor selection and paging.
Argus combines in-memory tabs and local history in one keyboard view.
The interactive CLI shares a terminal clock and input stream among
`TerminalTabs`. Each tab owns a `MinimalTui` with its own editor, model
selection, working directory, history, pending approval and cancellation.
At launch, explicit named folders are resolved before terminal takeover.
A read-only inspection tab binds its root to the conversation configuration
and the tab's session loaders. The picker routes attention to a waiting
approval before other results. Each visit owns a cursor and a catalog snapshot.
A writable tab lists names by modification time and scans the selected folder
on demand. The project filter scopes saved history while keeping all open tabs
reachable. A read-only tab filters saved projects by root. [Activity snapshots](sessions.md#session-discovery)
refresh the status column without reordering results. Opening a saved row
requires the session to still exist. The picker never previews prompt text.
Only the foreground controller paints or accepts keys. Background turns
continue through their own run coordinator. Session-changing commands hold
typeahead until the target owns its writer, editor and history. One terminal parser owns
UTF-8 decoding, partial escapes and bracketed paste. A paint cannot release
held input while a paste or escape sequence remains incomplete. Extra input
is held as a draft or recall entry until the selected tab can show it.
SIGTERM cancels the group.

`MinimalTui` owns terminal display state and connects a conversation to these components.

- `tui/input.mjs` decodes raw input and dispatches editor/scrolling actions;
  `keys.mjs` handles terminal escape sequences and `editor.mjs` owns the buffer.
- `tui/turn.mjs` handles submission, live activity and steering in a turn.
  `commands.mjs` handles local commands including
  continuation, steering inspection, and optional check designation.
- `blocks.mjs`, `markdown.mjs` and `renderers.mjs` turn content into terminal
  lines. `frames.mjs` and `layout.mjs` assemble the frame with `welcome.mjs`
  for an empty transcript. The scroll range and caret share the composer
  height budget. A numbered rule between prompts follows physical log positions
  across rewind. Turn labels are display metadata and never enter provider input.
- `tui/transcript.mjs` pairs adjacent successful results by attempt or call ID.
  Both blocks share a row in compact view. A completed turn can fold its check
  summary only when it matches the recorded, fresh passes. The row map keeps
  the reader near the same content across view changes. On resume, recall
  strips only the exact verification suffix reconstructed from that turn's
  checks. The stored transcript and model replay remain intact.
- `lifecycle.mjs` owns terminal setup, render clocks, theme detection, and exit.

Per-block rendering is cached by identity, text, width, and theme revision. The
assembled transcript is cached until a block mutation, width, theme or view
change. Non-text block fields are immutable once a block is inserted. The editor
shares one wrapped layout across caret and viewport calculations. Rendering
batches changed rows and cursor placement into one write and skips unchanged
frames. Tests exercise state and rendering without a TTY.

Headless mode uses the same agent and block projector, sending assistant text to
stdout and operational output to stderr. It supports named-session persistence.
Both frontends show designated check outcomes separately from model prose.
No check is inferred merely from a shell command. See the [exit codes](../README.md#review-later)
for task execution, saved reviews and current verification.

## Project selection and inspection

The CLI reads configuration at launch and resolves an explicit `--cwd` once.
The frontends pass the starting directory to the coordinator without changing
process cwd. New conversations inherit the current tab directory unless
an explicit folder was selected. Switching saved sessions
can restore the saved cwd, except in read-only mode where the root stays fixed.
Piped text is consumed only with `--stdin` before starting a turn.

The local Git view uses literal path arguments, optional locks disabled,
and no external diff or text conversion. It covers the current folder, even
inside a larger repository. Untracked files appear by name only. The preview
caps display at 160 lines or 16,000 characters. Local command blocks sit
outside the saved turn and model history.

## Verification evidence

An optional label observes an exact shell call. Required checks also appear in
the current user message and use the same dispatch, approval and journaling
as any other model request. Nothing runs automatically after the model stops.
Only the last executed attempt in the starting directory sets each verdict.
Exit zero with normal termination passes. Timeout or interruption is unknown.

The bounded Git fingerprint covers the repository root, HEAD, status, staged
and unstaged binary diffs and untracked regular files (up to 100 and 20 MiB
combined). It omits ignored files and outside dependencies. Matching complete
snapshots before and after a check and at handoff support a fresh result.
Consecutive designated checks can stay fresh together. A file mutation tool
or any other executed shell command invalidates prior results conservatively.
Snapshots cannot attribute changes to a particular writer or detect transient
changes reverted between samples. They do not establish test adequacy.
The observations use asynchronous Git and file reads. They are not an atomic
filesystem snapshot. Each Git call is bounded at 8 MiB and five seconds.
Untracked links, special files and incomplete reads prevent certification.

The version 1 JSON projection includes the final answer, session and run
identity, model, outcome and reason, elapsed milliseconds, aggregate reported
usage, tool counts, successful edit/write actions, initial dirty flag when
measured, checks and a separate required verification verdict. The verdict
is `not_requested`, `passed` or `unmet`. File actions exclude shell effects.
Missing older evidence appears as unavailable. Answers, paths and designated
commands can contain private information.

Current review compares a fresh observation in the caller's chosen working
tree with the saved final fingerprint. It never selects a directory or
executes a command from a transcript. The original verification field stays
unchanged. `current.state` describes the tree (`same`, `changed`, `unknown`).
`current.verification` is `current` only for a completed, required-check-passing
turn with a matching complete snapshot. A mismatch makes it `stale`, an
incomplete comparison gives `unknown`, and absence of a successful required
handoff gives `unverified`. Damaged history prevents a positive verdict.
Use a trusted repository for local Git reads.

## Sessions and configuration

All external session callers import `src/session/index.mjs`. Inside the package:
`paths.mjs` owns names/private directories, `catalog.mjs` owns discovery and
housekeeping, `reader.mjs` scans records, `journal.mjs` folds crash prefixes,
`ownership.mjs` protects writers, `context.mjs` publishes source artifacts,
`store.mjs` serializes and syncs appends, `data.mjs` reconstructs frontend state,
and `resume.mjs` selects a folder match.
The format, recovery policy, compatibility, and writer limitations are owned by
[sessions.md](sessions.md).

[Configuration](../README.md#configuration) is resolved at launch. An explicit
`ARGUS_ENV_FILE` bypasses both implicit files. Paths are resolved lazily.
[.env.example](../.env.example) documents variables and defaults.

## Context and usage

Prior turns project through a bounded deterministic revision before a new run.
The revision records a covered source range/hash and retains recent logical runs
verbatim. It is sent as lower-trust assistant data, never promoted into the
system prompt. A private indexed artifact lets the existing `read` tool retrieve
omitted source detail. Real provider usage drives the trigger once available;
measured characters provide the fallback. Before writing a revision,
`src/agent/context.mjs` checks that the full projected first request with
the source path fits and is smaller than the current wire body. The wire
limit can also trigger this comparison when the prior usage was low.
Per-result, active-turn, and full
request limits bound further growth. The digest is lossy and is not an exact
request replay or semantic guarantee. Mid-run reduction remains open.

The context meter uses the latest reported request input. Compaction adds
only that request's own completion, since prior outputs are already part
of subsequent inputs. The request ledger separately sums each network
attempt once. Updated reports replace earlier deltas for the same attempt.
Reasoning and cache counts describe subsets of output and input. Missing
counts stay unknown. Missing, inconsistent or unsafe core counts mark
totals incomplete. See [session compatibility](sessions.md).
