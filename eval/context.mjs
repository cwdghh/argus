#!/usr/bin/env node
/** Opt-in live A/B: compacted context + artifact retrieval vs full context. */
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { runTurn } from "../src/agent.mjs";
import { configureProxy } from "../src/proxy.mjs";
import { getConfig, loadEnvironment, validateConfig } from "../src/config.mjs";
import { Session, toolSurfaceHash } from "../src/session/index.mjs";
import { createRetentionScenario, retentionScenarios, scoreRetentionAnswer, selectScenarios } from "./context-tasks.mjs";

const KEEP_TURNS = 8;
const ARMS = [
  { name: "compacted", compactAtChars: 1 },
  { name: "full", compactAtChars: Infinity },
];

function positiveInt(value, fallback, maximum) {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 && n <= maximum ? n : fallback;
}

function sourceRevision() {
  try { return execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(); }
  catch { return null; }
}

function safeError(error, config) {
  let message = String(error?.message ?? error);
  for (const secret of [config.apiKey, config.baseUrl].filter(Boolean)) {
    message = message.split(secret).join("[redacted]");
  }
  return message.slice(0, 500);
}

export async function runContextEval({ config, scenarios = retentionScenarios, trials = 2,
  timeoutMs = 120_000, totalTimeoutMs = 900_000, run = runTurn } = {}) {
  const root = mkdtempSync(join(tmpdir(), "argus-context-eval-"));
  const oldHome = process.env.ARGUS_HOME;
  process.env.ARGUS_HOME = join(root, "home");
  const results = [];
  const deadline = Date.now() + totalTimeoutMs;
  let stoppedEarly = false;
  try {
    outer:
    for (const spec of scenarios) {
      const scenario = createRetentionScenario(spec);
      for (const arm of ARMS) {
        for (let trial = 1; trial <= trials; trial++) {
          const remaining = deadline - Date.now();
          if (remaining <= 0) { stoppedEarly = true; break outer; }
          const cwd = join(root, `${scenario.name}-${arm.name}-${trial}`);
          mkdirSync(cwd);
          const name = `c1-${scenario.name}-${arm.name}-${trial}-${Date.now()}-${results.length}`;
          const session = new Session(name, config);
          const trace = [];
          const attempts = new Map();
          let compacted = false;
          const started = Date.now();
          let result = null;
          let infrastructureError = null;
          try {
            result = await run(config, scenario.history, scenario.prompt, (event) => {
              if (event.type === "compacted") compacted = true;
              if (event.type === "tool_call") {
                const attempt = { tool: event.name, error: null };
                trace.push(attempt);
                attempts.set(event.attemptId, attempt);
              } else if (event.type === "tool_result") {
                const attempt = attempts.get(event.attemptId);
                if (attempt) attempt.error = event.result?.error === true;
              }
            }, {
              cwd,
              maxSteps: 6,
              signal: AbortSignal.timeout(Math.min(timeoutMs, remaining)),
              artifactDir: session.artifactDir(),
              compactAtChars: arm.compactAtChars,
              keepTurns: KEEP_TURNS,
              historyTurnSizes: scenario.turnSizes,
              onRunStart: (data) => session.beginRun(data),
              onContextRevision: (revision, source) => session.saveContextRevision(revision, source),
            });
          } catch (error) {
            infrastructureError = safeError(error, config);
          } finally {
            await session.leaveRunUnfinished().catch(() => {});
          }
          results.push({
            scenario: scenario.name,
            turns: scenario.turns,
            secretAt: scenario.secretAt,
            arm: arm.name,
            trial,
            passed: result?.outcome === "completed" && !infrastructureError &&
              scoreRetentionAnswer(result.finalText, scenario.expected),
            outcome: result?.outcome ?? null,
            reason: result?.reason ?? null,
            answer: String(result?.finalText ?? "").replace(/\s+/g, " ").trim().slice(0, 200),
            compacted,
            coveredMessages: result?.contextRevision?.coveredMessages ?? null,
            tools: trace.map((item) => item.tool),
            toolFailures: trace.filter((item) => item.error).length,
            elapsedMs: Date.now() - started,
            requestUsage: result?.requestUsage?.totals ?? null,
            infrastructureError,
          });
        }
      }
    }
  } finally {
    if (oldHome === undefined) delete process.env.ARGUS_HOME;
    else process.env.ARGUS_HOME = oldHome;
    rmSync(root, { recursive: true, force: true });
  }
  return {
    version: 1,
    sourceRevision: sourceRevision(),
    toolSurfaceHash: toolSurfaceHash(),
    promptHash: createHash("sha256").update(config.systemPrompt ?? "").digest("hex"),
    node: process.version,
    platform: process.platform,
    endpoint: new URL(config.baseUrl).host,
    model: config.model,
    trials,
    arms: ARMS.map((arm) => arm.name),
    compaction: { keepTurns: KEEP_TURNS, forceChars: ARMS[0].compactAtChars },
    stoppedEarly,
    passed: results.filter((entry) => entry.passed).length,
    total: results.length,
    results,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  loadEnvironment();
  configureProxy();
  const config = validateConfig(getConfig());
  const scenarios = selectScenarios(process.env.ARGUS_EVAL_CONTEXT_SCENARIOS ?? "");
  const trials = positiveInt(process.env.ARGUS_EVAL_CONTEXT_TRIALS, 2, 10);
  const timeoutMs = positiveInt(process.env.ARGUS_EVAL_CONTEXT_TIMEOUT_MS, 120_000, 600_000);
  const totalTimeoutMs = positiveInt(process.env.ARGUS_EVAL_CONTEXT_TOTAL_TIMEOUT_MS, 900_000, 3_600_000);
  const report = await runContextEval({ config, scenarios, trials, timeoutMs, totalTimeoutMs });
  process.stdout.write(JSON.stringify(report, null, 2) + "\n");
  if (report.passed !== report.total) process.exitCode = 1;
}
