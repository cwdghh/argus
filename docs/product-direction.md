# Product direction and decision ledger

D1–D3 date to 2026-09-24, D4–D6 to 2026-09-26 and D7 to 2026-12-13.
The owner delegated the first three choices with a requirement that Argus stay minimal and easy to
use, and that tool clarity be addressed first. This document owns product
identity and decision status. It does not authorize every proposed feature or
change the constraints in [AGENTS.md](../AGENTS.md). Implemented limitations
belong in [GAPS.md](../GAPS.md); implementation briefs are indexed in
[improvements-plan.md](improvements-plan.md).

## Current priority

**D7 · Finish the CLI first.** The owner's daily workflow includes running
several conversations across local projects. Prioritize reliable project
switching, Chinese input and display, interruption and recovery, verifiable
edits, and understandable costs in both interactive and scripted use.

Defer desktop prototyping and packaging until the CLI optimization work is
complete and the owner revisits that decision. Design for reuse through
the [conversation core](architecture.md#conversation-core). Expand this
boundary as the two CLI clients need it. Keep desktop frameworks, servers
and speculative public APIs out of the runtime.

## Chosen identity

Argus should be a small terminal coding partner whose work a human can steer,
recover, and verify. Its understandable implementation is part of its value:
someone should be able to trace a request, a tool execution, and a saved result
without learning a framework. The intended primary user is a developer working
across local repositories, often with existing uncommitted work.

Three intended distinguishing characteristics:

| Characteristic | Observable promise | Cost we would accept |
| --- | --- | --- |
| Recoverable work | Interruption preserves recorded progress; restart explains what completed and what remains uncertain. | Checkpoint I/O and explicit uncertainty after a crash. |
| Human control | A developer can stop, redirect, or continue work without reconstructing the task. | A sequential execution model and visible boundary handling. |
| Evidence-backed results | Verification claims identify what ran, what it checked, and which workspace state it covered. | More precise outcome reporting and some verification time. |

These are product aims; implemented guarantees and limits live in the owning
contracts.
Understandability is the admission test across all three. Feature count, maximum
autonomy, and provider breadth would not be the primary measures of progress.

## Decision ledger

The owner delegated D1–D3 to the recommended direction on 2026-09-24 and
directed completion of the remaining minimal terminal-agent work on 2026-09-26.
Existing constraints remain authoritative; link technical details
rather than repeating their contracts.

| ID | Choice | Status | What choosing another direction changes |
| --- | --- | --- | --- |
| D1 | Everyday coding partner, learning platform, or unattended worker? | **Chosen:** everyday coding partner with an inspectable core (2026-09-24). | Learning emphasizes traces/experiments; unattended work requires stronger isolation, budgets, recovery policy, and supervision. |
| D2 | What wins when priorities conflict: recoverability, interaction speed, or experimentation? | **Chosen:** recoverability, with responsiveness measured (2026-09-24). | Speed favors lighter persistence; experimentation favors replaceable components and broader extension points. |
| D3 | Human-directed execution, step-by-step approval, or long-running autonomy? | **Chosen:** human-directed execution within a clear task (2026-09-24). | Step approval requires a plan/approval lifecycle; unattended work needs leases, escalation, and durable scheduling. |
| D4 | How should users trust completion? | **Chosen:** recorded verification evidence and its limits, with optional exact task checks (2026-09-26). | Mandatory gates for every task add friction. |
| D5 | How broad should provider support become? | **Updated 2026-12-13** · Keep Chat and Responses, allow a scoped [Messages trial](architecture.md#stream-completion). | A chat flag cannot express a Messages-only server's tool blocks. Require separate protocol, cancellation, tool and usage tests. No automatic fallback. |
| D6 | How far should the tiny core grow? | **Chosen:** add a concept only for a recurring measured task that the four tools and current primitives cannot handle (2026-09-26). | A plugin/platform direction needs a separate public API, compatibility policy, and ownership model. |
| D7 | When to consider another frontend? | [Current priority](#current-priority) | An early desktop prototype adds another release and testing surface during CLI development. |

The original D1–D6 follow the owner's 2026-09-26 instruction to finish the pending
terminal-agent improvements while keeping Argus minimal and easy to use. They
do not claim live-provider compatibility or admit fallback without evidence.

## Scenarios that make the choice concrete

1. **A test command hangs after editing three files.** A recoverable partner stops
   the owned process group, retains output and finished edits, reports uncertainty,
   and continues from the recorded state. It cannot promise undo of shell effects.
2. **The developer changes the target halfway through a task.** Steering takes
   effect at a visible boundary; queued obsolete calls are not executed first.
   The revised instruction survives restart.
3. **A long task revisits an early constraint.** Context reduction preserves the
   source of that constraint and whether it was later superseded. The agent can
   retrieve detail rather than treating a summary as unquestionable truth.
4. **The agent says a refactor is ready.** Its handoff identifies changes and
   checks, distinguishes pre-existing modifications, and flags checks that became
   stale after subsequent edits. A passing test is evidence for its scope only.
5. **The provider fails after a shell command may have run.** Model retry and tool
   retry are distinct. The agent does not silently repeat an uncertain side effect.

For scenarios 1 and 4, keep review local and explicit. A numbered trail connects
the interrupted run to its continuation. A second observation can invalidate a
previous result without rewriting the recorded handoff. The user chooses when
to repeat a check. Neither operation needs another model tool.

## Measures and decision gates

Use deterministic invariants for recovery, pairing, and accounting. Use repeated
task trials for model usefulness. Track task completion, corrective user messages,
time to visible stop, recovered progress, verification freshness, and reported
usage. Missing measurements stay unknown; do not invent numerical baselines.

The first evaluation workstream establishes values before setting improvement
targets. A capability should earn its complexity by fixing observed failures or
improving a named measure while preserving the existing invariants.

For parallel tools, sub-agents, plugins, a fifth tool, persistent semantic memory,
native providers, or a background daemon, require: a recurring failing scenario,
a comparison with the simpler approach, defined state/permission ownership,
failure recovery, and an independently verifiable success criterion. Such work
is a separate product decision, not an implicit extension of this roadmap.

## Concurrent conversations

A developer can keep separate tasks moving in one terminal. A foreground
switch changes the visible controller and leaves other runs attached to
their own session writers. This keeps approvals local to the selected task
and avoids a persistent service. Separate checkouts are still useful when
two tasks modify the same files. The acceptance scenario runs two turns
against identically named files in different projects, reverses completion
order and checks the two persisted transcripts independently.

## Daily use design references

The costliest observed failure on a small task was the long test log. Following
the focus on tool interfaces in [SWE-agent](https://arxiv.org/abs/2405.15793),
we changed how the existing shell tool presents failures and measured the
same prompts and fixtures [before and after](../eval/results/astra-2026-12-13.csv).
The trials combine a description change with output handling, so they cannot
isolate each contribution.

For the handoff, [Codex non-interactive mode](https://developers.openai.com/codex/noninteractive/)
informed the separation of program output and diagnostics. The
[Claude Code interactive commands](https://code.claude.com/docs/en/interactive-mode)
and [Aider's Git workflow](https://aider.chat/docs/git.html) informed the local
review flow. Argus leaves the index and commit decision with the developer.
Compare the current Git view with what was actually observed during a turn.

Two studies on [repository context](https://arxiv.org/abs/2602.11988) and
[instruction adherence](https://arxiv.org/abs/2611.13709) motivate a question
for Argus. Can a user tell whether a requested command ran even when the model
sounds confident? The check record answers that locally. Repeating instructions
in every project file would still leave the question open.

## What is deliberately undecided

- Whether sharing a task across machines is valuable enough to justify portable
  artifacts, identity, and secrets handling.
- Whether plans should be a UI aid, a durable execution contract, or ordinary
  conversation. Begin with ordinary conversation until a concrete need emerges.
- Whether code verification should be explicitly requested or inferred from
  repository instructions. First expose accurate evidence; defer automatic gates.
- Whether reducing provider cost is a primary goal. First measure per-request
  usage; pricing estimates require explicit rates and cannot replace actual bills.

These questions should be revisited from use, not answered by speculative
infrastructure. The roadmap provides bounded next-session briefs while keeping
these larger commitments open.
