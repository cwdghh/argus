# Progress

Dated change records, newest first. Never rewrite an entry; add a dated correction.
Earlier records are preserved verbatim in
[progress through the prior September checkpoint](docs/archive/progress-through-2026-09-09.md)
and [progress through 2026-08-17](docs/archive/progress-through-2026-08-17.md).
See the [archive index](docs/archive/README.md) for provenance.

---

#### 2026-12-13 — ✅ 0.9.2 · Portable workspace guidance

- The independent 0.9.2 trial confirmed busy direct opens stop before starting a second turn, completed sessions reopen normally and stale drafts recover. [Branch](https://github.com/cwdghh/argus/actions/runs/49088005619) and [main](https://github.com/cwdghh/argus/actions/runs/49088119821) verification passed on Linux and macOS with Node 22 and 24.
- A separate managed-workspace check required a resolvable reference to the optional shared guide. Replaced a prose-only location with a portable Markdown reference. The workspace integrity check passed, as did `npm run check` in an isolated standalone checkout without a parent guide.

#### 2026-12-13 — ✅ 0.9.2 · Distinguish an in-flight named turn from crash recovery

- Direct opens consult the same advisory writer state as the picker. An active owner stops the open with a status hint. Releasing the owner without a final record still permits recovery. Writer ownership and revision checks remain authoritative.
- `npm run verify` passed 592 offline tests, 141 module and 19 document checks and offline installation on Node 24.22.1. Verified SHA-256 and installed the 86-file archive in a separate prefix. A two-process tmux exercise using that installation confirmed live activity, project filtering, waiting, draft isolation and completion with one scripted request.

#### 2026-12-13 — ✅ 0.9.1 · Wait in place for another terminal

- The picker shows an external owner beside an open idle tab's draft. Return on an occupied saved row keeps the selection in place, protects batched input and allows retry after completion.
- `npm run verify` passed 591 tests, checks and offline installation. Verified the package checksum and repeated the two-process terminal check. A fresh independent trial confirmed live updates and draft recovery. It also found that opening the active name directly could mislabel work in progress as crash recovery.

#### 2026-12-13 — ✅ 0.9.0 · Project history and live writers

- Ctrl+T then `p` scopes history to the current folder and descendants. Open tabs remain reachable. Automatic resume skips busy writers and prefers an exact directory match. Session discovery reports running, busy and saved states without publishing lock identities or prompt previews. The picker rechecks ownership on open and polls activity without moving the cursor.
- `npm run verify` passed 590 tests, checks and offline installation. A two-process tmux exercise with a local scripted provider confirmed filtering, conflict rejection, completion and draft retention with exactly one request. A fresh independent trial confirmed those paths and found that a locally open idle tab could hide a second terminal's writer. It also suggested keeping a waiting row selected.

#### 2026-12-13 — ✅ 0.8.6 · Release review and two live tool loops

- Replaced a workstation-specific path in project guidance. Added checks for local home paths in live documents and private files in Git, plus ignore patterns for local state. Reviewed the reachable repository history and proposed files offline. The history was not rewritten.
- [Two synthetic tasks](eval/results/astra-0.8.6-synthetic.csv) exercised official Astra Responses with the 0.8.6 loop and four public tool schemas. A medium-effort ledger task required cross-file deduplication and exact cents. An xhigh terminal task reproduced a failing check and repaired grapheme wrapping. Both retained local edits, added tests and passed public and independent checks. The temporary harness restricted paths and commands, denied test networking, capped output at 1,536 tokens per request and used synthetic inputs only. Each task had one unsuccessful read. The terminal task also included an expected failing test.
- Of 14 requests, 12 reported reads. The input share was 26,261 / 33,427 (78.56%). The provider reported 7,012 writes and 3,111 output tokens. Estimated Standard cost was $0.2062964 against $0.391856 for identical uncached traffic. These are two constrained samples. They do not establish large-repository reliability, incremental savings over 0.8.5 or a provider invoice.

#### 2026-12-13 — ✅ 0.8.6 · Distinguishable labels in compact terminals

- The header and picker compare shortened labels against the displayed peers. When shared ends would hide a difference, the label starts at a differing grapheme. Added cases for long Chinese names and supplementary Han characters. The independent offline 30×8 trial distinguished both projects in the header and list, and confirmed keyboard focus, cancellation and full detail lines. Further feedback suggested advertising the double Ctrl+T shortcut on narrow screens. The shortcut is documented in the README.
- `npm run verify` passed 586 tests, 141 module and 19 document checks and the offline install on Node 24.22.1. Verified the 86-file package checksum. Generated five light and dark CLI views from the renderer using fictional conversations and one measured cost sample. Captured the conversation and picker with a separate local browser profile. No more live inference was run.

#### 2026-12-13 — ✅ 0.8.5 · Endpoint selection guard and long names

- The independent 0.8.4 trial confirmed the 24-column layout. A mistaken submission with synthetic text and a dummy key during that trial used the default OpenAI destination because only `OPENAI_BASE_URL` was set. The run was interrupted after 7.6 seconds without a response or usage record. Network delivery is unknown. It is outside the twelve authorized, measured cache requests.
- Live configuration and doctor now reject a conflicting SDK-only destination before fetch. Neither forwards provider credentials to an SDK-supplied host. Confirmed zero fetch calls for the same misconfiguration with a blocked transport. Subsequent independent trials use an offline-only launcher.
- Extended selected name details to two lines when needed. `npm run verify` passed 585 tests, checks and offline installation. Verified the local archive checksum. An independent 30×8 trial confirmed complete details and flagged ambiguous labels in the list itself.

#### 2026-12-13 — ✅ 0.8.4 · Narrow project details

- The independent 0.8.3 trial confirmed empty-history Return and draft isolation, and exposed similar names in a 24-column read-only terminal. Show the active tab number alongside the read-only label and reserve a detail line for the selected conversation.
- `npm run verify` passed 583 tests, repository checks and offline installation. The 0.8.4 archive passed SHA-256 verification. Inspected light and dark captures of a generated terminal preview. The 0.8.3 tmux script needed its old heading assertion updated for the new empty state. The revised script, chained switching and double-Esc rewind passed with local fixtures.

#### 2026-12-13 — ✅ 0.8.3 · Keep the selected conversation identifiable

- The independent 0.8.2 trial exercised ten rapid switches, background completion, queued input and persisted usage. With only open tabs, Return could disagree with the highlighted row in `/resume`. The picker now identifies empty history and keeps the current conversation selected. Compact headers make room for a Chinese session name and a numbered alert.
- `npm run verify` passed 582 tests, checks and offline installation on Node 24.22.1. Tested empty-history Return and named alerts at 24, 28 and 32 columns. A 38-column tmux run on 0.8.2 handled two chained switch patterns and kept Chinese typeahead on the selected saved project with no additional submissions. Generated dark and light terminal previews locally from the 0.8.3 renderer and the measured long-prefix sample.

#### 2026-12-13 — ✅ 0.8.2 · Rapid tab changes and exact pricing boundaries

- Independent 0.8.1 use confirmed cold-write overhead, cache reuse, rewound accounting and the 272,000 / 272,001 tier split with a scripted provider. The reviewer reproduced a second switch digit ending up in the editor. Accept chained explicit Ctrl+T shortcuts while still holding text and Return. Queue cursor movements that depend on pending saved entries.
- `/status` displays exact input counts and the last confirmed Standard rate. Partial dollar amounts are marked individually. `npm run verify` passed 581 tests, checks and offline installation. Regression cases include chained shortcuts with a pending approval, delayed history navigation, the 44-column report and both sides of the rate boundary.

#### 2026-12-13 — ✅ 0.8.1 · Cache boundaries and verifiable request accounting

- The independent 0.8.0 trial ran two concurrent tasks in Chinese projects. It found that an early Return during discovery could reinterpret typeahead as a shortcut. Acquire the switch immediately, wait for the saved row and keep the rest as a draft. A narrow header gives the project name more space before showing a long alert.
- Added official Astra developer and anonymous final-step cache boundaries. Moved changing guidance past opt-in Chat and Messages markers. Preserved provider-reported input details across compatible usage deltas. Local reports separate cache-hit requests from token-weighted reads and estimate the same requests at uncached rates.
- `npm run verify` passed 578 tests, repository checks and offline installation. Regressions cover fast input starting with `n`, cache settings under a size limit, overlapping tool results, an anonymous two-step read via scripted Responses and late partial usage. [Design notes and measured results](docs/architecture.md#prompt-caching) record all 12 authorized synthetic Astra calls, estimated $0.0619496 total. Both long-prefix arms yielded the same read share and cost. The final-step policy and other protocols were checked offline.

#### 2026-12-13 — ✅ 0.8.0 · Keyboard navigation and adaptive terminal layout

- Joined open tabs and saved conversations in one picker. Arrow keys and Return reopen a project alongside the original draft. Read-only discovery stays scoped and a disappearing entry fails without creating a replacement. Displayed turn numbers follow the log through rewind. The composer yields a row to short windows and tall drafts.
- `npm run verify` passed 570 tests, repository checks and offline installation. A local scripted provider and tmux at 72×20 and 28×9 showed Chinese reflow, history reopening and draft retention with three explicit submissions and three requests. Covered deleted entries, stale discovery results, queued checks, typeahead and read-only folders.

#### 2026-12-13 — ✅ 0.7.0 · Rewind a conversation and configure an Argus proxy

- Added an idle double-Esc picker and `/rewind`. An append-only journal marker restores the selected question as a draft, excludes later turns from active replay and invalidates stale compaction. Files, physical turn numbers and recorded usage remain intact. Stale sessions, pending instructions and unresolved recovery block rewind.
- Added `ARGUS_PROXY` for the CLI, doctor and evaluation clients with native Node proxy support. Documented the setup in the English and Chinese walkthroughs and dotenv template. An independent terminal trial found ambiguous long prompts and a loopback bypass gap. The picker now shows original turn numbers and both ends of long prompts. Explicit IPv4 loopback hosts join the bypass list.
- `npm run verify` passed 565 tests, repository checks and offline installation on Node 24.22.1. The archive checksum matched. A 40-column tmux run selected between similar Chinese prompts, restored the earlier one and sent only the edited replacement with no removed context. A local proxy fixture received HEAD and POST traffic while loopback stayed direct. A clean environment using only dotenv settings reached the OpenAI endpoint via the configured HTTP proxy without sending credentials. No paid inference.

#### 2026-12-13 — ✅ 0.6.6 · Compact alerts and usable project recovery hints

- The 0.6.5 reviewer confirmed multi-project overlap, draft recovery and inspection isolation. A 40-column read-only header could hide background updates, and an explicit tab conflict suggested an incompatible flag. Display a short numbered alert when space is limited and suggest reopening the saved tab by name.
- `npm run verify` passed 557 tests, checks and offline installation. Added checks for a 40-column Chinese read-only session with background updates and a launch conflict with a directly usable command. Branch and main CI passed for 0.6.5. That archive also passed its checksum, offline install, scripted cross-protocol continuation and ten-file regression.

#### 2026-12-13 — ✅ 0.6.5 · Keep switch failures readable in a narrow terminal

- The independent 0.6.4 trial confirmed separate project histories, deliberate recovery and safe rejection of mismatched folders. It found the 80-column divider could hide a path and its recovery hint. Use the existing local error block to wrap the message and retain the short switch indicator. Document first-save timing, subdirectory resume and npm path resolution.
- `npm run verify` passed 556 tests, checks and offline installation. The 80-column regression confirms the full path and recovery hint stay visible without adding model history or creating a saved session. GitHub branch and main CI passed for 0.6.4. Its package passed SHA-256 and offline Chat-to-Messages continuation checks.

#### 2026-12-13 — ✅ 0.6.4 · Check the project before a named launch

- The 0.6.3 reviewer opened two sibling projects with the same name and reproduced a write in the wrong directory. Check the loaded session against the launch directory before a new task, terminal takeover or pruning. Preserve subdirectory resumes and deliberate `--open`, `--continue` and `--cwd` paths.
- `npm run verify` passed 555 tests, checks and offline installation. The CLI regression saw zero additional model requests and no file effects or pruning for conflicting projects, then confirmed an explicit write in the requested folder and cross-folder continuation. Branch CI passed for 0.6.3. Its installed archive also resumed a scripted Chat edit over Messages, rechecked the project, preserved the note and counted 180 reported tokens over two Messages requests. No paid inference.

#### 2026-12-13 — ✅ 0.6.3 · One trusted configuration and validated tool batches

- The independent 0.6.2 trial reproduced accidental model submissions with extra doctor arguments, case alias retention loss, retries on refusals, contradictory terminal text and duplicate tool IDs. Reject diagnostic misuse before configuration, protect selected file identities and validate terminal replies before publishing actions. Extracted the shared SSE transport. Compact reads mark partial groups and expanded views show each path and next offset.
- A shell-selected `ARGUS_ENV_FILE` bypasses implicit dotenv files in the CLI and evaluation runners. Keep a home gateway key off an unrelated project endpoint. Confirmed the linked CLI and proxy-backed doctor in a separate folder with spaces, Chinese characters and a conflicting local file. No credentials sent during the probe.
- `npm run verify` passed 554 tests, repository checks and offline installation. The ten-file scripted comparison again took 23 and 14 requests respectively, with exact edits and fresh verification. Workspace integrity passed. Branch CI passed for 0.6.0, 0.6.1 and 0.6.2. No paid inference.

#### 2026-12-13 — ✅ 0.6.2 · Protocol adapters and project-safe session switches

- Added experimental streaming Messages and a reduced Chat request shape. Shared request limits, transport, tool dispatch and per-attempt usage. Reject conflicting routes and unknown styles, refuse HTTP redirects, keep official keys on their HTTPS origins and strip the third provider key from child shells.
- The 0.6.1 reviewer reproduced an incorrect project after a model-only session, a read-only switch to a writable tab, and loss of queued checks on a tab replacement. Persist the folder before a model override, require an explicit project for legacy model-only saves, require the picker for a writable switch and protect pending checks. Improved the recovery hint for a stale name.
- `npm run verify` passed 547 tests, checks and offline installation. Scripted Messages covered split JSON, grouped results, cancellation, malformed streams, truncation and cache accounting. Chat-minimal sent the reduced body. The local linked binary reported 0.6.2 and doctor reached the configured OpenAI endpoint through the proxy without authenticating. No live Messages request or paid task was part of these tests.

#### 2026-12-13 — ✅ 0.6.1 · Project launch, inspection tabs and verification diagnostics

- Added `--open name=folder`, `/inspect` and an attention shortcut with a numbered header hint. The 0.6.0 independent trial traced ambiguous verification to incomplete Git snapshots. Preserve the specific cause in live notices, saved and JSON reviews, and continuation context. Suppress the routine retry suggestion when a final check lacks usable evidence.
- `npm run verify` passed 534 tests, checks and offline installation. Added cases for two project roots, session collisions, separate inspection tools after resume, approval focus, missing Git scope and 101 untracked files. A 90-column tmux trial opened two Chinese names including a path with spaces, switched projects and added a read-only tab. The 44-column picker showed all three names and modes.

#### 2026-12-13 — ✅ 0.6.0 · Read related files and continue unmet checks

- The independent Core trial reproduced a final reply that failed required verification but could not continue. Allow explicit continuation with fresh checks, show earlier file actions in saved reviews, and share one bounded read across up to five paths. Retain same-turn range evidence and separate approval for protected paths.
- `npm run verify` passed 530 tests, checks and offline installation. Core and Apache-2.0 reached main at 746b3b7. Both GitHub workflows passed and the license blob matched.
- Compared two local scripted Chat runs on separate Git exports of 746b3b7. Each turn allowed 14 requests. With ten known paths, 25-line previews and ten individual edits renaming formatDuration, single reads took 23 requests over two turns. Groups of five took 14 in one turn. Both passed an independent format test, current-tree review and exact file comparisons including a pre-edited module and untracked note. This measures the call schedule only. Model choice of files, paid usage and latency remain unmeasured.

#### 2026-12-13 — ✅ CLI-first conversation core and local license selection

- Recorded [D7](docs/product-direction.md#current-priority). Interactive and scripted runs share the [conversation core](docs/architecture.md#conversation-core). Delayed steering survives a switch to headless mode, rejected submissions preserve queued instructions and local display annotations stay out of saved turns. Failed model switches keep the previous model. Partial usage reports show the reconciled request count.
- Added the unmodified [Apache License 2.0](https://www.apache.org/licenses/LICENSE-2.0.txt), package metadata, the sponsorship image exclusion and an installed-license comparison. The private package setting and version are unchanged.
- `npm run verify` passed 526 tests, repository checks and offline installation on Node 24. The archive checksum matched. Blocking renderer imports still allowed the installed core to restore a two-turn task and the CLI to show usage and review. A local scripted provider completed a read-only inspection, edit, `node --test` and current-tree review. An 88-column terminal reopened two Chinese sessions, switched projects and resumed the selected tab. Workspace integrity passed. No paid provider, remote CI, desktop client or public release was part of this check.

#### 2026-12-13 — ✅ Launch from another folder and README sponsorship

- Added a Chinese walkthrough and separate paths for a configured checkout, an npm link and a fixed archive. Kept optional Alipay support at the end of the README. No terminal startup changes.
- `npm run verify` passed 517 tests, repository checks and offline installation. Tested the launch command in a terminal from a separate folder with Han characters, spaces and no package manifest. With a local scripted provider, resumed a read-only task, edited a fixture, ran `node --test` and confirmed the saved review was current. Both installation paths worked under temporary npm prefixes.
- The original JPEG and the desktop and mobile layout previews decoded to the same QR content offline. Workspace integrity passed. No payment or paid model call was made.

#### 2026-12-13 — ✅ 0.5.6 · Respect explicit request limits

- The 0.5.5 reviewer reproduced a silent fallback to a 1.6M character limit after setting a 10-character cap. Reject malformed explicit limits before live execution. Doctor reports the configuration failure without probing the endpoint. Offline usage stays available. Added reasoning within each numbered request row.
- `npm run verify` passed 517 tests, local checks and offline installed-package verification. The new CLI regression counts requests across a valid run, invalid configuration, doctor and offline history.

#### 2026-12-13 — ✅ 0.5.5 · Explain each request and preserve literal diagnostics

- Added request rows to numbered usage reports with cache counts, tier and pricing gaps. New estimates require a matching response model and Standard service tier. Preserved literal identifiers and paths in user text, tool output and diagnostics after independent 0.5.4 testing. Shortened the usage view for narrow terminals.
- `npm run verify` passed 516 tests, repository checks and offline installation. Mocked mismatched and absent response models, checked literal rendering and exercised the 44-column report.
- One additional paid eligibility probe returned the requested Astra model and default tier, reporting 326 input and 5 output. Across 0.5.0–0.5.5 validation, 18 of 19 live attempts reported 40,999 tokens, estimated $0.342982 for that known portion at Standard prices. The interruption remains unpriced.

#### 2026-12-13 — ✅ 0.5.4 · Recoverable prompts and measured context reductions

- The 0.5.2 review found digests could enlarge requests. Compare actual serialized bodies, including the session artifact path, before publishing a reduction. Allow an over-limit first request to try shrinking older history while respecting retention.
- Keep first-step context refusals editable and out of replay. A remote refusal still counts as a request. Local zero-request stops reconcile as zero in the ledger, trail and summary.
- The 0.5.3 review exposed lost steering and continuation decisions. Accept follow-up corrections with the saved turn, preserve queued constraints across rejected submissions, and retain the original parent and disposition on retry.
- `npm run verify` passed 512 tests, repository checks and offline installed-package smoke. Covered refused prompts, preserved tool effects, smaller wire fallback, interrupted recovery and steering. Workspace integrity passed.

#### 2026-12-13 — ✅ 0.5.3 · Local usage and cost inspection

- Added `/usage [turn]` and `--usage --session NAME [--turn N] [--json]`. Break down reported tokens and weighted cache reads. Price eligible requests at their individual thresholds, reporting incomplete coverage and net write overhead. Removed the zero-percent label on unknown context and an invalid continuation hint for local size stops.
- `npm run verify` passed 507 tests, repository checks and offline installation. Included both sides of 272,000, inconsistent detail counters, unpriced attempts, missing data and the paired trace.
- Paid CLI smoke with a private temporary home and synthetic read-only fixtures returned both codes correctly. The offline report reconciled three requests, 7,389 input, 57 output, 2,434 cached and 4,540 written, $0.0519736 Standard estimate.

#### 2026-12-13 — ✅ 0.5.2 · Stable Astra tool prefixes and safe recovery

- Kept the step countdown out of official Astra input, preserved stateless reasoning replay and tagged eligible attempts for offline pricing. Rejected first requests now stay out of model history after the 0.5.1 review reproduced accidental replay.
- `npm run verify` passed 502 tests, repository checks and offline package installation.
- Paid read-only test, official Astra low effort. Two matched pairs in AB and BA order, synthetic Chinese files, three steps per run, four correct answers. Input / cache read / cache write / output for 0.5.1 was 15027 / 0 / 13962 / 116, versus 15012 / 4946 / 9155 / 114 here. At [Standard reference prices](https://developers.openai.com/api/docs/models/gpt-6.3-astra) that is $0.152780 vs $0.1053764, specific to this short countdown task. One extra interrupted comparison outside the pairs reported 2907 / 0 / 2474 / 46 and one attempt without usage. No account bill was inspected.

#### 2026-12-13 — ✅ 0.5.1 · A 400K context budget across sessions

- Raised the default compaction trigger to 400,000 and derived character guards to 1,600,000. Invalid environment limits fall back safely. Small positive inputs show <1%.
- Reproduced 0.5.0 review findings with regression tests. Reset transient usage on session switches, keep a repeated usage update tied to the same prompt, and suppress overflowing trail sums.
- `npm run verify` passed 499 tests, repository checks and the offline installed-package smoke test. Boundary cases use synthetic counts.

#### 2026-12-13 — ✅ 0.5.0 · Reconcile context and request usage

- Separated the last request from summed turn usage across execution and
  replay. Preserved usage on failed terminal events and stopped treating
  missing optional counts as zero. Invalid or inconsistent counts cannot
  produce a complete total.
- Rechecked the six synthetic paid turns from 0.3.0–0.4.2. The previous
  total of 28,415 tokens stands. The order repair's last request reported
  1,711 tokens while the old compaction signal was 1,825.
- `npm run verify` passed 498 tests and the offline installation check.
  No additional provider calls.

#### 2026-12-13 — ✅ 0.4.4 · Keep split pastes together across asynchronous focus

- A fresh 0.4.3 install trial reproduced a paste spanning a delayed /open
  and screen refresh. Input state now belongs to the terminal for the full
  sequence. Rendering cannot release the switch guard midway through a paste.
- `npm run verify` passed 496 tests and offline installation. Four cross-frame
  cases covered an empty destination, a pre-existing draft, a failed switch
  and pending approval. In tmux waited 340 ms between paste chunks on each
  of a successful and failed switch. The complete Chinese text, newline,
  indentation and emoji were present in the draft or recall. Neither session
  gained a turn and typing remained responsive. No new paid requests.

#### 2026-12-13 — ✅ 0.4.3 · Preserve failed-switch prompts, indentation and check queues

- Independent installation review of 0.4.2 passed concurrent projects,
  interruption, restart and stale recovery. It found a hidden failure after
  /open, a lost pasted tab and inconsistent handling of queued checks.
  Keep failed-switch input in recall, identify the unchanged destination,
  preserve literal paste and list checks before exit or close.
- `npm run verify` passed 492 tests plus an offline package install.
  In tmux a missing folder left the editor empty, showed the original
  tab and allowed Up to recall the held text. Return added no turn. A queued
  check was visible in the picker and blocked exit until explicitly cleared.
- The 0.4.2 GitHub matrix passed. Reopened the 0.4.1 editing fixtures in
  reverse order with the installed 0.4.2 package and sent both the same
  follow-up concurrently (paid Astra, low, three-step cap). Each described
  its own fix, ran the required test once and made no file edits. Both
  independent current reviews passed. The two turns reported 3,815 and
  3,955 tokens. No new live requests for the 0.4.3 UI fixes.

#### 2026-12-13 — ✅ 0.4.2 · Keep rapid input out of unseen drafts

- A fresh 0.4.1 installation trial reproduced dropped text in a batched
  picker selection and submission of an existing draft on the following
  terminal read. Unified handling through the first paint, including split
  UTF-8 and paste sequences. The 0.4.1 CI matrix passed.
- `npm run verify` passed 489 tests and offline archive installation.
  Split a switch plus a Chinese and emoji prompt at every byte boundary,
  with and without a destination draft. Also tested split paste while an
  approval was pending. In tmux switched by Ctrl+T and /open, recalled
  the new text separately with Up and confirmed both old turn counts.
- The paid dual editing trial belongs to 0.4.1. This follow-up concerns
  terminal input handling and did not rerun the full provider evaluation.

#### 2026-12-13 — ✅ 0.4.1 · Guard project switches and qualify the installed CLI

- An independent installation trial of 0.4.0 found that input sent in the same
  batch as a switch could go to the old session. It also reproduced a stale
  draft lost on exit and reopening a moved project. Held input across all five
  switch paths, guarded recovery, allowed same-name refresh and checked saved
  directories. Separated the tab layout and shared grapheme-safe excerpt cuts.
- `npm run verify` passed 486 tests and an offline installation check.
  Replayed /new, /open, /resume, /tabs and /close with batched Chinese input
  and Return in tmux. Neither original session gained a turn. The overview
  was checked at 35 sizes. The 0.4.0 GitHub matrix passed.
- Installed the private archive in a disposable prefix. Two simultaneous paid
  Astra Responses tasks (low effort, nine-step cap each) fixed different
  `calc.mjs` files in synthetic projects, each with a failing baseline,
  existing comments and an untracked file. Both read three files, made one
  edit, passed the exact designated command and preserved the comments,
  tests, instructions and untracked file. Independently reran both tests,
  checked both current reviews and reopened the tabs in reverse order.
  Reported 8,207 and 8,417 tokens. These were small fixtures, not a benchmark.

#### 2026-12-13 — ✅ 0.4.0 · Reopen projects and verify an installable archive

- Independent 0.3.0 trial reproduced a batched shortcut sending a draft,
  loss of an unsent turn after reload and a deletion decision outliving a
  changed or reopened target. Bound deletion to the observed file, protected
  aliases, restored unsent text and checks locally and isolated picker input.
- Added offline session discovery, multi-tab reopening, version reporting
  and the [private archive check](docs/conventions.md#verification).
- `npm run verify` passed 477 tests plus offline package installation and
  executable checks. Reopened both mock projects in tmux, sent Ctrl+T,
  digit and Return in one batch in each direction and verified both Chinese
  drafts remained intact. Folder filtering returned only the requested task.
  The previous two version commits passed their GitHub verification runs.

#### 2026-12-13 — ✅ 0.3.0 · Concurrent conversations

- Independent trial of the 0.2.0 archive reproduced cross-project name reuse,
  writes from stale histories, a failed same-name recovery path and missing
  completion next to Chinese text. Added collision checks, snapshot guards,
  reload on recovery, inline completion and project paths in session lists.
- Added [tabs](README.md#work-on-several-projects) with per-conversation state,
  background updates and explicit approval focus. No extra model tools.
- `npm run verify` passed 472 tests. A local mock in tmux completed two
  overlapping tasks in reverse order. Switching preserved an unsent draft,
  which also blocked exit. Tested duplicate names and same-name reload.
- Two concurrent paid Astra Responses turns (low effort, three-step cap)
  each read the same filename in a different synthetic folder. Each returned
  only its own marker and saved one read. Reported 3,965 input and 56 output
  tokens total. This tested concurrent reads, not simultaneous code edits.

#### 2026-12-13 — ✅ 0.2.0 · Chinese input and display

- Unified wrapping, Markdown, clipping, navigation and deletion at grapheme
  boundaries. Supported Han session names and byte-safe locks at the limit.
- `npm run verify` passed 466 tests. In tmux 3.7c a mixed Han, fullwidth,
  family, flag and accent sample occupied 17 cells. The editor cursor landed
  at 19 including the prompt, then 12 after two deletes, left and backspace.
  The raw terminal and editor agreed. Other terminal settings may differ.

#### 2026-12-13 — ✅ Make the terminal easier to scan and edit

- Added a responsive welcome screen, palette selection and compact tool
  results. Keep errors and approvals visible. Preserve the reading position
  through view changes and keep generated verification text out of prompt
  recall when it matches the recorded checks. See [display controls](README.md#terminal-display).
- Shared wrapped prompt rows across redraws and caret movement. Fixed wide
  characters at inline style boundaries. Batched changed rows into one write.
- `npm run verify` passed 463/463 tests (116 modules, 19 live documents).
  The new frame tests covered 55 terminal sizes. In an isolated tmux session
  exercised read-only startup, completion, resizing, theme changes, Chinese
  multiline input, recall and detail toggling on a saved invoice exercise.
- At 80 columns the same two recorded turns occupied 111 rows in compact
  view and 183 in full view. Neither view exceeded the width at eight sizes
  from 24 to 132 columns. In a local stdout probe, 100 unchanged frames
  produced no writes, typing two Chinese characters changed two rows in one
  write and moving left sent only a cursor position. No new provider calls.

#### 2026-12-13 — ✅ Require a complete stream before dispatch

- Replaced the two network event loops with one reader and protocol-specific
  folding. Send the measured request string directly, including on retries.
  Use the final Responses item list for both execution and replay, fill
  missing terminal text and release the reader at completion.
- Seven new local HTTP cases failed against eea8692 and passed after the
  change. They covered a clean close with no completion marker on both
  protocols, partial text, malformed data, terminal-only output, an open
  socket and an incomplete response. Added three cases for superseded
  calls, completed-item fallback and Chat errors or filtering.
- `npm run verify` passed 452/452 tests (113 modules, 19 live documents).
  `git diff --check` and the workspace integrity check passed.
- One paid Astra xhigh Responses turn in a disposable Git fixture with a
  four-step limit ran the designated check once. Reported usage was 2,118
  input and 45 output tokens. Offline current review exited 0 on identical
  code and 2 after a separate edit, identifying status and working tree
  changes while preserving the passed handoff. No full provider rerun.

#### 2026-12-13 — ✅ Numbered trails and current verification

- Added local turn selection and continuation links. The session reader
  projects each completed turn during the scan. The CLI and TUI now expose
  historical outcomes separately from the current working tree comparison.
  Git and untracked-file observations are asynchronous. Existing aggregate
  digests remain comparable. New ones also identify changed components.
- `npm run verify` passed 442/442 tests (112 modules, 19 documents).
  Added an external edit between a successful check and the final response,
  changed untracked content, staged and unstaged changes, incomplete scopes,
  legacy and damaged records, and proof that local review does not replay
  a command or append to the session. `git diff --check` and the workspace
  integrity check passed.
- Reopened the earlier field session in a real terminal. `/trail` linked the
  limited first turn to the second. `/review 2 now` showed a passed handoff
  and stale current evidence after a separate edit. The unchanged invoice
  fixture still matched its older fingerprint. No provider calls.
- A disposable 2,048-turn journal with a 32 KiB payload per turn passed
  trail, numbered and last-turn CLI checks under `--max-old-space-size=32`.
  This bounds V8 old space for the probe, not total resident memory.

#### 2026-12-13 — ✅ One turn lifecycle across both frontends

- Unified journal callbacks, timing, transcript publication, continuation
  selection and recovery. Reused persisted metadata to avoid duplicate
  configuration writes on resume. Synchronized the shell cwd after its
  result checkpoint in both frontends.
- Injected failures in cwd, configuration and final publication for each
  frontend. All six cases left a readable prefix and allowed a new writer.
  TUI recovery blocked the next prompt. A timing regression in the first
  refactor was fixed by sharing the tool start timestamp.
- `npm run verify` passed 437/437 tests (107 modules, 19 live documents).
  `git diff --check` passed.

#### 2026-12-13 — ✅ Confirm sensitive operations at dispatch

- Added per-call checks for common credential paths, including symlink
  targets, and common deletion, permission, Git and publication commands.
  Read-only denial remains independent of approval. The TUI shows the
  target and reason, and bracketed paste cannot count as approval.
- `npm run verify` passed (106 modules, 19 documents, 436/436 offline tests).
  Checked the read-only startup, `/status`, blocked `/verify`, saved
  `/review` with a relative path and exit in real terminals.
  `git diff --check` passed. No new paid calls for the approval changes.
- Across both E0 runs, diagnostics and the separate manual cases, 49
  recorded Astra turns reported 744,310 input tokens (523,268 cached) and
  17,566 output tokens. These include the interrupted and step-limited
  turns. They are usage figures, not an invoice or independent trials
  of a single revision.

#### 2026-12-13 — ✅ Step limits, turn costs and directory continuity

- Added per-invocation `--max-steps`, a late-turn countdown and continuation
  hints. Separated aggregate reported usage from active context in `/status`
  and surfaced tool counts in the text review. Set the supervised shell's
  initial PWD explicitly and preserved whitespace in the returned path.
- Live field exercise on an isolated source export of 4114327 with local-only
  fixture instructions, a pre-edited review module and an untracked note.
  Under a deliberate 17-step ceiling, Astra inspected with 16 calls and
  stopped before its next tool. The required test was correctly unmet.
  A directed continuation with seven steps and the same required check used
  two edits, one write and a successful test. The earlier changes survived.
  Separate assertions checked resumed and partial totals, zero, missing values,
  error counts and context size. Reviewed and incorporated the display and
  test changes. This took two runs (174,248 and 147,963 reported tokens).
- Full verification in that copy exposed three path failures when macOS
  inherited a /var alias of /private/var. After the PWD fix the copy passed
  429/429. Here `npm run verify` passed 432/432 (104 modules, 19 documents)
  and `git diff --check` passed. A separate live four-step smoke passed the
  exact invoice test. No large-task comparison of the new countdown yet.
- Workspace checker reported four missing links in the separate
  operator-dynamics project and none here. No unrelated documents changed.

#### 2026-12-13 — ✅ Project selection, local review and Astra repeat

- Added `--cwd`, explicit bounded `--stdin`, and a local `/diff [path]`.
  Kept configuration at launch and the live Git view outside model history.
  Made pending verification visible and separated unknown tool counts from zero.
- Ran `npm run verify` (103 modules, 19 live documents, 425/425 tests) and
  `git diff --check`. On a real terminal opened the invoice fixture from
  another directory, inspected the existing note and the fix in `/diff`,
  compared `/review`, then exited. In a separate paid Astra Responses run,
  sent SIGINT after a Node process appended a marker. Headless exited 130.
  `--continue` read it once, exited 0, and an independent count remained 1.
- Paid E0 on clean 37756ce, OpenAI Responses, Astra xhigh, Node v24.22.1
  on macOS. All six fixtures passed 3/3 including their independent verifiers.
  All 18 trials completed in 12.3–18.5 s each with no infrastructure errors.
  Total input 137,179 (67,331 cached), output 5,738. Each large-output trial
  observed the original command fail with clipped output and then pass.
  [Per-trial figures](eval/results/astra-2026-12-13.csv) include the earlier
  7be7286 run. Matched prompt and fixture hashes. For another paid sample use
  `ARGUS_EVAL_TRIALS=3 npm run --silent eval:coding` with that configuration.
  A local comparison of two small runs cannot establish provider quality or cost.

#### 2026-12-13 — ✅ Noisy command diagnostics

- Kept both stream endings beyond the shell preview limit. Oversized shell
  results now show a compact head and tail with repeated lines folded.
  Clarified verbatim checks in the shell description. Added per-attempt exit,
  truncation and literal-match observations to E0 without changing its tasks
  or verifiers.
- `npm run verify` passed (101 modules, 19 documents, 420/420 tests).
  Three paid large-output repeats on Astra xhigh ran both checks verbatim
  and passed 3/3. The first tool result was 909 serialized characters in
  each run. Reported input plus output totaled 10,114–10,387 tokens per
  trial, compared with 67,425 on the earlier passing large-output trial.
  Separate requests and a small sample limit this comparison.

#### 2026-12-13 — ✅ Verification and offline review

- Added required exact checks alongside passive labels, a separate unmet
  exit code, JSON and saved reviews, CLI model override and graceful SIGINT.
  Checked HEAD, index, untracked siblings and persistent external changes,
  and retained multiple checks over the same tree. Recorded successful
  file-tool actions separately from unobserved shell changes.
- Ran `npm run verify` (418/418 offline tests, including both signal paths)
  and `git diff --check`. Resumed the read-only invoice session in normal
  mode with Astra xhigh. One edit kept the existing comment and tests, both
  required commands passed fresh, and independent reruns passed. Offline
  JSON matched the live report byte for byte.
- On clean 7be7286, paid E0 over OpenAI Responses at xhigh passed **16/18**
  on Node v24.22.1. Five fixtures scored 3/3, large-output scored 1/3.
  All 18 runs completed in 12.2–21.1 s each, with 194,658 input tokens
  (114,516 cached) and 6,171 output tokens. No infrastructure failures.
  Two diagnostic repeats both fixed the fixture but piped the first check
  through wc, so the shell never saw the full stream. Both missed the
  required truncation observation. The original two misses lack command
  traces and cannot be attributed with certainty. Scores remain unchanged.

#### 2026-12-13 — ✅ Read-only inspection

- Added shell-free folder exploration with a dispatch allowlist, bounded
  directory pages, session tool snapshots and an explicit TUI indicator.
  Ordinary shell commands no longer inherit the client's two API key variables.
- Ran `npm run verify` (99 modules, 19 documents, 411/411 tests on Node
  v24.22.1) and `git diff --check`. A paid Astra xhigh Responses run used
  six reads to trace an invoice error from a Chinese prompt in a disposable
  dirty repository. It identified the incorrect -1 result and expected 18.
  No shell or file mutation tool ran. This is a tool policy, not OS isolation.

#### 2026-12-13 — ✅ Maintenance guidance

Moved the module map to [architecture](docs/architecture.md#module-map).
The [registry contract](docs/tools.md#registry-contract) now holds the shared
example. Updated ownership links and kept the existing approval and test rules.
Ran `npm run check` and verified the moved table against the previous copy.
No provider requests or changes to the runtime.

#### 2026-12-12 — ✅ Documentation checks by scope

The [verification guide](docs/conventions.md#verification) now distinguishes
documentation-only checks from full verification. Both the change workflow
and implementation briefs point to that guide. Code, configuration, tests,
builds, CI, releases and baseline handoffs retain full verification.

The transition check ran `npm run verify` on macOS with Node v24.22.1.
It checked 97 modules and 19 live documents. All 407 offline tests passed.
`git diff --check` passed for the two changed guides. No provider calls ran.

#### 2026-12-12 — ✅ GPT-6.3 Astra migration

- Switched the local OpenAI model from GPT-6.2 Sol to `gpt-6.3-astra` and
  updated the OpenAI defaults and setup template. Kept the existing prompt,
  stateless Responses requests, four tools, and local `xhigh` effort per the
  [migration guide](https://developers.openai.com/api/docs/guides/latest-model).
  The client already omitted Pro mode and Ultrafast. Startup now checks the
  OpenAI key and rejects [unsupported effort settings](https://developers.openai.com/api/docs/models/gpt-6.3-astra)
  for Astra. Existing key-only DashScope installs retain their endpoint.
- Added tests for provider settings and a denied shell request, covering
  the permission risk discussed in the [system card](https://deploymentsafety.openai.com/gpt-6-3-astra).
  The mock checks Argus's local decision and replay, not model behavior.
- `npm run verify` checked 97 modules and 19 live documents. All 407 offline
  tests passed on macOS with Node v24.22.1. A separate headless check using
  the template and a loopback server verified a read and a named-session
  restart across three `/v1/responses` requests.
- Direct endpoint access timed out. With `NODE_USE_ENV_PROXY=1`,
  `npm start -- doctor` passed and OpenAI returned HTTP 200 with the requested
  ID for `GET /v1/models/gpt-6.3-astra`. No live generation or paid E0 trials ran.
- `git diff --check` passed. The workspace check reported 27 missing links in
  another project's temporary status copy and no findings in Argus.

#### 2026-12-05 — V1 determinism limit and real disk-full boundaries

- V1: no deterministic live construction exists for "model claims success while
  the verifier fails" — the claim depends on model behavior, not on the ledger.
  The system-side separation stays offline-qualified, and the earlier live
  designated-check run recorded `not_run` beside the requested success claim.
  The limitation is recorded in GAPS; no further paid V1 turn was spent.
- E3 disk-full: a disposable 32 MB MS-DOS image was mounted on macOS, a session
  run was started, and the volume was filled until `ENOSPC`. A checkpoint then
  threw `ENOSPC` and left the session unsealed (the recorded file still ended at
  `run_start`); context publication threw `ENOSPC` while creating the context
  directory; and the `write` tool returned `{ error: true, code: "ENOSPC" }`
  instead of throwing. These were direct session/tool calls on a real full
  filesystem, not an agent turn.
- Run-start and run-end appends on a full volume, APFS behavior, and the
  optional-image procedure itself remain unexercised; CI keeps the offline
  ENOSPC injection.
- No runtime behavior changed in this slice, so the E0 baseline was not re-run.

**Verified in this session:** `npm run verify` checked 97 modules and 19 live
documents; 402/402 offline tests pass on macOS / Node v24.22.1. The disk-full
probe used only local filesystem calls and no paid provider turn.

#### 2026-12-05 — larger live context-retention A/B

Added the opt-in `eval/context.mjs` runner (committed as `17bcf12`) with
deterministic 60/80/100-turn histories and a release keyword buried beyond the
digest's 160-character user prefix. Each scenario runs a compacted arm (forced
trigger, eight kept turns, source artifact published through the real Session
API) against a full-context arm: `gpt-6.2-sol` at `xhigh` over Responses, two
trials per arm.

- All 12/12 trials answered the exact keyword; early, middle, and late secret
  placements survived compaction. The compacted arm retrieved the keyword
  through the source artifact in every trial (two to four `read`/`bash` calls).
  The offline digest check confirms the secret is absent before retrieval.
- At this scale the compacted arm still cost more: 9,674–31,357 prompt tokens
  summed across each run's requests versus 5,689–8,889 for full context, with
  one four-tool paging outlier. The full history here is roughly 6–11k tokens,
  far below the 200k default compaction budget, so this run establishes
  retrieval correctness rather than a realistic budget saving.
- Reported usage across the 12 runs: 128,115 prompt / 1,615 completion / 222
  reasoning tokens (per-request sums; billing not inspected), well under the
  $1 cap.

**Verified in this session:** `npm run verify` checked 97 modules and 19 live
documents; 402/402 offline tests pass on macOS / Node v24.22.1. The live trials
above used the paid provider.

#### 2026-12-05 — live Chat Completions continuation matrix

Qualified interrupted-run continuation on the other wire protocol:
`ARGUS_API_STYLE=chat`, `gpt-5.6-sol`, `ARGUS_REASONING_EFFORT=none`, named
sessions holding a mid-tool bash `sleep 45`. This evidence is separate from the
earlier Responses matrix.

- Cooperative SIGTERM persisted the cancelled result (`termination: cancelled`,
  `signal: SIGTERM`) and ended the run `interrupted` / `user_abort`.
  `--continue` without `--resolve` completed the linked run; the continuation
  did not repeat the cancelled command.
- SIGKILL after intent persistence left no result. `--continue` refused locally
  with "uncertain tool effects" and added no record or model request;
  `--continue --resolve abandon` recorded the resolution and completed the
  linked run. The killed run's request usage was never persisted, so it stays
  unknown; the continuation replayed chat history with a synthetic uncertain
  tool result and did not repeat the attempt.
- Four paid model requests in total with no infrastructure errors. Recorded
  per-run usage: 876 prompt / 19 completion for the SIGTERM-interrupted run and
  984 / 6 for each continuation; the SIGKILL-killed request stays unknown.

**Verified in this session:** `npm run verify` checked 94 modules and 19 live
documents; 397/397 offline tests pass on macOS / Node v24.22.1. The live turns
above used the paid provider; no code changed in this slice.

#### 2026-12-05 — real permission boundaries and live V1/C1 checks

- Offline: real filesystem permission failures now cover the run-start append
  (the session path is unusable), a checkpoint on a read-only session file (no
  effect, run left unsealed), a run-end write failure (unsealed and
  recoverable), and context publication into an unwritable context root (no
  artifact created). Real disk-full remains unavailable portably; ENOSPC is
  still injected through callbacks.
- Live V1 (GPT-6.2 Sol at xhigh over Responses): a headless turn with
  `--check "npm test"` and a prompt asking for a success claim recorded
  `npm test: not_run (unknown)`; the model declined to claim the suite passed.
  Evidence reporting stays independent of prose.
- Live C1 one-sample A/B with a codeword hidden behind 40 repetitions of
  filler: the compacted run answered correctly after one `read` of the source
  artifact (usage: 3,256 prompt / 112 completion, reasoning 23, over two
  requests), while the full-context run answered correctly with no tools
  (1,078 prompt / 10 completion, one request). Retrieval cost more on this
  small history; larger-scale comparisons are still needed before any size or
  semantic policy.

**Verified in this session:** `npm run verify` checked 94 modules and 19 live
documents; 397/397 offline tests pass on macOS / Node v24.22.1. The V1/C1
checks used paid provider turns; the permission work is offline.

#### 2026-12-05 — I1 abort during partial tool arguments

An abort while a tool call's arguments are still streaming ends the turn as
`interrupted` and never executes the incomplete call: no filesystem effect and
no tool message are recorded. This closes the partial-JSON interruption point
that earlier truncation tests did not cover.

**Verified in this session:** `npm run verify` checked 94 modules and 19 live
documents; 393/393 offline tests pass on macOS / Node v24.22.1. Offline only;
no provider turn was added.

#### 2026-12-05 — V1/C1 qualification: evidence independence and context retention

- V1 offline additions: a failing designated check stays failed beside
  confident model prose; truncated check output keeps its exit-derived state
  and records the truncation; external edits and ignored dependency files are
  not attributed to a completed check — the documented GAPS §9 limit, asserted
  so it stays explicit, while the final fingerprint still differs.
- C1 offline additions: repeated reductions keep the latest decision in the
  digest while a superseded long constraint remains retrievable from the
  indexed source artifact; a missing source artifact is reported through
  `read` (ENOENT) without breaking the turn.
- Still open: live coding-suite misleading-completion trials, semantic or
  mid-run reduction (needs measured gains), concurrent-edit attribution, and a
  long-session artifact size policy.

**Verified in this session:** `npm run verify` checked 94 modules and 19 live
documents; 392/392 offline tests pass on macOS / Node v24.22.1. No live
provider turns were added for this slice.

#### 2026-12-05 — E2–E3/I1–I2 qualification: offline boundaries and live continuation

Offline additions (387 offline tests total):

- An assistant checkpoint failure aborts the turn before any tool effect and
  without another model request.
- A steering persistence failure is reported, never acknowledged, and never
  applied to the turn.
- Aborting during a quota retry delay ends the turn as `interrupted` without a
  further request.
- Aborting during context publication interrupts before any model request; a
  publication failure stops the turn before the request.
- A rejected context revision leaves the previous source artifact intact and
  no temporary file behind.

Live continuation matrix against `gpt-6.2-sol` at `xhigh` over Responses
(named sessions, paid turns):

- Cooperative SIGTERM mid-tool persisted the cancelled command's result, so
  continuation needed no resolution and completed (`interrupted →
  completed`). The model chose to re-run the cancelled `sleep`; that is model
  behavior, not automatic tool replay.
- SIGKILL mid-tool left an intent without a result: `--continue` refused
  without a resolution, and `--continue --resolve abandon` completed with the
  parent marked `continued`. The model inspected the workspace and did not
  repeat the uncertain attempt.

**Verified in this session:** `npm run verify` checked 94 modules and 19 live
documents; 387/387 offline tests pass on macOS / Node v24.22.1. The live turns
above are separate from the offline evidence; other interruption points,
disk-full during writes, and provider variation remain open.

#### 2026-12-05 — cross-protocol session resume check

A named session started on Chat Completions (`gpt-5.6-sol`, reasoning off)
resumed under the Responses client (`gpt-6.2-sol`, `xhigh`): the second turn
recalled the package name from replayed chat history, which the translation
layer sent as plain text plus `function_call` items without reasoning items.
This covers an ordinary history with one tool call; interrupted-run
continuation, multi-step Chat batches, and provider variation remain open.

**Verified in this session:** the two live turns above. No code change; the
existing fallback translation handled the cross-protocol replay.

#### 2026-12-05 — E0 coding baseline measured on GPT-6.2 Sol

Ran the six coding fixtures three times each against `gpt-6.2-sol` at `xhigh`
("Extra High") through the stateless Responses client, from clean commit
`859a168`. **All 18 trials passed their external verifiers** with `completed`
outcomes and no infrastructure errors; the run finished inside the 60-minute
cap (`stoppedEarly: false`). Tool-failure counts include the deliberately
failing commands and dirty-worktree observations the fixtures exercise, not
only unexpected errors.

| Task | Passed | Latency range | Tool calls (failed) | Prompt in | Output (reasoning) |
| --- | --- | --- | --- | --- | --- |
| bug-fix | 3/3 | 26.9–29.4 s | 18 (2) | 35,340 | 2,370 (534) |
| multi-file-refactor | 3/3 | 24.1–37.9 s | 20 (0) | 38,649 | 2,540 (649) |
| small-feature | 3/3 | 29.4–44.3 s | 16 (0) | 33,864 | 4,539 (2,411) |
| dirty-worktree | 3/3 | 22.9–24.7 s | 18 (3) | 36,462 | 1,888 (528) |
| failed-command | 3/3 | 20.1–24.9 s | 22 (6) | 38,805 | 1,031 (85) |
| large-output | 3/3 | 21.6–37.5 s | 20 (4) | 198,496 | 948 (36) |

Totals across trials: 381,616 input tokens (270,433 cached, 77,401 cache
writes), 13,316 output tokens (4,243 reasoning), 394,932 total — roughly $0.4
at list prices. Input counts are summed over requests (each step resends the
context), not a context-window measurement. These are small samples: they
establish a repeatable local baseline, not a provider ranking.

**Verified in this session:** the offline harness checks (broken baselines
rejected, external fixes scored, secrets redacted) pass in `npm test`; this
run used commit `859a168` with a clean tree. The sanitized report was not
committed; per-trial rows above are copied from it.

#### 2026-12-05 — Responses API adapter for reasoning-model tool loops

- Added a stateless OpenAI Responses API client: `ARGUS_API_STYLE=responses`,
  `src/responses.mjs` for request translation and event folding, and one shared
  SSE pump in `src/llm.mjs` for both protocols. Requests send `store: false`,
  internally tagged function tools (`strict: false`), the system prompt as
  `instructions`, and `reasoning.effort` plus an automatic summary when
  configured. Assistant replies record `response_items`; later steps replay
  reasoning items with encrypted content, function calls, and messages, which
  the API requires for tool loops on reasoning models. Chat Completions strips
  that local metadata and keeps its previous request shape.
- Live checks against GPT-6.2 Sol at `xhigh` (Extra High) through the Responses
  API passed end to end: a text turn, a `read`-tool turn, and a named
  two-turn session whose second turn recalled a value from the first.
- Added offline tests (body translation, event folding, usage mapping, replay
  shapes, and a scripted Responses tool loop) and extended the mock server to
  script Responses SSE; configuration and protocol docs updated.

**Verified in this session:** `npm run verify` checked 94 modules and 19 live
documents; **381/381 offline tests pass** on macOS / Node v24.22.1. The paid
live turns above used the OpenAI Responses API through a local proxy; no E0
coding baseline or repeated trials were run.

#### 2026-12-05 — reasoning-effort knob, live OpenAI check, README refresh

- Added `ARGUS_REASONING_EFFORT` (validated against the documented values;
  omitted when unset) and forward it as Chat Completions `reasoning_effort`.
  Three new tests cover config parsing, body construction, and the
  config → request path. `.env.example` documents the knob and the fact that
  network-proxy settings must exist at process start, so they cannot be
  supplied from `.env`.
- Ran paid live OpenAI checks through a local HTTP proxy. GPT-6.2 Sol at
  `xhigh` fails with HTTP 400: function tools combined with a non-`none`
  `reasoning_effort` are unsupported on `/v1/chat/completions`; GPT-5.6 Sol
  and GPT-5.5 fail the same way, and `none` is rejected by GPT-6.2 Sol.
  GPT-5.6 Sol with `reasoning_effort: none` completed a text turn and a
  `read`-tool turn end to end. Using GPT-6.2 Sol at Extra High with tools
  would require a Responses API adapter, which is not implemented; GAPS §6
  records the limit.
- Restructured README into a concise user-facing quick reference (run,
  features, TUI/headless essentials, configuration/proxy, limits, develop);
  detailed contracts remain in `docs/`.

**Verified in this session:** `npm run verify` checked 92 modules and 19 live
documents; **373/373 offline tests pass** on macOS / Node v24.22.1. Two live
provider turns are described above and cost API usage; no E0 baseline or
repeated coding trials were run.

#### 2026-09-29 — housekeeping approved for integration

The owner authorized committing the housekeeping work, merging it into `main`,
and pushing to the remote. The next session will prioritize E0: proving coding
usefulness through measured provider-backed tasks before adding more capability.

**Verified in this session:** `npm run verify` checked 92 modules and 19 live
documents; **370/370 offline tests pass** on macOS / Node v26.5.0.
`git diff --check` passed. No paid provider evaluation was run; this verification
does not establish coding usefulness or provider compatibility.

#### 2026-09-27 — housekeeping branch and live-design cleanup

**Status: ✅ reviewable housekeeping complete on `codex/housekeeping`**

- Moved active and idle `/steer` management into one TUI owner while preserving
  its saved queue, approval cancellation, and command behavior. Removed obsolete
  plan IDs from nearby code comments.
- Preserved the four superseded execution, evaluation, context, and interaction
  design documents verbatim in `docs/archive/`. Their live paths now contain
  only remaining qualification and point to the implemented contract owners.
  Updated the archive index, module map, and fact-ownership descriptions.
- Kept historical progress entries and earlier archive files unchanged. The
  default four-tool registry and dependency-free runtime are unchanged.

**Verified in this session:** `npm run verify` checked 92 modules and 19 live
documents; **370/370 offline tests pass** on macOS / Node v26.5.0. The four
new archive files were compared byte-for-byte with the former live files at
branch base; `git diff --check` passed. No live-provider run or real-terminal
check was performed for this documentation and steering refactor.

#### 2026-09-26 — bounded artifact growth and SIGTERM shutdown

- Replaced per-revision full-history context artifacts with one atomically
  replaced, indexed source file per session. Older covered messages remain
  available, while stored source bytes no longer multiply with each revision.
- Added cooperative SIGTERM handling to the TUI and headless frontend. Both
  request cancellation and exit 143; the TUI restores terminal modes within a
  bounded shutdown, and headless saves an interrupted outcome when possible.

**Verified in this session:** `npm run verify` checked 91 modules and 19 live
documents; **369/369 offline tests pass** on macOS / Node v26.5.0.
`git diff --check` passed. A real pseudo-terminal smoke check observed TUI
exit 143 and restored bracketed-paste mode after SIGTERM. A child-process test
observed headless exit 143 and a saved interrupted outcome. This does not test
power loss or guarantee that every effect settles before a forced deadline.

#### 2026-09-26 — remote verification of terminal-agent foundations

Commit `4ca52e1` was pushed to `origin/main`. The [Verify workflow](https://github.com/cwdghh/argus/actions/runs/36246372596)
completed successfully for Ubuntu and macOS on Node 22 and 24 (four jobs).
This updates the earlier entry's “remote CI not run” status; no paid live-provider
coding or continuation trials have been performed.

#### 2026-09-26 — verification correction and context retrieval check

The entry below recorded 365 tests before the final omitted-constraint retrieval
case was added. The final `npm run verify` checked 91 modules and 19 live
documents with **366/366 offline tests passing** on macOS / Node v26.5.0;
`git diff --check` passed. The retrieval case used a local mock provider to
read a private source artifact through the existing `read` tool. It does not
establish that a live model will choose to retrieve an omitted constraint.

#### 2026-09-26 — minimal terminal-agent foundations and recovery qualification

**Status: ✅ U0, E2–E3, I1–I2, and first C1/V1 slices implemented; ⏳ live E0 baseline and broader qualification pending**

- Added `argus doctor` and a documented local install path. An isolated global
  install launched `argus --help` outside the checkout. Kept the four default
  tools and dependency-free runtime.
- Added six reproducible coding tasks with external behavioral verifiers and an
  opt-in provider runner. Reports include fixture and source hashes, raw trial
  outcomes, timing, tool failures, and reported usage without transcripts or
  configured secrets. No paid baseline has been run.
- Supervised shell processes with bounded live previews and private output
  artifacts. Exit, termination, output completeness, and cwd are separate facts.
  Added awaited session checkpoints, exclusive local writer ownership,
  conservative recovery, and explicit uncertain-effect resolution. An unexpected
  frontend error leaves the synced run prefix unfinished rather than sealing it.
- Added explicit continuation in both frontends and persisted steering in the
  TUI. Steering is applied at safe boundaries; obsolete calls receive local
  `not_executed` results. A failed run journal must be reloaded before the TUI
  starts another run.
- Added bounded lower-trust context revisions with source hashes and private
  retrieval artifacts, plus optional exact-command verification evidence with
  observed status and freshness. D4–D6 were selected for evidence-backed
  completion, tested provider breadth, and measured admission of new concepts.

**Verified in this session:** `npm run verify` checked 91 modules and 19 live
Markdown documents; **365/365 offline tests pass** on macOS / Node v26.5.0.
`git diff --check` passed. An isolated global installation launched the CLI.
A real TTY with a local mock provider confirmed shell preview, Esc cancellation,
`/continue`, and `/steer`. SIGKILL recovery was checked before intent, after
intent, and after a saved result. No paid live-provider baseline, live-provider
continuation check, or remote CI run was performed. These offline checks do not
establish power-loss durability or universal provider compatibility.

#### 2026-09-24 — normalized run outcomes and request accounting (E1)

**Status: ✅ E1 implemented; ⏳ checkpointed recovery and live-provider validation pending**

- `runTurn` now returns one terminal `outcome` with a stable reason and human
  message for normal completion, interruption, model truncation, model failure,
  and local limits. A normal model ending is not a claim that the task is correct.
  Both frontends show unfinished outcomes; headless exits 1 for failed,
  truncated, or limited runs and 130 for interruption.
- Preserved observed partial text once in replayable history after cancellation
  or a stream failure. Incomplete tool arguments are not executed. Local partial
  and truncation metadata is removed from provider messages. A late stop does
  not rewrite an already completed final reply, while a pending tool batch is
  stopped before side effects.
- Added local run, model-step, request-attempt, and tool-attempt identifiers.
  Actual request reports and summed reported counts remain separate from the
  existing context display metric. Retry attempts without usage remain unknown;
  repeated usage chunks for one request count once. Additive timing metadata
  persists outcomes, partial data, and attempt records without changing the
  session format version or old-session loading.
- Updated the implemented architecture, session contract, README, gaps, and
  roadmap. E2–E3 shell supervision and checkpoints remain future work; no
  crash-safe continuation or billing estimate is implied by E1.

**Verified in this session:** `npm run verify` checked 73 modules and 19 live
Markdown documents; **321/321 offline tests pass** on macOS / Node v26.5.0.
No live-provider evaluation, real-terminal check, or remote CI run was performed.

#### 2026-09-24 — product choices and tool clarity

**Status: ✅ D1–D3 selected and tool-focused slice complete; ⏳ future capabilities pending**

- The owner delegated the primary direction: an everyday coding partner with an
  inspectable, minimal core; recoverability when priorities conflict; and
  human-directed execution. D4–D6 remain open in the decision ledger. The
  tool interface was prioritized ahead of the roadmap workstreams.
- Kept the four default tools and dependency-free runtime. Clarified their
  model-facing descriptions and rejected ambiguous `edit` combinations:
  `endLine` without `startLine`, and `all: true` with any range edit.
- Preserved trailing spaces on the final line of a paged `read` result. Changed
  `bash` capture overflow from apparent success to an explicit error with
  unknown completion and no new cwd. Bounded results keep the error reason;
  failed command stdout/stderr now appears in the transcript preview when it
  fits the result cap.
- Updated the tool contract, surface rationale, current gaps, product ledger,
  and next-action ordering. No E0–P1 capability was implemented in this slice.

**Verified in this session:** `npm run verify` checked 73 modules and 19 live
Markdown documents; **314/314 offline tests pass** on macOS / Node v26.5.0.
Targeted tool and format tests and `git diff --check` also passed. No live-provider
tool-choice trials, real-terminal checks, or remote CI run were performed; model
tool-choice quality remains unmeasured against a live provider.

#### 2026-09-24 — future design and product discussion

**Status: ✅ design draft prepared; ⏳ owner choices and feature implementation pending**

- Added a proposed product identity and decision ledger, with explicit pending
  status for primary use, tradeoffs, autonomy, verification, provider breadth,
  and concept admission. No unanswered preference was treated as approval.
- Added stable work IDs and reusable future-session briefs. Detailed proposals
  cover outcomes/accounting, shell lifecycle, checkpoints/ownership/recovery,
  interruption, steering, context provenance, behavioral evaluation, verification
  evidence, and compatible-model fallback. Each defines dependencies and acceptance.
- Preserved the earlier continuation proposal verbatim in the archive and drafted
  a replacement. Corrected its unconditional crash-losslessness promise and its
  assumption that continuation needs a fabricated model input-tool call. Checked
  the OpenAI Chat message reference and function-calling guide; other compatible
  endpoints still require their own verification.
- Updated discovery, ownership, gaps, and recommended next actions. This is a
  documentation-only change; the verified baseline tag remains unchanged and the
  proposed capabilities have not been implemented.

**Verified in this session:** `npm run verify` checked 73 modules and 19 live
Markdown documents; **312/312 offline tests pass** on macOS / Node v26.5.0.
The new archive was compared byte-for-byte with its pre-change source.
`git diff --check` passed. No live-provider trials, real-terminal checks, or
remote CI run was performed; this verification checks the repository and document
links, not the effectiveness of unimplemented designs.

#### 2026-09-24 — verified development baseline

**Status: ✅ done**

**Reference checkpoint:** `baseline/2026-09-24` (local annotated Git tag).
The user authorized aggressive refactoring and tagging the completed outcome;
this authorizes the local baseline commit under the clarified repository rule.

- Split the agent coordinator from model-step retries, tool dispatch, result
  bounds/spill handling, protocol/loop bookkeeping, and usage aggregation.
- Split shell policy/execution, atomic file replacement, and schema validation
  from the tool registry. Model-visible tool names, descriptions, and schemas
  remain identical to the previous commit; no runtime dependency was added.
- Split session names/paths, catalog operations, streaming readers, and the
  serialized writer while retaining the public `session/index.mjs` boundary.
  Split TUI input/action handling and turn orchestration from the controller.
- Corrected atomic file creation to use exclusive installation instead of a
  check/rename race. Replacement preserves executable permissions and existing
  symlinks; dangling symlinks remain intact and return an error.
- Corrected session discovery to honor metadata after earlier turns. New turn
  records put `type` first for efficient metadata scanning; legacy field orders
  still load. Invalid non-record JSON warns instead of crashing. Metadata dedupe
  advances only after successful writes; appending after a torn final record
  separates the next valid record without rewriting existing bytes.
- Fixed pairing across reused call IDs, allowed a different call to break an
  alternating no-progress cycle, kept result caps when spill paths are long,
  made spill files owner-private, released completed retry listeners, and
  invalidated rendering caches when the detected terminal theme changes.
- Added `docs/conventions.md` and `docs/sessions.md`, updated the module map,
  architecture, tool contract, user guide, and failure-inspection instructions.
  Replaced stale status narratives with concise live gaps and next actions.
  Preserved the old progress log and W1–W6 plan verbatim in new archive files.
- Added `.editorconfig`, `.gitattributes`, `npm run check`, `npm run verify`,
  disposable test homes, and a CI matrix for Linux/macOS on Node 22/24.
  Documented annotated baseline tags separately from versioned releases.

**Corrections to earlier records and docs:** W5 accepts provider tool batches
sequentially; old single-call rejection text was obsolete. W4 metadata can occur
between turns, so the head-only discovery assumption was incorrect. W2's blanket
"every item" status did not implement its optional live shell streaming item.
A capture-buffer overflow can terminate a shell process; its truncated output
must not be read as proof of successful completion. Session data supports audit
and reconstruction of saved messages, not byte-for-byte network replay. Original
historical wording and dates remain unchanged in the archive.

**Verified in this session:**

- `npm run verify`: 73 modules / 14 live documents checked; **312/312 tests pass**
  (16 new regression tests), on macOS with Node **v26.5.0**. Tests include direct
  execution of all four tools, mock-provider/headless flows, and TUI input/render
  behavior without a real terminal.
- Model-visible tool snapshot compared against pre-refactor `HEAD`: identical.
- Both new archive files compared with their pre-refactor originals: byte-identical.
- `git diff --check`: clean.

**Not run:** live-provider evaluations, a real-terminal interaction session, or
the remote CI matrix. Remaining features and known limits live in
[GAPS.md](GAPS.md) and [NEXT_STEPS.md](NEXT_STEPS.md); the baseline does not claim
those future capabilities are implemented.
