/** Shared frontend contract for running and recording one turn. */
import { excludedPrompt } from "./agent/usage.mjs";
import { runTurn } from "./agent.mjs";
import { nextContextTokens } from "./compact.mjs";
import { checksPassed, summarizeEvidence } from "./agent/evidence.mjs";
import { formatDuration } from "./format.mjs";
import { sessionConfig } from "./session/index.mjs";
import { consumeAgentEvent } from "./transcript.mjs";

export function continuationTarget(blocks, unfinishedRuns = []) {
  // A newer run must never hide an older decision about an uncertain effect.
  const uncertain = unfinishedRuns.findLast((run) => run.uncertainCalls?.length && !run.resolution);
  const pending = uncertain ?? unfinishedRuns.findLast((run) => run.resolution !== "continued");
  if (pending) return pending;
  const last = blocks.findLast((block) => block.kind === "timing" && !excludedPrompt(block));
  return last?.outcome && last.outcome !== "completed" ? last : null;
}

export function continuationPrompt(decision, prompt = "") {
  const note = decision === "retry" ? "The user chose retry. Inspect existing effects before repeating anything."
    : decision === "abandon" ? "The user chose abandon. Do not repeat the uncertain attempt." : "";
  return ["Continue the previous task from recorded progress.",
    "Inspect the current workspace and do not repeat completed tool actions.", note, prompt].filter(Boolean).join(" ");
}

function outcomeBlocks(result) {
  const blocks = [];
  const { outcome, message, evidence } = result;
  if (outcome !== "completed") {
    const detail = message ?? (outcome === "truncated" ? "model output reached its limit" : outcome);
    if (outcome === "failed") blocks.push({ kind: "error", text: detail });
    else blocks.push({ kind: "result", ok: false,
      summary: outcome === "interrupted" ? "⏹ interrupted" : `${outcome}: ${detail}` });
  }
  const checks = summarizeEvidence(evidence);
  if (checks) blocks.push({ kind: "result", ok: checksPassed(evidence.checks), summary: "checks: " + checks });
  return blocks;
}

function timingBlock(result, model, durationMs) {
  const { runId, outcome, reason, partial, usage, requestUsage, toolAttempts, evidence } = result;
  return {
    kind: "timing", summary: `${outcome} in ${formatDuration(durationMs)}`,
    runId, outcome, reason, partial, model, durationMs, usage, requestUsage, toolAttempts, evidence,
  };
}

/**
 * Only this layer joins the model loop to a session writer. The caller owns
 * the live display. A failed checkpoint or publication must leave a recoverable
 * prefix and release this run's lock, even if a metadata write failed first.
 */
export async function runRecordedTurn(config, history, prompt, {
  session, blocks = [], displayPrompt = prompt, onEvent, onStarted, followUpIds = [],
  now = Date.now, startedAt = now(), lastUsage, ...options
} = {}) {
  const start = blocks.length;
  blocks.push({ kind: "user", text: displayPrompt });
  let runId;
  let toolStarted;
  let pendingCwd;
  try {
    const result = await runTurn(config, history, prompt, (event) => {
      if (event.type === "tool_call") toolStarted = now();
      if (event.type === "cwd_change") pendingCwd = event.cwd;
      const durationMs = event.type === "tool_result" && toolStarted != null ? now() - toolStarted : undefined;
      consumeAgentEvent(blocks, event, { durationMs });
      onEvent?.(event, toolStarted);
    }, {
      ...options, lastTokens: nextContextTokens(lastUsage),
      artifactDir: session?.artifactDir?.(),
      contextArtifactPath: session?.contextArtifactPath?.bind(session),
      onContextRevision: session?.saveContextRevision?.bind(session),
      onRunStart: session?.beginRun && (async (data) => {
        await session.beginRun(data);
        runId = data.runId;
        await onStarted?.(runId);
      }),
      onCheckpoint: session?.beginRun && (async ({ runId, kind, ...data }) => {
        await session.checkpoint(runId, kind, data);
        if (kind === "tool_result" && pendingCwd) {
          await session.setCwd(pendingCwd);
          pendingCwd = null;
        }
      }),
    });
    const notices = outcomeBlocks(result);
    const timing = timingBlock(result, config.model, now() - startedAt);
    if (session) {
      await session.setCwd(result.cwd);
      await session.setConfig(config);
      const turn = { config: sessionConfig(config), messages: result.messages,
        ...(!excludedPrompt(timing) && followUpIds.length ? { appliedSteering: followUpIds } : {}),
        ...(excludedPrompt(timing) && displayPrompt !== prompt ? { excludedDraft: prompt } : {}),
        blocks: [...blocks.slice(start), ...notices, timing] };
      if (runId) await session.endRun(runId, turn);
      else await session.appendTurn(turn);
    }
    blocks.push(...notices, timing);
    return { result, timing, notices };
  } catch (error) {
    if (runId) {
      try { await session.leaveRunUnfinished(); }
      catch (cleanup) { throw new AggregateError([error, cleanup], `${error.message}. Cleanup failed: ${cleanup.message}`); }
    }
    throw error;
  }
}
