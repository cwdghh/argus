/** Persist the session transcript independently of any client display buffer. */
import { excludedPrompt } from "../agent/usage.mjs";
import { runTurn } from "../agent.mjs";
import { nextContextTokens } from "../compact.mjs";
import { sessionConfig } from "../session/index.mjs";
import { consumeAgentEvent, outcomeBlocks, timingBlock } from "../transcript.mjs";

/**
 * Only this layer joins the model loop to a session writer. The caller owns
 * the live display. A failed checkpoint or publication must leave a recoverable
 * prefix and release this run's lock, even if a metadata write failed first.
 */
export async function runRecordedTurn(config, history, prompt, {
  session, displayPrompt = prompt, onEvent, onStarted, followUpIds = [],
  now = Date.now, startedAt = now(), lastUsage, ...options
} = {}) {
  const blocks = [{ kind: "user", text: displayPrompt }];
  let runId;
  let toolStarted;
  let pendingCwd;
  try {
    const result = await runTurn(config, history, prompt, (event) => {
      if (event.type === "tool_call") toolStarted = now();
      if (event.type === "cwd_change") pendingCwd = event.cwd;
      const durationMs = event.type === "tool_result" && toolStarted != null ? now() - toolStarted : undefined;
      if (session) consumeAgentEvent(blocks, event, { durationMs });
      onEvent?.(event, event.type === "user" ? { displayPrompt } : { toolStarted, durationMs });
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
    if (options.parentRunId) timing.parentRunId = options.parentRunId;
    if (session) {
      await session.setCwd(result.cwd);
      await session.setConfig(config);
      const turn = { config: sessionConfig(config), messages: result.messages,
        ...(!excludedPrompt(timing) && followUpIds.length ? { appliedSteering: followUpIds } : {}),
        ...(excludedPrompt(timing) && displayPrompt !== prompt ? { excludedDraft: prompt } : {}),
        blocks: [...blocks, ...notices, timing] };
      if (runId) await session.endRun(runId, turn);
      else await session.appendTurn(turn);
    }
    return { result, timing, notices };
  } catch (error) {
    if (runId) {
      try { await session.leaveRunUnfinished(); }
      catch (cleanup) { throw new AggregateError([error, cleanup], `${error.message}. Cleanup failed: ${cleanup.message}`); }
    }
    throw error;
  }
}
