# Self-updating workflow

Argus can change its own code. Small reviewable changes, mechanical verification,
and accurate records keep that process inspectable. The project rule and hard
constraints live in [AGENTS.md](../AGENTS.md); coding, testing, commit, and tag
conventions live in [conventions.md](conventions.md).

## What to read

Use [AGENTS.md](../AGENTS.md) for constraints and the table below to locate the affected owners.

- Code changes use [conventions](conventions.md) and relevant [architecture](architecture.md) sections.
- Tool schemas, dispatch or authorization use [tools](tools.md) and [tool surface](tool-surface.md).
- For persistence or recovery use [sessions](sessions.md). For a saved failure use [debugging](debug-tool-failures.md).
- For new capabilities consult [product direction](product-direction.md), [the relevant brief](improvements-plan.md) and its design. Check [next steps](../NEXT_STEPS.md) for priority. Proposals need an explicit decision before implementation.
- For documentation check the fact owner and affected links. Use [gaps](../GAPS.md) and [progress](../PROGRESS.md) when limits or history matter. Archives are historical evidence.

## Fact ownership

Each fact has one owner. Other documents link to it; they must not maintain
competing defaults, status narratives, file maps, or roadmaps.

| Fact | Owner |
| --- | --- |
| Project rule and constraints | `AGENTS.md` |
| User-facing operation | `README.md` |
| Environment defaults and behavior | `.env.example` and owning configuration code |
| [Module map](architecture.md#module-map), relationships and data flow | `docs/architecture.md` |
| Code, tests, commits, tags | `docs/conventions.md` |
| Tool names, schemas, and runtime behavior | `docs/tools.md` |
| Tool-surface design and admission rule | `docs/tool-surface.md` |
| Session records, compatibility, and recovery | `docs/sessions.md` |
| Diagnosing saved failures | `docs/debug-tool-failures.md` |
| This workflow and ownership table | `docs/self-updating.md` |
| Dated change history and actual verification | `PROGRESS.md` |
| Current design questions and limitations | `GAPS.md` |
| Ranked next actions | `NEXT_STEPS.md` |
| Proposed identity and owner decision status | `docs/product-direction.md` |
| Stable work IDs, dependencies, and future-session boundaries | `docs/improvements-plan.md` |
| Remaining execution/checkpoint qualification | `docs/design/execution.md` |
| Remaining interrupt/continue and steering qualification | `docs/interrupt-resume.md` |
| Remaining context reduction qualification | `docs/design/context.md` |
| Remaining behavioral evaluation and verification qualification | `docs/design/evaluation.md` |
| Proposed compatible-model fallback | `docs/design/providers.md` |

## Change workflow

1. Inspect the affected owners, code and tests. State the scope and
   preserve unrelated user work. Use pi only as a conceptual reference; do not
   copy its implementation wholesale.
2. Implement cohesive changes with regression tests where behavior changes.
   Refactor along actual responsibilities, not a line-count target.
3. Update the owning docs in the same change. A new concept must have an owner;
   link to it from the discovery documents. Keep proposed behavior distinct from
   implemented behavior.
4. Follow [verification](conventions.md#verification). Direct tests can cover
   the observable behavior of changed tools. Use provider evaluation or a real
   TTY only when required for the claim being made. Record unavailable checks.
5. Prepend a dated `#### YYYY-MM-DD` entry below the `PROGRESS.md` introduction
   using ✅ done, 🚧 in progress, or ⏳ planned. List changes, behavior corrections,
   and checks actually run. Update open questions and next actions when affected.
6. Review the diff. Follow the review/commit authorization rule in `AGENTS.md`
   and the tagging convention in `docs/conventions.md`.

Passing offline tests does not establish live-provider quality, terminal behavior
on every emulator, CI success, or production readiness. Describe those limits
without marking unperformed checks complete.

## Records and archives

Never rewrite a historical progress entry to correct it. Add a new dated
correction describing what was inaccurate. Existing archive contents stay frozen.
When changing a path or section, update all live references to it; frozen archive
references remain as originally recorded.

Keep living documents small. When history makes a file grow past roughly 400
lines, copy the superseded material verbatim into a new file under `docs/archive/`
and leave a pointer. This archival move is the sole exception to keeping old
progress text in the live file. Add the new archive to its index; do not edit
existing archived narratives. Superseded one-time plans can be archived even
when they contain deferred items, provided those items remain in the live plan.

Never commit `.env`, secrets, session transcripts, test outputs, or downloaded
reference code. Preserve the existing history when creating a new baseline tag.
