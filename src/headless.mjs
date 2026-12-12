/**
 * Headless one-shot mode: run a single prompt without the TUI.
 *
 *   node src/main.mjs "your prompt" [--session name]
 *
 * Separation of streams:
 *   - assistant text        -> stdout (clean, pipable)
 *   - reasoning / errors    -> stderr (so stdout stays useful when piped)
 *   - tool calls + results  -> stderr
 *
 * If a --session name is given, the turn is appended to that session (resuming
 * its history first) and the working directory is persisted there — even when
 * the turn errors, so the error block is preserved.
 */
import { lastRequestUsage } from "./agent/usage.mjs";
import { runRecordedTurn, continuationPrompt, continuationTarget } from "./turn.mjs";
import { checkProject, loadSession, sessionData } from "./session/index.mjs";
import { formatDuration, summarize, toolLabel } from "./format.mjs";
import { turnReview } from "./review.mjs";

export async function runHeadless(config, prompt, options = {}) {
  const controller = new AbortController();
  const termination = { signal: controller.signal, code: null };
  let forceTimer = null;
  const stop = (code) => {
    if (termination.code) return;
    termination.code = code;
    controller.abort();
    forceTimer = setTimeout(() => process.exit(code), 4_000);
  };
  const onSigterm = () => stop(143);
  const onSigint = () => stop(130);
  process.once("SIGTERM", onSigterm);
  process.once("SIGINT", onSigint);
  try {
    return await runHeadlessOnce(config, prompt, { ...options, termination });
  } finally {
    process.removeListener("SIGTERM", onSigterm);
    process.removeListener("SIGINT", onSigint);
    clearTimeout(forceTimer);
  }
}

async function runHeadlessOnce(config, prompt, {
  session, cwd, stdout, stderr, continueRun, resolution, checkCommands, verifyCommands, termination, json, modelOverride,
}) {
  // Streams are injectable so tests can capture output without monkeypatching.
  const writeOut = stdout || ((s) => process.stdout.write(s));
  const writeErr = stderr || ((s) => process.stderr.write(s));

  const loaded = session ? await loadSession(session.name) : null;
  const { history, turnSizes, contextRevision, cwd: savedCwd, model, blocks, warnings } = sessionData(loaded);
  const lastUsage = lastRequestUsage(blocks.findLast((block) => block.kind === "timing"));
  let parentRunId;
  if (session) {
    checkProject(cwd, savedCwd);
    session.restoreMetadata?.(loaded?.meta);
    if (model && !modelOverride) config = { ...config, model };
    for (const warning of warnings) writeErr(`warning: ${warning}\n`);
    const target = continuationTarget(blocks, loaded?.meta?.unfinishedRuns);
    if (continueRun) {
      if (!target?.runId) throw new Error("no unfinished run to continue in this session");
      if (target.uncertainCalls?.length && !target.resolution && !resolution) {
        throw new Error(`run ${target.runId} has uncertain tool effects; inspect them, then pass --resolve retry or abandon`);
      }
      if (resolution) {
        if (!target.uncertainCalls?.length) throw new Error("--resolve applies only to an uncertain tool attempt");
        await session.resolveRun(target.runId, resolution);
      }
      parentRunId = target.runId;
      prompt = continuationPrompt(resolution ?? target.resolution, prompt);
    } else if (target?.uncertainCalls?.length && !target.resolution) {
      throw new Error(`run ${target.runId} has uncertain tool effects; inspect them before starting another task`);
    }
  } else if (continueRun) {
    throw new Error("continuation requires a named session");
  }

  let sawText = false;
  let record;
  try {
    record = await runRecordedTurn(config, history, prompt, {
      session, signal: termination.signal, cwd: cwd ?? savedCwd ?? process.cwd(),
      lastUsage, historyTurnSizes: turnSizes, contextRevision, parentRunId, checkCommands, verifyCommands,
      onEvent(ev) {
        if (ev.type === "user") {
          writeErr(`❯ ${ev.text}\n`);
        } else if (ev.type === "thinking_delta") {
          writeErr(`… ${ev.delta}`);
        } else if (ev.type === "text_delta") {
          if (!json) writeOut(ev.delta);
          sawText = true;
        } else if (ev.type === "tool_call") {
          writeErr(`⚙ ${toolLabel(ev.name, ev.args)}\n`);
        } else if (ev.type === "tool_result") {
          writeErr(`   ${ev.ok ? "✓" : "✗"} ${summarize(ev.result)}\n`);
        } else if (ev.type === "approval") {
          if (ev.approved) writeErr(`   ✓ approved ${ev.tool} in ${ev.cwd}: ${ev.reason}\n`);
        } else if (ev.type === "compacted") {
          writeErr("… earlier context compacted\n");
        } else if (ev.type === "retrying") {
          const why = ev.reason === "quota" ? "insufficient quota" : "transient failure";
          writeErr(`retrying (${why}, attempt ${ev.attempt}/${ev.budget}) in ${formatDuration(ev.delayMs)}\n`);
        }
      },
    });
  } catch (error) {
    writeErr(`\nerror: ${error.message}\n`);
    process.exitCode = termination.code ?? 1;
    return;
  }
  const { result, timing, notices } = record;
  for (const block of notices) {
    writeErr((block.kind === "error" ? "error: " + block.text : block.summary) + "\n");
  }
  if (session && ["limited", "interrupted"].includes(result.outcome)) {
    writeErr(`Resume with --continue --session ${session.name}` +
      (verifyCommands?.length ? " and repeat --verify for checks you still require" : "") + "\n");
  }
  const report = turnReview(timing, { session: session?.name, answer: result.finalText });
  if (json) writeOut(JSON.stringify(report) + "\n");
  else if (sawText || result.outcome === "interrupted") writeOut("\n");
  if (report.verification === "unmet") writeErr("required verification unmet; see checks above\n");
  process.exitCode = termination.code ?? (result.outcome === "completed"
    ? (report.verification === "unmet" ? 2 : 0)
    : result.outcome === "interrupted" ? 130 : 1);
  return report;
}
