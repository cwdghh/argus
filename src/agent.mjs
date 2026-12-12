/**
 * UI-independent turn coordinator: compact history, request a model step,
 * execute its tools sequentially, and preserve a replayable outcome.
 * Supporting policy and I/O live in agent/; frontends import runTurn here.
 */
import { randomUUID } from "node:crypto";
import { toolsFor } from "./tools.mjs";
import { COMPACT_DEFAULTS, maybeCompact } from "./compact.mjs";
import { planContext } from "./agent/context.mjs";
import { createToolState } from "./tool-state.mjs";
import { pricingProfile } from "./astra.mjs";
import { runModelStep, stepBody } from "./agent/model-step.mjs";
import { executeToolCall } from "./agent/tool-call.mjs";
import { excludedPrompt, lastRequestUsage, reportedRequestUsage, totalReportedUsage, turnTotals } from "./agent/usage.mjs";
import { canonicalToolCall, detectCallLoop, LOOP_WINDOW, protocolSafeMessages, stableStringify } from "./agent/turn-state.mjs";
import { createEvidence, verificationPrompt } from "./agent/evidence.mjs";
import { workspaceFingerprint } from "./agent/workspace.mjs";

/**
 * Run one user prompt through the tool-calling loop.
 *
 * @param {object}  config     resolved config from config.mjs
 * @param {Array}   history    full conversation so far (outside this turn)
 * @param {string}  userMessage the new user prompt
 * @param {(event: object) => void} [onEvent] called with {type, ...} as things happen
 * @param {{
 *   signal?: AbortSignal,
 *   cwd?: string,
 *   confirm?: (cmd: string) => Promise<boolean>,
 *   authorize?: (request: object) => Promise<boolean>,
 *   checkCommands?: string[],
 *   verifyCommands?: string[],
 *   maxSteps?: number,
 *   maxToolResultChars?: number,
 *   maxTurnToolResultChars?: number,
 *   maxRequestChars?: number,
 *   compactAtTokens?: number,
 *   compactAtChars?: number,
 *   keepTurns?: number,
 *   lastTokens?: number|null,
 *   onRunStart?: (data: object) => Promise<void>,
 *   onCheckpoint?: (data: object) => Promise<void>,
 *   contextRevision?: object,
 *   historyTurnSizes?: number[],
 *   contextArtifactPath?: () => string,
 *   onContextRevision?: (revision: object, source: Array) => Promise<object>,
 * }} [opts]
 * @returns {Promise<{ runId: string, outcome: string, reason: string|null, messages: Array, partial: object|null, finalText: string, cwd: string, usage: object|null, requestUsage: object }>}
 */
export async function runTurn(config, history, userMessage, onEvent = () => {}, opts = {}) {
  const { signal } = opts;
  let cwd = opts.cwd || process.cwd();
  const confirm = opts.confirm || null;
  const authorize = opts.authorize || null;
  const toolList = toolsFor(config);
  if (config.readOnlyRoot) {
    config = { ...config, systemPrompt: [config.systemPrompt,
      "Read-only inspection. Use read on '.' to list entries and on files to inspect text. " +
      "You cannot change files or run commands. Explain any unverified steps."].filter(Boolean).join("\n\n") };
  }
  const maxSteps = opts.maxSteps ?? config.maxSteps ?? 100;
  const maxToolResultChars = opts.maxToolResultChars ?? config.maxToolResultChars ?? 50_000;
  const maxTurnToolResultChars = opts.maxTurnToolResultChars ?? config.maxTurnToolResultChars ?? 400_000;
  const maxRequestChars = opts.maxRequestChars ?? config.maxRequestChars ?? COMPACT_DEFAULTS.compactAtChars;
  // Loop-level retries for a model step that died before any visible text
  // streamed (the in-request `request()` retries already cover the initial
  // POST); reuses the same budget the request layer uses.
  const stepRetries = config.maxRetries ?? 2;
  const toolState = createToolState();
  const runId = randomUUID();
  const requestAttempts = [];
  const toolAttempts = [];
  const tracking = opts.checkCommands?.length || opts.verifyCommands?.length;
  if (tracking && config.readOnlyRoot) throw new Error("read-only mode cannot run shell checks");
  const evidence = createEvidence(opts.checkCommands, tracking ? await workspaceFingerprint(cwd) : null, cwd, opts.verifyCommands);
  userMessage = verificationPrompt(userMessage, evidence.checks);
  let steps = 0;
  let turnToolResultChars = 0;
  let toolOrdinal = 0;
  let pendingText = "";
  let pendingReasoning = "";
  let lastSnapshotAt = Date.now();
  let snapshotQueue = Promise.resolve();

  const flushSnapshot = () => {
    if (!opts.onCheckpoint || (!pendingText && !pendingReasoning)) return snapshotQueue;
    const text = pendingText;
    const reasoning = pendingReasoning;
    pendingText = "";
    pendingReasoning = "";
    for (let offset = 0; offset < Math.max(text.length, reasoning.length); offset += 4_096) {
      const chunk = { runId, kind: "partial_delta", text: text.slice(offset, offset + 4_096),
        reasoning: reasoning.slice(offset, offset + 4_096) };
      snapshotQueue = snapshotQueue.then(() => opts.onCheckpoint(chunk));
      snapshotQueue.catch(() => {}); // observed at the next awaited boundary
    }
    lastSnapshotAt = Date.now();
    return snapshotQueue;
  };
  const checkpoint = async (kind, payload = {}) => {
    if (!opts.onCheckpoint) return;
    await flushSnapshot();
    await opts.onCheckpoint({ runId, kind, ...payload });
  };

  // Everything created during this turn (assistant replies + tool results).
  const turnMessages = [{ role: "user", content: userMessage }];
  onEvent({ type: "user", text: userMessage });

  const ledger = { attempts: requestAttempts };

  const emit = (event) => {
    if (event.type === "text_delta") pendingText += event.delta;
    else if (event.type === "thinking_delta") pendingReasoning += event.delta;
    if ((pendingText.length + pendingReasoning.length >= 4_096 || Date.now() - lastSnapshotAt >= 2_000) &&
        (pendingText || pendingReasoning)) flushSnapshot();
    if (event.type === "request_attempt") {
      requestAttempts.push({ id: event.attemptId, modelStepId: `${runId}:step:${steps}`, model: event.model, usage: null });
    } else if (event.type === "request_usage") {
      const attempt = requestAttempts.at(-1);
      const report = reportedRequestUsage(event.usage);
      if (attempt && attempt.id === event.attemptId && report) {
        // The prompt is fixed for this attempt, even if a later delta only
        // updates completion and total. Never borrow input across retries.
        report.prompt_tokens ??= attempt.usage?.prompt_tokens ?? null;
        attempt.usage = report;
        const profile = pricingProfile(config, event.serviceTier);
        if (profile) attempt.pricing = profile;
        else delete attempt.pricing;
        if (report.prompt_tokens != null) onEvent({ type: "usage", usage: report });
      }
    }
    onEvent(event);
  };
  const preservePartial = (partial) => {
    if (!partial?.text && !partial?.reasoning) return null;
    const saved = { text: partial.text ?? "", reasoning: partial.reasoning ?? "" };
    if (saved.text) turnMessages.push({ role: "assistant", content: saved.text, partial: true });
    return saved;
  };
  const finish = async (outcome, reason = null, { partial = null, finalText = "", message = null } = {}) => {
    const record = { reason, requestUsage: ledger };
    return {
      runId, outcome, reason, message,
      messages: excludedPrompt(record) ? [] : protocolSafeMessages(turnMessages),
      partial, finalText, cwd,
      usage: lastRequestUsage(record),
      requestUsage: { ...ledger, totals: turnTotals(record) },
      toolAttempts,
      evidence: await evidence.result(),
      contextRevision,
    };
  };

  let contextRevision = opts.contextRevision ?? null;

  // Rolling window of executed (call, result) pairs for the no-progress guard.
  // Keying whole pairs — not just consecutive ones — lets the guard catch an
  // A/B/A/B alternation that a plain repeat-streak would reset on every change.
  const loopWindow = [];

  const applySteering = async (calls, startIndex, ordinalBase) => {
    const queued = await opts.takeSteering?.() ?? [];
    if (queued.length === 0) return false;
    for (let index = startIndex; index < calls.length; index++) {
      const call = calls[index];
      const result = { error: true, code: "not_executed", message: "superseded by steering; this tool call never ran" };
      const message = { role: "tool", tool_call_id: call.id, content: JSON.stringify(result) };
      await checkpoint("tool_result", { ordinal: ordinalBase + index + 1, message });
      turnMessages.push(message);
      emit({ type: "tool_call", name: call.function?.name ?? "", args: {}, id: call.id });
      emit({ type: "tool_result", name: call.function?.name ?? "", ok: false, result, id: call.id });
    }
    for (const item of queued) {
      await checkpoint("steering", { id: item.id, text: item.text });
      turnMessages.push({ role: "user", content: item.text });
      await opts.markSteeringApplied?.(item);
      emit({ type: "steering", id: item.id, text: item.text });
    }
    return true;
  };

  try {
    if (opts.onRunStart) await opts.onRunStart({ runId, prompt: userMessage, cwd, model: config.model,
      ...(opts.parentRunId ? { parentRunId: opts.parentRunId } : {}) });
    const serialize = (prefix, remaining) => stepBody(config, [...prefix, ...turnMessages], toolList, {
      remaining, maxToolChars: maxToolResultChars, maxRequestChars,
    });
    let { history: sendHistory, compacted, revision, body: initialBody } =
      planContext(history, opts, (prefix) => serialize(prefix, maxSteps), maxRequestChars);
    contextRevision = revision;
    if (compacted) {
      if (opts.onContextRevision) {
        contextRevision = await opts.onContextRevision(revision, history.slice(0, revision.coveredMessages));
        // Custom stores can return a different artifact location.
        if (contextRevision.artifactPath !== revision.artifactPath) {
          sendHistory = maybeCompact(history, { previousRevision: contextRevision, lastTokens: 0 }).history;
          initialBody = serialize(sendHistory, maxSteps);
        }
      }
      emit({ type: "compacted" });
    }
    while (true) {
      if (steps >= maxSteps) {
        return finish("limited", "step_limit", { message: `agent stopped after ${maxSteps} model steps (ARGUS_MAX_STEPS)` });
      }
      steps++;
      const body = initialBody ?? serialize(sendHistory, maxSteps - steps + 1);
      initialBody = null;
      if (body.length > maxRequestChars) {
        return finish("limited", "request_size_limit", {
          message: `agent stopped before sending ${body.length} characters; the active request exceeds the ${maxRequestChars}-character context safety limit` +
            (requestAttempts.length ? "" : ". Prompt excluded from future requests. Shorten it or start a fresh session."),
        });
      }
      const { message: reply, finishReason, aborted, partial } = await runModelStep(
        config, body, { onEvent: emit, signal, stepRetries }
      );
      await flushSnapshot();

      // Partial tool arguments are diagnostic only. Keep observed text once.
      if (aborted) {
        const saved = preservePartial(partial);
        return finish("interrupted", "user_abort", { partial: saved, finalText: saved?.text ?? "" });
      }

      const toolCalls = reply.tool_calls ?? [];
      if (finishReason === "length") {
        // The model hit its output/context limit. Keep what it said (marked
        // truncated) instead of discarding the reply, and turn any un-executed
        // tool_calls into explicit "never ran" error results so the persisted
        // turn still satisfies tool-call pairing.
        reply.truncated = true;
        turnMessages.push(reply);
        await checkpoint("assistant", { message: reply });
        for (const call of toolCalls) {
          turnMessages.push({
            role: "tool",
            tool_call_id: call.id,
            content: JSON.stringify({
              error: true,
              truncated: true,
              message: 'model output was truncated (finish_reason "length"); this tool call never ran',
            }),
          });
        }
        return finish("truncated", "model_length", { finalText: reply.content ?? "" });
      }

      // A completed final reply wins a late stop. A pending tool batch must
      // still observe cancellation before dispatching any side effect.
      if (signal?.aborted && toolCalls.length > 0) {
        turnMessages.push(reply);
        await checkpoint("assistant", { message: reply });
        return finish("interrupted", "user_abort");
      }

      // The assistant message becomes part of the conversation only after its
      // tool-call shape is known to be protocol-safe.
      turnMessages.push(reply);
      await checkpoint("assistant", { message: reply });
      if (toolCalls.length === 0) {
        // No tools requested -> the model gave its final answer.
        emit({ type: "assistant_end", text: reply.content ?? "" });
        return finish("completed", null, { finalText: reply.content ?? "" });
      }

      const ordinalBase = toolOrdinal;
      toolOrdinal += toolCalls.length;

      // Execute each requested tool call in sequence and feed the results back as
      // `tool` messages. Some endpoints ignore `parallel_tool_calls:false` and
      // return several at once; they still never run in parallel, and each is
      // executed exactly once. The model does not actually run anything itself.
      let steered = false;
      for (let callIndex = 0; callIndex < toolCalls.length; callIndex++) {
        if (await applySteering(toolCalls, callIndex, ordinalBase)) {
          steered = true;
          break;
        }
        const call = toolCalls[callIndex];
        const repeatKey = canonicalToolCall(call);
        const loop = detectCallLoop(repeatKey, loopWindow);
        if (loop) {
          const message = loop.period === 1
            ? `agent stopped: the model repeated the same no-progress tool call 3 times (${loop.name ?? "(missing name)"}); this looks like a loop — refusing to keep generating`
            : `agent stopped: the model alternated two no-progress tool calls 3 times (${loop.names}); this looks like a loop — refusing to keep generating`;
          return finish("limited", loop.period === 1 ? "repeated_tool_call" : "alternating_tool_calls", { message });
        }
        if (steps >= maxSteps) {
          return finish("limited", "step_limit_before_tool", {
            message: `agent stopped after ${maxSteps} model steps (ARGUS_MAX_STEPS) before executing another tool; no follow-up model step remains to report its result`,
          });
        }
        const remainingToolChars = maxTurnToolResultChars - turnToolResultChars;
        if (remainingToolChars < 500) {
          return finish("limited", "tool_result_budget", {
            message: `agent stopped before another tool call: this turn reached its ${maxTurnToolResultChars}-character tool-result budget`,
          });
        }
        const toolAttemptId = `${runId}:tool:${toolAttempts.length + 1}`;
        const toolAttempt = {
          id: toolAttemptId,
          modelStepId: `${runId}:step:${steps}`,
          providerCallId: call.id,
          name: call?.function?.name ?? "",
          resultError: null,
        };
        toolAttempts.push(toolAttempt);
        let toolArgs = {};
        try { toolArgs = JSON.parse(call?.function?.arguments ?? "{}"); } catch { /* executor reports invalid JSON */ }
        const toolCwd = cwd;
        const checkFingerprint = await evidence.beforeTool(toolAttempt.name, toolArgs, toolCwd);
        const toolStartedAt = new Date().toISOString();
        const { result, cwd: nextCwd, executed } = await executeToolCall(call, {
          cwd,
          readOnlyRoot: config.readOnlyRoot,
          signal,
          confirm,
          authorize,
          maxToolResultChars: Math.min(maxToolResultChars, remainingToolChars),
          artifactDir: opts.artifactDir,
          toolState,
          onEvent: emit,
          attemptId: toolAttemptId,
          beforeExecute: ({ tool, args, cwd: toolCwd }) => checkpoint("tool_intent", {
            ordinal: ordinalBase + callIndex + 1, callId: call.id, tool, args, cwd: toolCwd,
          }),
        });
        toolAttempt.resultError = result?.error === true;
        const toolEndedAt = new Date().toISOString();
        cwd = nextCwd;
        const serializedResult = JSON.stringify(result);
        turnToolResultChars += serializedResult.length;
        turnMessages.push({
          role: "tool",
          tool_call_id: call.id,
          content: serializedResult,
        });
        await checkpoint("tool_result", { ordinal: ordinalBase + callIndex + 1, message: turnMessages.at(-1) });
        await evidence.afterTool({ name: toolAttempt.name, args: toolArgs, result, cwd: toolCwd, executed,
          attemptId: toolAttemptId, before: checkFingerprint, startedAt: toolStartedAt, endedAt: toolEndedAt });
        const resultKey = stableStringify(result);
        loopWindow.push({
          key: `${repeatKey}\u0000${resultKey}`,
          callKey: repeatKey,
          name: call?.function?.name ?? "(missing name)",
        });
        if (loopWindow.length > LOOP_WINDOW) loopWindow.shift();

        // Stop early if aborted (e.g. while a tool was running).
        if (signal?.aborted) {
          return finish("interrupted", "user_abort");
        }
      }
      if (steered) continue;
      if (await applySteering([], 0, toolOrdinal)) continue;
      // Loop again: the model now sees the tool results and can continue.
    }
  } catch (err) {
    if (err.operational || (signal?.aborted && !err.eventCallbackError && (err.name === "AbortError" || err === signal.reason))) {
      if (!signal?.aborted && err.contextExceeded && steps === 1 && !err.partial?.text && !err.partial?.reasoning) {
        return finish("limited", "prompt_context_limit", {
          message: "Provider rejected the first request as too long. Prompt excluded from future requests. " +
            "Shorten it, lower ARGUS_COMPACT_TOKENS or start a fresh session.",
        });
      }
      const saved = preservePartial(err.partial);
      return finish(signal?.aborted ? "interrupted" : "failed", signal?.aborted ? "user_abort" : "model_error", {
        partial: saved,
        finalText: saved?.text ?? "",
        message: signal?.aborted ? "interrupted by user" : err.message,
      });
    }
    // Programming failures still throw with the completed audit trail.
    err.turnMessages = protocolSafeMessages(turnMessages);
    err.cwd = cwd;
    err.runId = runId;
    err.requestUsage = { ...ledger, totals: totalReportedUsage(requestAttempts) };
    err.usage = lastRequestUsage(err);
    err.toolAttempts = toolAttempts;
    err.evidence = await evidence.result();
    throw err;
  }
}
