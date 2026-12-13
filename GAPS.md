# Current design questions

This file owns open design questions and deliberate limits. History is in
[PROGRESS.md](PROGRESS.md); priorities are in [NEXT_STEPS.md](NEXT_STEPS.md).
Section numbers remain stable for existing references.
Proposed solutions are indexed in [implementation briefs](docs/improvements-plan.md);
the [product decision ledger](docs/product-direction.md) records accepted choices.
Current capability contracts live in the linked architecture, tools, and session
documents; this file records remaining limits.

## 1. Streaming output

See [stream completion](docs/architecture.md#stream-completion). Providers
must emit JSON on individual SSE data lines and signal completion. A server
that ends with a bare socket close or splits a JSON object across multiple
data lines needs separate compatibility work. Tool arguments stay hidden
until a complete call is available.

## 2. Tool execution policy

The current approval policy is defined in [tools](docs/tools.md). Open:
configurable policy by path/risk and process isolation. Shell approval remains
a best-effort accident backstop, not a sandbox.

## 3. Parallel tool execution

Deliberately omitted. Current batch handling is sequential; the rationale and
admission rule live in [tool-surface](docs/tool-surface.md). Revisit concurrency
only with measured latency evidence and an explicit cwd/freshness/order contract.

## 4. Context management

Bounded deterministic revisions with source hashes and private retrieval
artifacts are implemented between runs. Repeated-reduction decision retention,
superseded-constraint retrieval, and missing-artifact reporting now have
offline tests (PROGRESS.md). A larger live A/B (60–100 synthetic turns with a
keyword buried beyond the digest prefix) answered 12/12 correctly from both
projections; the compacted arm retrieved the keyword through the source
artifact every time but used 9,674–31,357 prompt tokens across its requests
versus 5,689–8,889 for full context. Those histories are far below the 200k
default budget, so retrieval correctness is established, not budget relief.
Open: comparisons near the budget, a retrieval strategy that avoids repeated
paging, semantic preservation measured against the coding suite, mid-run
reduction, and a better response when pinned current material alone exceeds
the request cap. A digest can still omit an
important constraint; the indexed source is the recovery path. See
[architecture](docs/architecture.md) and [context design](docs/design/context.md).
The source artifact is replaced atomically at each new revision and grows with
the covered history; very long sessions still need a measured size policy.

## 5. Session persistence

The current format and recovery policy are in [sessions](docs/sessions.md).
Checkpointed runs, conservative single-writer ownership, and crash-prefix
recovery are implemented; assistant/intent/result/context-publication and
steering write failures have offline boundary tests, real permission failures
at run-start, checkpoint, run-end, and context publication are covered, and
mid-tool SIGTERM/SIGKILL continuation passed live on GPT-6.2 Sol over
Responses and on GPT-5.6 Sol (reasoning off) over Chat Completions. A
disposable-image probe recorded real `ENOSPC` on a checkpoint, context
publication, and a `write`-tool call, with the session left unsealed. Open:
run-start/run-end appends on a full volume, APFS behavior, the remaining
interruption points, power-loss/filesystem guarantees, handling
a stale recovery guard after its own crash, and whether future scale justifies
a store beyond JSONL. Discovery still reads each candidate file even though it
avoids retaining turns. See [sessions](docs/sessions.md) and the
[E3 matrix](docs/design/execution.md).

## 6. Provider abstraction

[Chat Completions, Responses and experimental Messages](README.md#configuration)
share the transport. Live Messages performance, proxy differences and
cross-provider continuation remain unverified. Mid-turn fallback among compatible model names is a separate proposal.
See [P1](docs/design/providers.md). Observed 2026-12-05: OpenAI reasoning models
(GPT-5.5, GPT-5.6 Sol, GPT-6.2 Sol) reject function tools combined with a
non-`none` `reasoning_effort` on Chat Completions (HTTP 400, directing clients
to `/v1/responses`); tool use there requires reasoning disabled. A stateless
Responses adapter (`ARGUS_API_STYLE=responses`; `store: false`, encrypted
reasoning replay) is now implemented. A live cross-protocol resume check
passed for ordinary chat history with one tool call, and mid-tool SIGTERM and
SIGKILL continuation passed live on Responses and on Chat Completions
(`gpt-5.6-sol`, reasoning off; PROGRESS.md). Open: the remaining interruption
points, interrupted-run and multi-step Chat-batch resume across protocols, and
provider variation beyond OpenAI's implementation.

## 7. Robustness and outcomes

The current loop limits, outcomes, supervised shell, bounded artifacts, and
continuation are in [tools](docs/tools.md), [architecture](docs/architecture.md),
and [sessions](docs/sessions.md). Open: descendants that detach from the owned
process group and a complete live-provider continuation matrix (mid-tool
SIGTERM/SIGKILL passed on GPT-6.2 Sol over Responses and on GPT-5.6 Sol over
Chat Completions). The short live output
preview and Esc cancellation passed a local mock-provider check in a real
TTY. Exact-once effects are not guaranteed after an uncertain crash.

## 8. Terminal UX

Persisted `/steer` applies at safe model/tool boundaries; ordinary input remains
a next-turn draft. Open: optional kitty keyboard negotiation, richer live shell
output browsing beyond the footer preview, desktop notifications, and easier
full-result discovery. Grapheme width follows a two-cell emoji and narrow
ambiguous-width convention. Font fallback and some terminal configurations
can disagree. See [interaction](docs/interrupt-resume.md).

## 9. Testing and evals

Offline regression tests, six external-verifier coding fixtures, and opt-in
provider evaluators exist. [PROGRESS.md](PROGRESS.md) records Sol and Astra
baselines, including the effect of noisy commands on the latter. Optional
and required exact-command checks record status and freshness. A final
fingerprint catches persistent scoped changes, but it cannot attribute the
writer or cover ignored dependencies. See [scope](docs/architecture.md#verification-evidence).
Open: repeated trials across providers, comparisons after material changes,
broader misleading-completion trials against the live coding suite (a failing
check beside confident prose is covered offline, and a live designated-check
run recorded `not_run` beside a requested success claim), sanitized
real-session replay, and observed usefulness gains. A deterministic live
false-success claim cannot be constructed because the claim depends on model
behavior; the evidence/prose separation remains an offline qualification. See
[E0 and V1](docs/design/evaluation.md).

## 10. Configuration

Open: a versioned system prompt and a provider/model catalog. Keep ordinary knobs
in the existing environment configuration until a concrete need justifies another
configuration format. See [.env.example](.env.example).

## 11. File editing

The current contract is in [tools](docs/tools.md). Open: whether explicit operation
discriminators or verification anchors improve live-model insert/delete/mixed
batch outcomes enough to justify their schema cost. Atomic file replacement does
not coordinate simultaneous external edits or preserve hard-link relationships.

## 12. Tool surface

The current decision and criteria for a fifth tool live in
[tool-surface](docs/tool-surface.md). A proposed sub-agent or model-to-user input
tool requires a separate design decision; neither is part of the current registry.
