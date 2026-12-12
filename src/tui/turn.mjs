/** TUI turn lifecycle: agent events, visible timing, and session persistence. */
import { suffix } from "../graphemes.mjs";
import { excludedPrompt } from "../agent/usage.mjs";
import { checksPassed } from "../agent/evidence.mjs";
import { runRecordedTurn } from "../turn.mjs";
import { handleSteeringInput } from "./steering.mjs";

// Agent events whose block projection changes the transcript; only these
// invalidate the rendered-line cache (usage/cwd_change/assistant_* do not).
const BLOCK_PROJECTING_EVENTS = new Set([
  "user",
  "thinking_delta",
  "text_delta",
  "tool_call",
  "tool_result",
  "approval",
  "compacted",
  "retrying",
  "steering",
]);

function trackActivity(tui, ev, toolStarted) {
  if (ev.type === "tool_call") {
    tui.activeToolStartedAt = toolStarted;
    tui.activeTool = { name: ev.name, args: ev.args };
    if (tui.mode !== "aborting") tui.mode = "working";
  } else if (ev.type === "tool_output") {
    if (tui.activeTool) tui.activeTool.outputPreview = suffix(ev.text.replace(/\s+/g, " ").trim(), 100);
  } else if (ev.type === "thinking_delta") {
    tui.mode = "thinking";
  } else if (ev.type === "text_delta" || ev.type === "tool_result" || ev.type === "compacted" || ev.type === "retrying") {
    if (tui.mode !== "aborting") tui.mode = "working";
  } else if (ev.type === "cwd_change") {
    tui.cwd = ev.cwd;
  } else if (ev.type === "usage") {
    tui.turnUsage = ev.usage;
  }
  if (ev.type === "tool_result") {
    tui.activeToolStartedAt = null;
    tui.activeTool = null;
  }
  if (BLOCK_PROJECTING_EVENTS.has(ev.type)) tui._renderStamp++;
  tui.dirtyRendered = true;
}

async function markApplied(tui, item) {
  await tui.session.settleSteering(item.runId, item.id, "applied");
  tui.steeringQueue = tui.steeringQueue.filter((queued) => queued.id !== item.id);
}

export async function submitTurn(tui) {
  if (tui.transition || (tui.tabs && tui.tabs.active !== tui)) return;
  if (tui.mode !== "idle") {
    const draft = tui.editor.buffer.trim();
    if (tui.tabs && !tui.pendingConfirm && /^\/(open|tabs)(\s|$)/.test(draft)) {
      tui.editor.buffer = "";
      tui.editor.cursor = 0;
      return tui.runCommand(draft);
    }
    if (!draft.startsWith("/steer ")) return;
    await handleSteeringInput(tui, draft.slice(7), true);
    return;
  }
  if (tui.pendingConfirm) return; // a confirmation is in flight; Enter submits y/n via insertText
  let text = tui.editor.buffer.trim();
  if (!text) return;
  if (tui.recoveryRequired && !text.startsWith("/")) {
    tui.pushBlock({ kind: "error", text: `the last run could not be finalized; use /resume ${tui.sessionName ?? "<session>"} to inspect its saved prefix before continuing` });
    return;
  }
  const uncertain = tui.unfinishedRuns.find((run) => run.uncertainCalls?.length && !run.resolution);
  if (uncertain && !text.startsWith("/")) {
    tui.pushBlock({ kind: "error", text: `run ${uncertain.runId} has uncertain tool effects; inspect them, then use /resolve retry or /resolve abandon` });
    return;
  }
  const parentRunId = tui.nextContinuationParent;
  tui.nextContinuationParent = null;
  const followUpSteering = text.startsWith("/") ? [] : [...tui.steeringQueue];
  if (followUpSteering.length) {
    const queuedText = followUpSteering.map((item) => item.text).join("\n");
    if (!text.startsWith(queuedText)) text = `${queuedText}\n${text}`;
  }
  const pasteMeta = tui.editor.lastPaste;
  tui.editor.lastPaste = null;
  tui.editor.draft = null;
  tui.editor.buffer = "";
  tui.editor.cursor = 0;
  tui.suggestion = null;
  if (text.startsWith("/")) {
    await tui.runCommand(text);
    return;
  }
  const designatedChecks = [...tui.checkCommands];
  const verifyCommands = [...tui.verifyCommands];
  tui.checkCommands = [];
  tui.verifyCommands = [];
  tui.mode = "working";
  tui.activityStartedAt = tui.now();
  tui.lastClockTick = -1;
  tui.turnUsage = null;
  tui.dirtyRendered = true;

  if (tui.editor.history[tui.editor.history.length - 1] !== text) tui.editor.history.push(text);
  tui.editor.historyIndex = -1;
  const ac = new AbortController();
  tui.abortController = ac;
  try {
    const { result, timing } = await runRecordedTurn(tui.config, tui.history, text, {
      session: tui.session, blocks: tui.blocks, displayPrompt: tui.userPromptText(text, pasteMeta),
      now: tui.now, startedAt: tui.activityStartedAt, lastUsage: tui.lastTurnUsage,
      signal: ac.signal, cwd: tui.cwd, parentRunId,
      historyTurnSizes: tui.historyTurnSizes, contextRevision: tui.contextRevision,
      checkCommands: designatedChecks, verifyCommands,
      authorize: (request) => tui.confirm(request),
      onEvent: (event, toolStarted) => trackActivity(tui, event, toolStarted),
      onStarted: (runId) => { tui.activeRunId = runId; },
      followUpIds: followUpSteering.map((item) => item.id),
      takeSteering: () => tui.steeringQueue.filter((item) => !followUpSteering.includes(item)),
      markSteeringApplied: (item) => markApplied(tui, item),
    });
    if (tui.tabs && tui.tabs.active !== tui) {
      const required = result.evidence?.checks?.filter((check) => check.required) ?? [];
      tui.unread = result.outcome === "completed" && required.length && !checksPassed(required)
        ? "unverified" : result.outcome;
    }
    tui.history.push(...result.messages);
    if (result.messages.length) tui.historyTurnSizes.push(result.messages.length);
    if (result.contextRevision) tui.contextRevision = result.contextRevision;
    tui.cwd = result.cwd;
    tui.lastTurnDurationMs = timing.durationMs;
    if (excludedPrompt(timing)) {
      tui.checkCommands.unshift(...designatedChecks);
      tui.verifyCommands.unshift(...verifyCommands);
      tui.pushBlock({ kind: "result", ok: false, summary: "Press ↑ to edit the rejected prompt." });
      return;
    }
    tui.steeringQueue = tui.steeringQueue.filter((item) => !followUpSteering.includes(item));
    const parent = tui.unfinishedRuns.find((run) => run.runId === parentRunId);
    if (parent) parent.resolution = "continued";
    tui.lastTurnUsage = timing.usage;
    if (tui.session && ["limited", "interrupted"].includes(result.outcome)) {
      tui.pushBlock({ kind: "assistant", text: verifyCommands.length
        ? "Use /verify again for required checks, then /continue to resume."
        : "Use /continue to resume from this turn." });
    }
  } catch (error) {
    if (tui.tabs && tui.tabs.active !== tui) tui.unread = "failed";
    const stale = error.code === "STALE_SESSION";
    if (stale) tui.unsent = { text, checks: designatedChecks, verify: verifyCommands };
    if (tui.activeRunId || stale) tui.recoveryRequired = true;
    else {
      tui.checkCommands.unshift(...designatedChecks);
      tui.verifyCommands.unshift(...verifyCommands);
    }
    tui.pushBlock({ kind: "error", text: stale
      ? error.message + " to recover your unsent prompt in the same folder."
      : tui.recoveryRequired
      ? `could not save session: ${error.message}. Use /resume ${tui.sessionName} before continuing.`
      : error.message });
  } finally {
    tui._renderStamp++;
    tui.turnUsage = null;
    tui.abortController = null;
    tui.activeRunId = null;
    tui.aborting = false;
    tui.activeTool = null;
    tui.activeToolStartedAt = null;
    tui.activityStartedAt = null;
    tui.mode = "idle";
    if (tui.steeringQueue.length) {
      const queuedText = tui.steeringQueue.map((item) => item.text).join("\n");
      if (!tui.editor.buffer.trim()) {
        tui.editor.buffer = queuedText;
        tui.editor.cursor = queuedText.length;
      }
      tui.pushBlock({ kind: "result", ok: true, summary: "steering arrived after the run boundary; it is queued for the next prompt" });
    }
    // Leave the scroll anchor alone: a user who scrolled back during
    // generation keeps reading the same spot instead of being yanked to
    // the bottom when the turn ends. The default (null) follows anyway.
    tui.dirtyRendered = true;
  }
}
