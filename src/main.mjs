#!/usr/bin/env node
/**
 * Entry point. Run `argus --help` for usage; prompts go through
 * src/headless.mjs, the interactive TUI through src/tui.mjs.
 */
import { readFileSync, realpathSync, statSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { getConfig, validateConfig, loadHomeEnv } from "./config.mjs";
import { runDoctor } from "./doctor.mjs";
import { TerminalTabs } from "./tui/tabs.mjs";
import { MinimalTui } from "./tui.mjs";
import { interactiveSessionData } from "./tui/transcript.mjs";
import { runHeadless } from "./headless.mjs";
import { formatReview } from "./review.mjs";
import { formatUsage } from "./usage-report.mjs";
import { readUsage, readTrail, readReview, formatTrail } from "./history.mjs";
import { USAGE, parseArgs, readStdinPrompt } from "./cli.mjs";
import {
  Session,
  checkProject,
  defaultSessionName,
  deleteSession,
  deletionStamp,
  loadSession,
  listSessions,
  nameError,
  newSessionName,
  pruneSessions,
  renameSession,
  sanitizeName,
  sessionSummaries,
  savedProjects,
} from "./session/index.mjs";

async function inspectHistory({ name, trail, usage, turn, current, directory, json }) {
  const cwd = current ? directory ?? process.cwd() : undefined;
  const result = trail ? await readTrail(name) : usage ? await readUsage(name, turn)
    : await readReview(name, { number: turn, cwd });
  for (const warning of result.warnings) process.stderr.write(`warning: ${warning}\n`);
  const report = trail ? result : result.report;
  const format = trail ? formatTrail : usage ? formatUsage : formatReview;
  process.stdout.write((json ? JSON.stringify(report) : format(report)) + "\n");
  if (current && report.current.verification !== "current") process.exitCode = 2;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.version) {
    const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
    process.stdout.write(pkg.version + "\n");
    return;
  }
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
  if (options.sessions) {
    const folder = options.directory;
    if (folder && !statSync(folder).isDirectory()) throw new Error("--cwd requires a directory");
    const sessions = await savedProjects(folder);
    const rows = sessions.map(({ name, cwd }) => name + "  " + (cwd ?? "—").replace(/[\x00-\x1f\x7f-\x9f]/g, "�"));
    process.stdout.write((options.json ? JSON.stringify(sessions) : rows.join("\n") || "No saved sessions.") + "\n");
    return;
  }
  if (options.review || options.trail || options.usage) return inspectHistory(options);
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
  if (options.open) sessionName = options.open[0];
  else if (name || headless) sessionName = name;
  else if (forceNew || readOnly) sessionName = newSessionName();
  // Default: resume the newest session used in (or below) this folder, so each
  // project picks up its own work instead of another repo's latest session.
  else sessionName = await defaultSessionName(target);

  // Optional housekeeping: keep only the newest ARGUS_SESSION_KEEP sessions,
  // always preserving the session we are about to open.
  if (!readOnly && !options.open && config.sessionKeep > 0) {
    await pruneSessions(config.sessionKeep, { exclude: sessionName ?? undefined });
  }

  if (headless) {
    const session = name ? new Session(name, config) : null;
    return runHeadless(config, prompt ?? "", { session, continueRun, resolution, checkCommands,
      verifyCommands, json, modelOverride: model, cwd: explicitCwd });
  }
  const initial = options.open ? await savedSession(sessionName, config) : await sessionState(sessionName, config);
  if (explicitCwd && initial.savedCwd) checkProject(explicitCwd, initial.savedCwd);
  const sessionNames = (await listSessions()).map((s) => s.name);

  function createTab(initial, cwd) {
    requireDirectory(cwd);
    return new MinimalTui(initial.model && !model ? { ...config, model: initial.model } : { ...config }, {
      defaultModel: config.model,
      sessionName: initial.sessionName,
      session: initial.session,
      initialBlocks: initial.blocks,
      initialHistory: initial.history,
      initialPrompts: initial.prompts,
      initialHistoryTurnSizes: initial.turnSizes,
      initialContextRevision: initial.contextRevision,
      unfinishedRuns: initial.unfinishedRuns,
      pendingSteering: initial.pendingSteering,
      initialCwd: cwd,
      // `sessionNames` drives /resume completion; `newSession(name)` names a
      // fresh session, and `renameSession` renames the current one (pure file
      // move + handle update in the TUI).
      sessionNames,
      listSessionNames: async () => (await listSessions()).map((s) => s.name),
      renameSession,
      newSession: async (name, cwd) => {
        let nextName = newSessionName();
        if (name) {
          const safe = sanitizeName(name);
          if (!safe) throw new Error(nameError(name) ?? `invalid session name: ${name}`);
          nextName = safe;
        }
        if (await loadSession(nextName)) throw new Error("Session already exists. Use /open " + nextName);
        return {
          sessionName: nextName,
          session: new Session(nextName, config).restoreMetadata(null),
          cwd: cwd ?? target,
        };
      },
      listSessions: () => sessionSummaries(20),
      deletionStamp,
      deleteSession: (target, active, expected) => deleteSession(target, {
        exclude: active, expected, isOpen: () => tabs.matching(target),
      }),
      resumeSession: async (nextName) => {
        const safe = sanitizeName(nextName);
        if (!safe) throw new Error(nameError(nextName) ?? `invalid session name: ${nextName}`);
        const state = await savedSession(safe, config);
        if (readOnly) {
          checkProject(target, state.savedCwd);
          state.cwd = target;
        }
        return state;
      },
    });
  }
  const tui = createTab(initial, explicitCwd ?? initial.cwd);
  const tabs = new TerminalTabs(tui, async (name, requested, current) => {
    const saved = await sessionState(name, config);
    const destination = requested ?? (readOnly ? target : saved.savedCwd ?? current);
    if (requested || readOnly) checkProject(destination, saved.savedCwd);
    return createTab(saved, destination);
  });
  for (const name of options.open?.slice(1) ?? []) {
    if (await tabs.matching(name)) continue;
    const saved = await savedSession(name, config);
    if (readOnly) checkProject(target, saved.savedCwd);
    tabs.add(createTab(saved, readOnly ? target : saved.cwd));
  }
  tui.start();
}

function requireDirectory(path) {
  if (!statSync(path, { throwIfNoEntry: false })?.isDirectory()) {
    throw new Error("Project folder unavailable: " + path + ". Inspect history with --trail or --review.");
  }
}

async function savedSession(name, config) {
  const loaded = await loadSession(name);
  if (!loaded) throw new Error("session not found: " + name);
  const saved = await sessionState(name, config, loaded);
  requireDirectory(saved.cwd);
  return saved;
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
    savedCwd: cwd,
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
