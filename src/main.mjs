#!/usr/bin/env node
/**
 * Entry point. Run `argus --help` for usage; prompts go through
 * src/headless.mjs, the interactive TUI through src/tui.mjs.
 */
import { realpathSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { getConfig, validateConfig, loadHomeEnv } from "./config.mjs";
import { runDoctor } from "./doctor.mjs";
import { MinimalTui } from "./tui.mjs";
import { runHeadless } from "./headless.mjs";
import { formatReview, savedReview } from "./review.mjs";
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
  sessionData,
  sessionSummaries,
} from "./session/index.mjs";

const USAGE = `argus — minimal coding agent

Usage:
  argus                           start the TUI (resume latest session)
  argus --new                     start a fresh TUI session
  argus --read-only [prompt]      inspect this folder with read only (no shell)
  argus --session <name>          TUI: resume/create a named session
  argus "<prompt>"                headless: run one prompt to stdout
  argus "<prompt>" --session X    headless: append to a named session
  argus --continue --session X    headless: continue an unfinished run
  argus --continue --session X --resolve retry|abandon
  argus "<prompt>" --check "npm test"  label an exact optional check command
  argus "<prompt>" --verify "npm test" request an exact check; exit 2 if unverified
  argus "<prompt>" --json        emit one machine-readable result
  argus --review --session X     inspect the last saved turn offline (also --json)
  argus --model <id> [prompt]    override the saved model for this run
  argus --help                    show this help
  argus doctor                    check Node, configuration, and endpoint reachability

Headless streams assistant text to stdout; reasoning, tool calls and errors go
to stderr, so stdout stays clean for piping.
`;

export function parseArgs(argv) {
  if (argv.length === 1 && argv[0] === "doctor") {
    return { forceNew: false, name: null, prompt: null, help: false, doctor: true };
  }
  const out = { forceNew: false, name: null, prompt: null, help: false };
  const positional = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--new") out.forceNew = true;
    else if (argv[i] === "--read-only") out.readOnly = true;
    else if (argv[i] === "--json") out.json = true;
    else if (argv[i] === "--review") out.review = true;
    else if (argv[i] === "--model") {
      const model = argv[++i];
      if (!model?.trim() || model.startsWith("-")) throw new Error("--model requires a model ID");
      out.model = model.trim();
    }
    else if (argv[i] === "--continue") out.continueRun = true;
    else if (argv[i] === "--resolve") {
      const value = argv[++i];
      if (!["retry", "abandon"].includes(value)) throw new Error("--resolve requires retry or abandon");
      out.resolution = value;
    }
    else if (argv[i] === "--check" || argv[i] === "--verify") {
      const flag = argv[i];
      const value = argv[++i];
      if (!value?.trim() || value.startsWith("--")) throw new Error(`${flag} requires a command`);
      const key = flag === "--verify" ? "verifyCommands" : "checkCommands";
      (out[key] ??= []).push(value.trim());
    }
    else if (argv[i] === "--session") {
      const value = argv[++i];
      if (!value) throw new Error("--session requires a name");
      const safeName = sanitizeName(value);
      if (!safeName) throw new Error(nameError(value) ?? `invalid session name: ${value}`);
      out.name = safeName;
    }
    else if (argv[i] === "--help" || argv[i] === "-h") out.help = true;
    else if (argv[i] === "--") {
      positional.push(...argv.slice(i + 1));
      break;
    }
    else if (argv[i].startsWith("-")) throw new Error(`unknown option: ${argv[i]}`);
    else positional.push(argv[i]);
  }
  if (out.forceNew && out.name) throw new Error("--new and --session cannot be used together");
  if (out.forceNew && positional.length) throw new Error("--new is only valid in interactive mode");
  if (out.continueRun && !out.name) throw new Error("--continue requires --session <name>");
  if (out.resolution && !out.continueRun) throw new Error("--resolve requires --continue");
  if (out.review && (!out.name || out.continueRun || positional.length || out.model || out.verifyCommands || out.checkCommands)) {
    throw new Error("--review requires --session <name> and no prompt or run options");
  }
  if (out.readOnly && (out.checkCommands || out.verifyCommands)) throw new Error("--read-only cannot run shell checks");
  if (!out.continueRun && positional.length === 0 && !out.review && (out.json || out.checkCommands || out.verifyCommands)) {
    throw new Error("--json, --check and --verify require a headless prompt; use /check or /verify inside the TUI");
  }
  if (positional.length) out.prompt = positional.join(" ");
  return out;
}

async function main() {
  const { forceNew, name, prompt, help, doctor, continueRun, resolution, checkCommands,
    verifyCommands, readOnly, json, review, model } = parseArgs(process.argv.slice(2));
  if (help) {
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
  if (review) {
    const saved = await loadSession(name);
    for (const warning of saved?.meta?.warnings ?? []) process.stderr.write(`warning: ${warning}\n`);
    const report = savedReview(saved, name);
    process.stdout.write((json ? JSON.stringify(report) : formatReview(report)) + "\n");
    return;
  }
  const config = getConfig();
  if (model) config.model = model;
  if (readOnly) config.readOnlyRoot = process.cwd();
  if (doctor) {
    if (!await runDoctor(config)) process.exitCode = 1;
    return;
  }
  validateConfig(config);

  // Headless one-shot mode.
  if (prompt != null || continueRun) {
    const session = name ? new Session(name, config) : null;
    // Mirror the interactive housekeeping below: prune when configured, always
    // preserving the session this run writes to (if any).
    if (!readOnly && config.sessionKeep > 0) {
      await pruneSessions(config.sessionKeep, { exclude: name ?? undefined });
    }
    await runHeadless(config, prompt ?? "", { session, continueRun, resolution, checkCommands,
      verifyCommands, json, modelOverride: model });
    return;
  }

  // Interactive TUI mode.
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    throw new Error('interactive mode requires a terminal; pass a prompt, for example: argus "explain this repo"');
  }
  let sessionName;
  if (name) sessionName = name;
  else if (forceNew || readOnly) sessionName = newSessionName();
  // Default: resume the newest session used in (or below) this folder, so each
  // project picks up its own work instead of another repo's latest session.
  else sessionName = await defaultSessionName(process.cwd());

  // Optional housekeeping: keep only the newest ARGUS_SESSION_KEEP sessions,
  // always preserving the session we are about to open.
  if (!readOnly && config.sessionKeep > 0) {
    await pruneSessions(config.sessionKeep, { exclude: sessionName });
  }

  const initial = await sessionState(sessionName, config);
  const sessionNames = (await listSessions()).map((s) => s.name);

  const tui = new MinimalTui(initial.model && !model ? { ...config, model: initial.model } : config, {
    defaultModel: config.model,
    sessionName,
    session: initial.session,
    initialBlocks: initial.blocks,
    initialHistory: initial.history,
    initialHistoryTurnSizes: initial.turnSizes,
    initialContextRevision: initial.contextRevision,
    unfinishedRuns: initial.unfinishedRuns,
    pendingSteering: initial.pendingSteering,
    initialCwd: initial.cwd,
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
        cwd: process.cwd(),
      };
    },
    listSessions: () => sessionSummaries(20),
    deleteSession: (target, active) => deleteSession(target, { exclude: active }),
    resumeSession: async (nextName) => {
      const safe = sanitizeName(nextName);
      if (!safe) throw new Error(nameError(nextName) ?? `invalid session name: ${nextName}`);
      const loaded = await loadSession(safe);
      if (!loaded) throw new Error(`session not found: ${safe}`);
      return sessionState(safe, config, loaded);
    },
  });
  tui.start();
}

async function sessionState(name, config, loaded = null) {
  const data = loaded ?? (await loadSession(name));
  const { blocks, history, turnSizes, contextRevision, cwd, model, warnings } = sessionData(data);
  return {
    sessionName: name,
    session: new Session(name, config, {
      initialCwd: data?.meta?.cwd,
      initialModel: data?.meta?.model,
      initialToolSurfaceHash: data?.meta?.toolSurfaceHash,
      initialSessionId: data?.meta?.sessionId,
    }),
    blocks: [...blocks, ...warnings.map((text) => ({ kind: "error", text }))],
    history,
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
