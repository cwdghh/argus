# Next steps

Recommended qualification ordering under the selected direction in
[product direction](docs/product-direction.md). Stable
work IDs, dependencies, and reusable session requests live in
[the implementation briefs](docs/improvements-plan.md).
[GAPS.md](GAPS.md) owns current open questions; history lives in [PROGRESS.md](PROGRESS.md).

1. **Compare against the E0 baseline:** a 2026-12-05 baseline exists
   (18/18 trials on GPT-6.2 Sol at xhigh over Responses; see
   [PROGRESS.md](PROGRESS.md)). Re-run the same six tasks after material
   model, protocol, prompt, or context changes, and report deltas with spread;
   small samples are diagnostic, not a provider ranking.
2. **Qualify E2–E3 and I1–I2:** expand crash injection to the remaining effect
   boundaries and verify continuation at the remaining interruption points.
   Offline assistant/context/steering write-failure tests and mid-tool
   SIGTERM/SIGKILL continuation on GPT-6.2 Sol over Responses are recorded in
   [PROGRESS.md](PROGRESS.md); disk-full writes, run-start/run-end boundaries,
   and provider variation remain. Keep unknown shell effects explicit.
3. **Continue V1:** offline evidence checks now cover failing-check-vs-prose,
   truncated output, dirty and non-Git scopes, and the explicit external/ignored
   attribution limit (PROGRESS.md). Add live coding-suite misleading-completion
   trials and concurrent-edit observations.
4. **Continue C1:** offline retention across repeated revisions, superseded
   decisions, and missing artifacts is covered (PROGRESS.md). Compare live task
   outcomes and usage before considering semantic or mid-run reduction.
5. **Revisit P1 only if needed:** admit one bounded compatible-model fallback
   after observed failures show benefit over ordinary retry.

Revisit isolation, authority, budgets, and escalation before any future shift to
unattended work; this roadmap alone does not supply those guarantees.

Lower-priority possibilities remain in the corresponding gaps: terminal protocol
refinements, notifications, sanitized replay, native providers, and sandboxing.
Parallel tools, sub-agents, plugins, and a fifth default tool each require the
admission decision described in product direction and the tool-surface contract.
