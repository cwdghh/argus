/** Local-only session views. Never execute a command or resolve a cwd from a saved turn. */
import { usageSummary } from "./usage-report.mjs";
import { loadSession } from "./session/index.mjs";
import { compareWorkspace, workspaceFingerprint } from "./agent/workspace.mjs";
import { savedReview, turnReview } from "./review.mjs";

export async function readUsage(session, number) {
  const saved = await loadSession(session, {
    includeRewound: true,
    projectTurn(turn) {
      const timing = turn.blocks?.findLast((b) => b.kind === "timing");
      return { reason: timing?.reason, requestUsage: timing?.requestUsage };
    },
  });
  if (!saved) throw new Error(`session not found: ${session}`);
  if (number != null && !saved.turns[number - 1]) throw new Error("No such turn: " + number);
  const turns = number != null ? [saved.turns[number - 1]] : saved.turns;
  const report = usageSummary(turns, { damaged: !!saved.meta.damaged, number });
  return { report, warnings: saved.meta.warnings ?? [] };
}

function trailEntry(turn, number) {
  const { runId, parentRunId } = turn;
  const timing = turn.blocks?.findLast((b) => b.kind === "timing");
  const report = turnReview(timing ?? { outcome: turn.unfinished ? "unfinished" : "unknown" });
  return {
    number, runId: runId ?? timing?.runId, parentRunId,
    outcome: report.outcome, verification: report.verification,
    toolCalls: report.tools?.calls ?? null, toolErrors: report.tools?.errors ?? null,
    fileActions: report.files?.length ?? null,
    tokens: report.usage?.total_tokens ?? null, complete: report.usage?.complete === true,
    uncertain: turn.uncertainCalls?.length ?? 0,
  };
}

export async function readTrail(session) {
  const saved = await loadSession(session, { projectTurn: trailEntry, includeRewound: true });
  if (!saved) throw new Error(`session not found: ${session}`);
  const numbers = new Map();
  let total = null;
  const turns = saved.turns.map(({ runId, parentRunId, ...entry }) => {
    const continuedFrom = numbers.get(parentRunId) ?? null;
    if (runId) numbers.set(runId, entry.number);
    if (entry.tokens != null) {
      total = Number.isSafeInteger(entry.tokens) && entry.tokens >= 0 ? (total ?? 0) + entry.tokens : NaN;
    }
    return { ...entry, continuedFrom, ...(saved.rewound.has(entry.number) && { rewound: true }) };
  });
  if (!Number.isSafeInteger(total)) total = null;
  const complete = !saved.meta.damaged && total != null && turns.every((turn) => turn.complete && turn.tokens != null);
  return { version: 1, session, turns, tokens: total, complete, warnings: saved.meta.warnings ?? [] };
}

function tokenLabel(item) {
  if (item.tokens == null) return "—";
  return String(item.tokens) + (item.complete ? "" : "+");
}

function countLabel(count, noun) {
  return count + " " + noun + (count === 1 ? "" : "s");
}

export function formatTrail(trail) {
  const rows = trail.turns.map((turn) => {
    const parent = turn.continuedFrom ? ` ← #${turn.continuedFrom}` : "";
    const check = turn.verification === "not_requested" ? "" : " · verify " + turn.verification;
    const risk = turn.uncertain ? ` · ${turn.uncertain} uncertain at stop` : "";
    const tools = turn.toolCalls == null ? "" : " · " + countLabel(turn.toolCalls, "call") + ", " + countLabel(turn.toolErrors, "error");
    const files = turn.fileActions == null ? "" : " · " + countLabel(turn.fileActions, "file action");
    return `#${turn.number}${parent}${turn.rewound ? " · rewound" : ""}  ${turn.outcome}${check}${risk}${tools}${files} · ${tokenLabel(turn)} tokens`;
  });
  const summary = `${countLabel(trail.turns.length, "turn")} · ${tokenLabel(trail)} reported tokens`;
  return [summary, ...rows, ...(!trail.complete ? ["+ partial count, — unavailable"] : [])].join("\n");
}

export async function currentReview(report, timing, cwd) {
  const saved = timing?.evidence?.final;
  const current = saved?.complete ? await workspaceFingerprint(cwd) : null;
  const workspace = compareWorkspace(saved, current);
  const eligible = report.outcome === "completed" && report.verification === "passed";
  const verification = !eligible ? "unverified" : workspace.state === "same" ? "current"
    : workspace.state === "changed" ? "stale" : "unknown";
  return { ...report, current: { ...workspace, verification } };
}

/** Keep one full turn and compact file references for its continuation chain. */
export async function readReview(session, { number, cwd } = {}) {
  let selected;
  let latest = 0;
  const actions = new Map();
  const saved = await loadSession(session, { projectTurn(turn, index) {
    if (turn.runId) {
      const timing = turn.blocks?.findLast((block) => block.kind === "timing");
      actions.set(turn.runId, { number: index, parent: turn.parentRunId, files: timing?.evidence?.files ?? null });
    }
    if (number === index || (number == null && index > latest)) {
      selected = turn;
      latest = index;
    }
    return index;
  } });
  // Only a rewind at the tail requires a second scan for the latest active turn.
  if (number == null && saved?.rewound.has(latest)) {
    const last = saved.turns.at(-1);
    if (!last) throw new Error("No active turn after rewind. Use --turn N to review an earlier turn.");
    return readReview(session, { number: last, cwd });
  }
  if (number != null && !selected) throw new Error(`no saved turn #${number} in this session`);
  const warnings = saved?.meta.warnings ?? [];
  let report = savedReview({ turns: [selected] }, session);
  if (number != null) report.number = number;
  if (saved.rewound.has(latest)) report.rewound = true;
  const earlier = [];
  let index = latest;
  let parent = actions.get(selected.parentRunId);
  while (parent && parent.number < index) {
    index = parent.number;
    earlier.push({ number: index, files: parent.files });
    parent = actions.get(parent.parent);
  }
  if (earlier.length) report.continuedFrom = earlier.reverse();
  if (cwd) {
    const timing = selected.blocks?.findLast((block) => block.kind === "timing");
    report = saved.meta.damaged
      ? { ...report, current: { state: "unknown", reason: "damaged_history", verification: "unknown" } }
      : await currentReview(report, timing, cwd);
  }
  return { report, warnings };
}
