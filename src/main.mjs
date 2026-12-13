#!/usr/bin/env node
/**
 * Entry point. Run `argus --help` for usage; prompts go through
 * src/headless.mjs, the interactive TUI through src/tui/start.mjs.
 */
import { readFileSync, realpathSync, statSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { getConfig, validateConfig, loadHomeEnv } from "./config.mjs";
import { runDoctor } from "./doctor.mjs";
import { formatReview } from "./review.mjs";
import { formatUsage } from "./usage-report.mjs";
import { readUsage, readTrail, readReview, formatTrail } from "./history.mjs";
import { USAGE, parseArgs, readStdinPrompt } from "./cli.mjs";
import { Session, defaultSessionName, newSessionName, pruneSessions, savedProjects } from "./session/index.mjs";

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
  if (options.open) sessionName = options.open[0].name;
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
    const { runHeadless } = await import("./headless.mjs");
    const session = name ? new Session(name, config) : null;
    return runHeadless(config, prompt ?? "", { session, continueRun, resolution, checkCommands,
      verifyCommands, json, modelOverride: model, cwd: explicitCwd });
  }
  const { startInteractive } = await import("./tui/start.mjs");
  return startInteractive(config, { sessionName, cwd: explicitCwd, modelOverride: model, open: options.open });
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
