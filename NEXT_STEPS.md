# Next steps

Recommended qualification ordering under the selected direction in
[product direction](docs/product-direction.md). Stable
work IDs, dependencies, and reusable session requests live in
[the implementation briefs](docs/improvements-plan.md).
[GAPS.md](GAPS.md) owns current open questions; history lives in [PROGRESS.md](PROGRESS.md).

1. **Extend E0 beyond the six small fixtures.** Repeat the first multi-module
   exercise with a fixed step limit and compare discovery effort, unrelated
   changes and correctness. Keep the existing six tasks comparable with the
   [recorded runs](PROGRESS.md) after model, protocol, prompt or context
   changes. Record spread and failures alongside passes.
2. **Qualify E2–E3 and I1–I2:** expand crash injection to the remaining effect
   boundaries and verify continuation at the remaining interruption points.
   Offline write-failure tests, real permission failures at
   run-start/checkpoint/run-end/publication, and mid-tool SIGTERM/SIGKILL
   continuation on GPT-6.2 Sol over Responses and on GPT-5.6 Sol (reasoning
   off) over Chat Completions are recorded in [PROGRESS.md](PROGRESS.md);
   real `ENOSPC` on checkpoint, context publication, and a `write`-tool call is
   recorded from a disposable image, while run-start/run-end appends on a full
   volume, APFS behavior, the remaining interruption points, and provider
   variation remain. Keep unknown shell effects explicit.
3. **Continue V1:** offline evidence checks cover failing-check-vs-prose,
   truncated output, dirty and non-Git scopes, and the explicit external/ignored
   attribution limit; a live run recorded `not_run` beside a requested success
   claim (PROGRESS.md). A live false-success claim depends on model behavior
   and has no deterministic construction; keep the evidence/prose separation
   offline-qualified and add concurrent-edit observations.
4. **Continue C1:** offline retention across repeated revisions, superseded
   decisions, and missing artifacts is covered; a larger live A/B (12/12
   correct, 60–100 turns) again found retrieval more expensive than full
   context at that scale (PROGRESS.md). Compare near the compaction budget and
   evaluate cheaper retrieval before considering semantic or mid-run reduction.
5. **Revisit P1 only if needed:** admit one bounded compatible-model fallback
   after observed failures show benefit over ordinary retry.

Revisit isolation, authority, budgets, and escalation before any future shift to
unattended work; this roadmap alone does not supply those guarantees.

Lower-priority possibilities remain in the corresponding gaps: terminal protocol
refinements, notifications, sanitized replay, native providers, and sandboxing.
Parallel tools, sub-agents, plugins, and a fifth default tool each require the
admission decision described in product direction and the tool-surface contract.
