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
import { suggestContinuation } from "./agent/evidence.mjs";
import { excludedPrompt } from "./agent/usage.mjs";
import { openConversation, RecoveryError } from "./core/conversation.mjs";
import { formatDuration, summarize, toolLabel } from "./format.mjs";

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
  session, cwd, onReady, stdout, stderr, continueRun, resolution, checkCommands, verifyCommands, termination, json, modelOverride,
}) {
  // Streams are injectable so tests can capture output without monkeypatching.
  const writeOut = stdout || ((s) => process.stdout.write(s));
  const writeErr = stderr || ((s) => process.stderr.write(s));

  if (continueRun && !session) throw new Error("continuation requires a named session");
  const { conversation, warnings } = await openConversation(config, { session, cwd, modelOverride });
  await onReady?.(conversation);
  for (const warning of warnings) writeErr(`warning: ${warning}\n`);

  let sawText = false;
  let record;
  try {
    record = await conversation.submit(prompt, {
      signal: termination.signal, continueRun, resolution, checkCommands, verifyCommands, oneShot: !session,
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
    if (error instanceof RecoveryError) {
      if (conversation.unresolved) error.message += "; inspect effects, then use --continue --resolve retry or abandon";
      throw error;
    }
    writeErr(`\nerror: ${error.message}\n`);
    process.exitCode = termination.code ?? 1;
    return;
  }
  const { result, timing, notices, report } = record;
  for (const block of notices) {
    writeErr((block.kind === "error" ? "error: " + block.text : block.summary) + "\n");
  }
  if (session && !excludedPrompt(timing) && suggestContinuation(report)) {
    writeErr(`Resume with --continue --session ${session.name}` +
      (report.verification !== "not_requested" ? " (required checks carry over in the same directory)" : "") + "\n");
  }
  if (json) writeOut(JSON.stringify(report) + "\n");
  else if (sawText || result.outcome === "interrupted") writeOut("\n");
  if (report.verification === "unmet") writeErr("required verification unmet; see checks above\n");
  process.exitCode = termination.code ?? (result.outcome === "completed"
    ? (report.verification === "unmet" ? 2 : 0)
    : result.outcome === "interrupted" ? 130 : 1);
  return report;
}
