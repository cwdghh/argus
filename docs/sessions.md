# Session records and recovery

This file owns the persisted session format. All callers import
`src/session/index.mjs`. The frontend interaction is in [README](../README.md);
the module flow is in [architecture](architecture.md).

## Storage and records

Each named session is an append-only `<name>.jsonl` file below `ARGUS_HOME/sessions`.
Names can start with a Han ideograph, ASCII letter or digit. Later characters
can also include `-` and `_`. The limit is 249 UTF-8 bytes, leaving room for
`.jsonl`. Oversize lock filenames use a compact digest in the same folder.
Renaming changes the filename, not old records. The
API key is excluded from the persisted `config` allowlist.

| Record | Meaning |
| --- | --- |
| `meta` | Version 2 for new files, stable `sessionId`, initial model-visible tool snapshot and hash. Version 1 files remain readable. |
| `cwd`, `model`, `config`, `tools` | Ordered metadata updates. `config` contains only credential-free fields. |
| `turn` | Legacy complete turn; still read and accepted by the legacy append API. |
| `run_start` | Version 2 run ID, sequence 0, user prompt, cwd, model, and optional parent run ID. |
| `checkpoint` | Next contiguous sequence for a complete assistant step, bounded partial text delta, authorized tool intent, tool result, or applied steering. |
| `run_end` | Final sequence with one complete turn projection: messages, display blocks, and configuration delta. It replaces a duplicate `turn` record. |
| `rewind` | Version 1 replay boundary with the selected `runId`, physical turn count `through` and timestamp. |
| `resolution` | Explicit user choice to retry or abandon an uncertain attempt. |
| `steering` | Persisted queued, applied, or cancelled instruction with a local ID. |
| `context_revision` | Bounded deterministic digest, covered source range/hash, retained message IDs, and private retrieval artifact path. |
| `session_id` | Adds a stable artifact identity when an older session first needs one. |

Tool snapshots reflect the current invocation, including read-only runs.
Changing mode writes a new snapshot before the next journaled run. Old tool
lists are historical data and cannot grant permissions on resume.

Metadata may appear between run records. Journal sequences count only
`run_start`, `checkpoint`, and `run_end`. Timing blocks may carry outcome,
request usage, tool attempts, model and designated verification evidence.
Timing `usage` records the latest reported prompt and its own output from
0.5.0. When available, `requestUsage.attempts` supplies that pair on resume,
including for older files whose display usage mixed several requests.
Files without attempts retain the legacy estimate. `requestUsage.totals`
covers all reports in the turn. A missing usage report is not a zero.
From 0.5.2, an attempt may have a `pricing` profile identifying the official
model, reported Standard tier and default cache lifetime. Starting with
0.5.5, new pricing profiles also require a matching response model.
An unconfirmed model or tier may instead produce a local `pricingUnavailable`
label. Older price profiles keep their recorded eligibility. No key or endpoint
is needed to use the profile offline. A size limit with zero attempts leaves
the prompt in the local transcript. A first-step provider refusal with code
`context_length_exceeded` also excludes the prompt from replay when no
output has started. Such a POST still counts as an attempt. Rejected
prompts with abbreviated previews keep an editable `excludedDraft`.
An attempt after a tool retains the already attempted turn and its effects.

A rejected follow-up does not resolve the parent run or consume its pending
steering. From 0.5.4 a follow-up turn records `appliedSteering` IDs in
the same final record that accepts its prompt. Live corrections between
tool calls still use steering checkpoints.

New evidence includes successful file tool actions and a required flag for
checks. A required check records its starting directory in `verificationCwd`.
Only an explicit continuation in that directory can inherit the command
list. The model must request each check again under normal tool policy.
A saved review can include `continuedFrom`, an ordered list of earlier turn
numbers and their file actions. All verdicts and totals remain per turn.
Missing flags in old sessions imply observation only. New workspace
fingerprints add component hashes for the root, HEAD, status, unstaged diff,
index diff and untracked files. Older aggregate hashes still compare, with
no component breakdown.

Local `partial` and `truncated` message flags are removed from outgoing provider
requests. Responses-mode assistant messages also store `response_items` (raw
reasoning/function-call/message items); Responses requests replay them, and
Chat Completions requests strip them. Sessions are evidence of what Argus
recorded, not byte-for-byte HTTP replays or proof that the requested coding
task is correct.

## Write ordering and ownership

The host passes awaited run-start/checkpoint callbacks to the agent. The agent
does not import persistence. The writer syncs the user instruction before the
first model request, a complete assistant call before its tools, tool intent
after validation and approval but before invocation, and the result before a
dependent call or model step. Text deltas are saved in chunks of at most 4096
characters and at visible streaming boundaries; abrupt termination may lose
text since the last acknowledged chunk. A completed `run_end` contains the final
frontend transcript exactly once.

One session writer owns a lock for an active run; other metadata/legacy writes
take it for their individual append. The lock has an owner PID, host, and random
token. A dead local PID can be recovered under a separate recovery guard. An
ambiguous live PID, another host, an incomplete lock, or an existing recovery
guard blocks writing rather than stealing ownership. This is local filesystem
coordination; network filesystem guarantees are not claimed. Syncs cover file
content boundaries, while power loss and directory-sync support vary by host.

The CLI also checks the loaded file identity, byte length and modification
time after acquiring the writer lock. A new handle expects the file to be
absent. Another terminal committing or replacing a session makes an old
snapshot stale, even after its lock is released. Reload the same name with
`/resume` to inspect the saved prefix. This guard assumes cooperative local
writers and a filesystem that reports changes. It is separate from Git
verification and does not coordinate writes to project files.

Deletion records a local file stamp before confirmation. Under the writer
lock the CLI checks that stamp again and rejects an open tab, including a
second name pointing to the same file. A stale request that never started
can restore its draft and check queues when reloaded in the same directory.
This is in-memory recovery only. It does not resubmit the request.

An intent without a result is **execution uncertain**. Arbitrary shell and file
effects cannot be made exactly once with the journal. Recovery never invokes a
tool automatically. The user must inspect uncertain effects and record retry or
abandon before continuation. A persisted result is reused as history, not
executed again. A restart can continue a verified prefix but cannot restore a
network stream or a shell instruction pointer.

If execution or the final metadata writes fail, the shared turn handler
releases writer ownership without publishing a completed turn. If the final
append itself fails, reload to determine what reached disk. The TUI requires
the user to reload that session so the saved prefix and any uncertain effects
are shown before new work. Headless exits with an error and leaves the prefix
for explicit continuation.

A named CLI launch checks its working folder before submitting a new task or
pruning sessions. A saved subdirectory is preserved. Explicit `--open` and
`--continue` can return to a saved folder from elsewhere. An explicit
`--cwd` or read-only root still bounds the target.

The first explicit model selection saves the working folder even before
the first prompt. For a legacy model-only session without a folder, choose
one with `--cwd` or `--open name=folder`. Retention checks the selected
file's identity under writer ownership, preserving aliases and skipping
multiply linked or concurrently updated candidates.

## Conversation rewind

A rewind appends a synced marker under session ownership after the revision
check. It excludes the selected saved turn with a run ID and later turns from active
replay, clears the previous compaction revision and restores the first prompt
as an editable draft until a new run starts. The reader validates the target
and recorded turn count. A second rewind only removes more active history.
It cannot make an old branch active again.

Numbered history uses the original turn positions. Trails and accounting
include rewound requests. Unnumbered review uses the latest active turn.
The original records and existing artifacts remain private local data.
Rewind does not restore files, rerun checks, change the model or grant tool
permissions. Damaged logs and unresolved runs must be handled separately.
Older Argus versions ignore rewind markers and can replay discarded context.

## Reading and recovery

Turn numbers start at 1 and follow the saved order, including recovered
prefixes. A continuation refers back to its parent's number through the
`run_start` IDs. Offline views use the same reader as resume. A projection
callback retains the requested turn or a compact row per turn as each run
closes. The trail omits prompts, answers, tool arguments, file names and
reasoning. Missing usage stays unknown and makes aggregate counts partial.
No review or trail appends a session record.

Readers keep legacy `turn` records in order and place journaled runs at their
`run_start` position. A valid `run_end` contributes one final turn. An unfinished
run contributes its contiguous saved prefix and a warning. Unstarted calls get
local `not_executed` results; a call with intent but no result gets
`execution_uncertain`. These describe Argus state and preserve assistant/tool
pairing. Partial assistant text is retained once as lower-priority assistant
content. A malformed tail yields the earlier valid prefix; an interior gap
marks the active run damaged and prevents later records from being trusted for
that run. Legacy malformed lines are skipped with line-number warnings.

## Session discovery

Folder-scoped startup considers the newest 20 sessions, skips known writers,
then prefers the newest exact folder match over any child folder match.
Metadata discovery scans the file without retaining turn payloads.
The local ownership sidecar marks a turn with `run: true`. A live local
owner with this marker yields `running`. A foreign owner, an older lock
without the marker or a malformed record yields `busy`. A missing lock
or a dead local owner yields `saved`. Discovery never removes a lock.
Direct opens check the sidecar before interpreting an incomplete log as
recovery. PID reuse can keep a session looking occupied. The writer still checks
ownership and the session revision before submitting a prompt.

Explicit resume loads the transcript and warnings. The writer separates a torn
last line before appending; it does not rewrite historical bytes. Unknown record
types are ignored for additive compatibility, but older binaries may omit newer
run records and are not safe downgrade writers.

Queued steering is acknowledged only after its record is synced. A steering
checkpoint also marks it applied if a later applied-state record was lost in a
crash. Pending instructions are restored on restart.
The next submission in either CLI mode consumes them once. A prompt
rejected before a usable first request leaves them pending. A linked continuation is a
new run with `parentRunId`; it does not change the earlier run's outcome.

## Private artifacts and lifecycle

The stable `sessionId` names a private artifact directory under
`ARGUS_HOME/context`. The indexed context source is atomically replaced as it
grows, while bounded shell/spill files use
owner-only permissions and survive session rename. Deleting or pruning a
session removes its artifact directory; active ownership blocks housekeeping.
Unnamed headless runs use the general private `ARGUS_HOME/tmp` spill directory,
which currently has no automatic retention. Artifact paths can become unavailable
after explicit deletion or an external filesystem change; a saved pointer does
not guarantee the file still exists.

The current offline tests include crash-prefix reading, a child-process crash
after intent, competing writers, torn records, legacy turns, and artifact
cleanup. These establish those tested cases, not power-loss durability or
universal provider compatibility.
