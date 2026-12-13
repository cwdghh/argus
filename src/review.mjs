/** A compact record of observed actions. No arguments, raw outputs or reasoning. */
import { isAbsolute, relative, sep } from "node:path";
import { turnTotals } from "./agent/usage.mjs";
import { checksPassed, checkHint } from "./agent/evidence.mjs";
import { formatDuration } from "./format.mjs";

export function turnReview(turn, { session = null, model = null, answer = "" } = {}) {
  const evidence = turn.evidence;
  const checks = (evidence?.checks ?? []).map(({ command, state, freshness, required, reason, attempts = [] }) => ({
    command, state, freshness, ...(reason && { reason }), required: !!required, attempts: attempts.length,
    exitCode: attempts.at(-1)?.exitCode ?? null,
  }));
  const required = checks.filter((check) => check.required);
  const actions = turn.toolAttempts;
  return {
    version: 1, session, runId: turn.runId ?? null, model: turn.model ?? model,
    outcome: turn.outcome ?? "unknown", reason: turn.reason ?? null,
    verification: !required.length ? "not_requested" : checksPassed(required) ? "passed" : "unmet",
    checks, files: evidence?.files ?? null,
    initiallyDirty: evidence?.initial?.dirty ?? null,
    tools: actions ? { calls: actions.length, errors: actions.filter((call) => call.resultError).length } : null,
    usage: turnTotals(turn), durationMs: turn.durationMs ?? null, answer,
  };
}

export function savedReview(saved, session) {
  const turn = saved?.turns?.at(-1);
  if (!turn) throw new Error("no saved turn to review in this session");
  const timing = turn.blocks?.findLast((block) => block.kind === "timing");
  const last = turn.messages?.at(-1);
  return turnReview(timing ?? { runId: turn.runId, outcome: turn.unfinished ? "unfinished" : "unknown" }, {
    session, model: turn.config?.model,
    answer: timing?.outcome === "completed" && last?.role === "assistant" ? last.content ?? "" : "",
  });
}

function displayPath(path, cwd) {
  if (!cwd || !isAbsolute(path)) return path;
  const short = relative(cwd, path);
  return !short || isAbsolute(short) || short.split(sep)[0] === ".." ? path : short;
}

export function formatReportedTokens(usage) {
  if (usage?.total_tokens == null) return null;
  return `${usage.total_tokens}${usage.complete ? "" : " (partial)"}`;
}

export function formatReview(report, cwd) {
  const lines = [
    `Turn${report.number ? " #" + report.number : ""}: ${report.outcome}${report.reason ? " (" + report.reason + ")" : ""}`,
    `Model: ${report.model ?? "unknown"}`,
  ];
  if (report.rewound) lines.push("Rewound · excluded from active model history.");
  if (report.durationMs != null) lines.push(`Time: ${formatDuration(report.durationMs)}`);
  const tools = [];
  if (report.tools?.calls != null) tools.push(`Tool calls: ${report.tools.calls}`);
  if (report.tools?.errors != null) tools.push(`Result errors: ${report.tools.errors}`);
  if (tools.length) lines.push(tools.join(" · "));
  if (report.initiallyDirty) lines.push("Workspace already had changes when the turn started.");
  for (const prior of report.continuedFrom ?? []) {
    lines.push(`Earlier turn #${prior.number} · file actions: ${prior.files?.length ?? "unknown"}`);
    for (const file of prior.files ?? []) lines.push(`- ${file.tool} ${displayPath(file.path, cwd)}`);
  }
  if (report.files) {
    lines.push(`File tool actions: ${report.files.length} (excludes shell and external changes)`);
    for (const file of report.files) lines.push(`- ${file.tool} ${displayPath(file.path, cwd)}`);
  } else lines.push("File tool evidence unavailable.");
  if (report.outcome === "unfinished") lines.push("Inspect uncertain effects before continuing.");
  if (!report.checks.length) lines.push("No designated checks recorded.");
  for (const check of report.checks) {
    lines.push(`- ${check.command}: ${check.state} (${check.freshness} at handoff)`);
    if (checkHint(check.reason)) lines.push("  " + checkHint(check.reason));
  }
  if (report.verification !== "not_requested") lines.push(`Required verification: ${report.verification}`);
  if (report.current) {
    const { verification, state, changes, reason } = report.current;
    const detail = changes?.length ? changes.join(", ") : reason?.replaceAll("_", " ");
    lines.push(`Workspace now: ${state}${detail ? " (" + detail + ")" : ""}`);
    lines.push(`Required verification now: ${verification} (no commands replayed)`);
    if (verification === "stale") lines.push("For fresh evidence, submit a new prompt with the required checks.");
  }
  const tokens = formatReportedTokens(report.usage);
  if (tokens != null) lines.push(`Reported tokens: ${tokens}`);
  return lines.join("\n");
}
