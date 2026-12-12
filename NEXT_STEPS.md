# Next steps

Use [implementation briefs](docs/improvements-plan.md) for dependencies,
[PROGRESS](PROGRESS.md) for results and [GAPS](GAPS.md) for limitations.

1. **E0 · Larger coding tasks.** Repeat the pre-edited multi-module exercise
   with a fixed step limit. Compare discovery calls, continuation, reported
   usage, correctness and preservation of existing work. Keep the six small
   tasks comparable across revisions.
2. **E2–E3 and I1–I2 · Recovery.** Test the remaining interruption points,
   run-start and run-end writes on a full filesystem, APFS behavior and
   cross-protocol continuation. Keep uncertain effects explicit. See
   [execution](docs/design/execution.md) and [interaction](docs/interrupt-resume.md).
3. **V1 · Verification.** Measure drift during a snapshot, including changes
   to nested repositories. Compare the recorded verdict with independent
   checks. Keep ignored and external dependencies outside the guarantee.
4. **C1 · Context.** Compare retrieval near the compaction threshold before
   admitting semantic or mid-run reduction.
5. **P1 · Providers.** Consider one compatible fallback only after repeated
   failures show a benefit over ordinary retries.

Revisit isolation, authority, budgets and escalation before any shift to
unattended execution. The [decision gates](docs/product-direction.md#measures-and-decision-gates)
apply to new tools, background workers and broader extension mechanisms.
