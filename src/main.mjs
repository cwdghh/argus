#!/usr/bin/env node
/**
 * Entry point. Run `argus --help` for usage; prompts go through
 * src/headless.mjs, the interactive TUI through src/tui.mjs.
 */
import { realpathSync, statSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { getConfig, validateConfig, loadHomeEnv } from "./config.mjs";
import { runDoctor } from "./doctor.mjs";
import { MinimalTui } from "./tui.mjs";
import { interactiveSessionData } from "./tui/transcript.mjs";
import { runHeadless } from "./headless.mjs";
import { formatReview } from "./review.mjs";
import { readTrail, readReview, formatTrail } from "./history.mjs";
import { USAGE, parseArgs, readStdinPrompt } from "./cli.mjs";
import {
  Session,
  defaultSessionName,
  deleteSession,
  loadSession,
  listSessions,
  nameError,
  newSessionName,
  pruneSessions,
  renameSession,
  sanitizeName,
  sessionSummaries,
} from "./session/index.mjs";

async function inspectHistory({ name, trail, turn, current, directory, json }) {
  const cwd = current ? directory ?? process.cwd() : undefined;
  const result = trail ? await readTrail(name) : await readReview(name, { number: turn, cwd });
  for (const warning of result.warnings) process.stderr.write(`warning: ${warning}\n`);
  const report = trail ? result : result.report;
  const format = trail ? formatTrail : formatReview;
  process.stdout.write((json ? JSON.stringify(report) : format(report)) + "\n");
  if (current && report.current.verification !== "current") process.exitCode = 2;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    process.stdout.write(USAGE);
    return;
  }
  try {
    process.loadEnvFile(".env");
  } catch (err) {
    if (err.code !== "ENOENT") throw err;
  }
  // Global defaults after the project .env: Node's loader never overrides an
  // already-set variable, so precedence is env > project .env > ~/.argus/.env
  // > built-in defaults.
  loadHomeEnv();
  if (options.review || options.trail) return inspectHistory(options);
  const { forceNew, name, prompt: text, doctor, continueRun, resolution, checkCommands,
    verifyCommands, readOnly, json, model, directory, stdin, maxSteps } = options;
  const config = getConfig();
  // Keep credentials and relative ARGUS_HOME anchored at launch. A target
  // repository's .env cannot silently select another provider for --cwd.
  const target = directory ? realpathSync(directory) : process.cwd();
  if (!statSync(target).isDirectory()) throw new Error("--cwd requires a directory");
  const explicitCwd = directory || readOnly ? target : undefined;
  if (model) config.model = model;
  if (maxSteps) config.maxSteps = maxSteps;
  if (readOnly) config.readOnlyRoot = target;
  if (doctor) {
    if (!await runDoctor(config)) process.exitCode = 1;
    return;
  }
  validateConfig(config);
  const prompt = stdin ? await readStdinPrompt(process.stdin, text) : text;

  const headless = prompt != null || continueRun;
  if (!headless && (!process.stdin.isTTY || !process.stdout.isTTY)) {
    throw new Error('interactive mode requires a terminal; pass a prompt, for example: argus "explain this repo"');
  }
  let sessionName;
  if (name || headless) sessionName = name;
  else if (forceNew || readOnly) sessionName = newSessionName();
  // Default: resume the newest session used in (or below) this folder, so each
  // project picks up its own work instead of another repo's latest session.
  else sessionName = await defaultSessionName(target);

  // Optional housekeeping: keep only the newest ARGUS_SESSION_KEEP sessions,
  // always preserving the session we are about to open.
  if (!readOnly && config.sessionKeep > 0) {
    await pruneSessions(config.sessionKeep, { exclude: sessionName ?? undefined });
  }

  if (headless) {
    const session = name ? new Session(name, config) : null;
    return runHeadless(config, prompt ?? "", { session, continueRun, resolution, checkCommands,
      verifyCommands, json, modelOverride: model, cwd: explicitCwd });
  }
  const initial = await sessionState(sessionName, config);
  const sessionNames = (await listSessions()).map((s) => s.name);

  const tui = new MinimalTui(initial.model && !model ? { ...config, model: initial.model } : config, {
    defaultModel: config.model,
    sessionName,
    session: initial.session,
    initialBlocks: initial.blocks,
    initialHistory: initial.history,
    initialPrompts: initial.prompts,
    initialHistoryTurnSizes: initial.turnSizes,
    initialContextRevision: initial.contextRevision,
    unfinishedRuns: initial.unfinishedRuns,
    pendingSteering: initial.pendingSteering,
    initialCwd: explicitCwd ?? initial.cwd,
    // `sessionNames` drives /resume completion; `newSession(name)` names a
    // fresh session, and `renameSession` renames the current one (pure file
    // move + handle update in the TUI).
    sessionNames,
    listSessionNames: async () => (await listSessions()).map((s) => s.name),
    renameSession,
    newSession: (name) => {
      let nextName = newSessionName();
      if (name) {
        const safe = sanitizeName(name);
        if (!safe) throw new Error(nameError(name) ?? `invalid session name: ${name}`);
        nextName = safe;
      }
      return {
        sessionName: nextName,
        session: new Session(nextName, config),
        cwd: target,
      };
    },
    listSessions: () => sessionSummaries(20),
    deleteSession: (target, active) => deleteSession(target, { exclude: active }),
    resumeSession: async (nextName) => {
      const safe = sanitizeName(nextName);
      if (!safe) throw new Error(nameError(nextName) ?? `invalid session name: ${nextName}`);
      const loaded = await loadSession(safe);
      if (!loaded) throw new Error(`session not found: ${safe}`);
      const state = await sessionState(safe, config, loaded);
      if (readOnly) state.cwd = target;
      return state;
    },
  });
  tui.start();
}

async function sessionState(name, config, loaded = null) {
  const data = loaded ?? (await loadSession(name));
  const { blocks, history, prompts, turnSizes, contextRevision, cwd, model, warnings } = interactiveSessionData(data);
  return {
    sessionName: name,
    session: new Session(name, config).restoreMetadata(data?.meta),
    blocks: [...blocks, ...warnings.map((text) => ({ kind: "error", text }))],
    history,
    prompts,
    turnSizes,
    contextRevision,
    unfinishedRuns: data?.meta?.unfinishedRuns ?? [],
    pendingSteering: data?.meta?.pendingSteering ?? [],
    cwd: cwd ?? process.cwd(),
    model,
  };
}

/** Compare canonical paths so npm-link/bin symlinks still execute the CLI. */
export function isMainModule(moduleUrl, entryPath) {
  if (!entryPath) return false;
  try {
    return realpathSync(fileURLToPath(moduleUrl)) === realpathSync(entryPath);
  } catch {
    return moduleUrl === pathToFileURL(entryPath).href;
  }
}

if (isMainModule(import.meta.url, process.argv[1])) {
  main().catch((err) => {
    process.stderr.write(`error: ${err.message}\n`);
    process.exitCode = 1;
  });
}
