/** Parse local commands before loading configuration or opening sessions. */
import { sanitizeName, nameError } from "./session/index.mjs";

export const USAGE = `argus — minimal coding agent

Usage:
  argus                           start the TUI (resume available project session)
  argus --version                 show the installed version
  argus --sessions [--cwd dir]    list session states and folders offline
  argus --open A --open B         reopen saved conversations in separate tabs
  argus --open A=dir --open B=dir  start or resume named tabs in project folders
  argus --new                     start a fresh TUI session
  argus --read-only [prompt]      inspect this folder with read only (no shell)
  argus --cwd <dir> [prompt]      work there using the launch folder's config
  argus --stdin [prompt]          append piped text, or read the entire prompt
  argus --session <name>          TUI: resume/create a named session
  argus "<prompt>"                headless: run one prompt to stdout
  argus "<prompt>" --session X    headless: append to a named session
  argus --continue --session X    resume unfinished work or unmet checks
  argus --continue --session X --resolve retry|abandon
  argus "<prompt>" --check "npm test"  label an exact optional check command
  argus "<prompt>" --verify "npm test" request an exact check; exit 2 if unverified
  argus "<prompt>" --json        emit one machine-readable result
  argus --usage --session X      inspect tokens, cache and cost offline [--turn N] [--json]
  argus --trail --session X      list turn results, continuations and usage offline
  argus --review --session X     inspect a turn offline (latest or --turn N)
  argus --review --current --session X  compare required checks with the local tree
  argus --model <id> [prompt]    override the saved model for this run
  argus --max-steps <n> [prompt] limit each turn to n model steps including the answer
  argus --help                    show this help
  argus doctor                    check Node, configuration, and endpoint reachability

In the TUI, press Esc twice while idle to rewind a saved conversation.
Set ARGUS_ENV_FILE in the shell to use one trusted .env from any directory.
Headless streams assistant text to stdout; reasoning, tool calls and errors go
to stderr, so stdout stays clean for piping.
`;

export async function readStdinPrompt(input, prompt, maxBytes = 256 * 1024) {
  if (input.isTTY) throw new Error("--stdin expects piped text");
  const chunks = [];
  let bytes = 0;
  for await (const chunk of input) {
    bytes += Buffer.byteLength(chunk);
    if (bytes > maxBytes) throw new Error(`--stdin exceeds ${maxBytes} bytes`);
    chunks.push(Buffer.from(chunk));
  }
  const text = Buffer.concat(chunks).toString("utf8");
  if (!text.trim()) throw new Error("--stdin received no text");
  return prompt ? prompt + "\n\n" + text : text;
}

const flags = {
  "--sessions": "sessions", "--new": "forceNew", "--read-only": "readOnly", "--stdin": "stdin",
  "--json": "json", "--review": "review", "--current": "current", "--trail": "trail", "--usage": "usage",
  "--continue": "continueRun", "--help": "help", "-h": "help",
};

function positiveInteger(flag, value) {
  if (!/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(Number(value))) {
    throw new Error(`${flag} requires a positive integer`);
  }
  return Number(value);
}

export function parseArgs(argv) {
  const out = { forceNew: false, name: null, prompt: null, help: false };
  if (argv.length === 1 && ["--version", "-v"].includes(argv[0])) return { ...out, version: true };
  if (argv.length === 1 && argv[0] === "doctor") return { ...out, doctor: true };
  const positional = [];
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    if (flag === "--") {
      positional.push(...argv.slice(i + 1));
      break;
    }
    if (flag === "doctor" && positional.length === 0) {
      throw new Error("Run argus doctor by itself. For a literal prompt use -- doctor.");
    }
    if (!flag.startsWith("-")) {
      positional.push(flag);
      continue;
    }
    if (Object.hasOwn(flags, flag)) {
      out[flags[flag]] = true;
      continue;
    }
    const value = argv[++i];
    switch (flag) {
      case "--cwd":
        if (!value?.trim() || value.startsWith("--")) throw new Error("--cwd requires a directory");
        out.directory = value;
        break;
      case "--turn":
        out.turn = positiveInteger(flag, value);
        break;
      case "--max-steps":
        out.maxSteps = positiveInteger(flag, value);
        break;
      case "--model":
        if (!value?.trim() || value.startsWith("-")) throw new Error("--model requires a model ID");
        out.model = value.trim();
        break;
      case "--resolve":
        if (!["retry", "abandon"].includes(value)) throw new Error("--resolve requires retry or abandon");
        out.resolution = value;
        break;
      case "--check":
      case "--verify": {
        if (!value?.trim() || value.startsWith("--")) throw new Error(`${flag} requires a command`);
        const key = flag === "--verify" ? "verifyCommands" : "checkCommands";
        (out[key] ??= []).push(value.trim());
        break;
      }
      case "--open": {
        const split = value?.indexOf("=") ?? -1;
        const name = sanitizeName(split < 0 ? value : value.slice(0, split));
        const folder = split < 0 ? undefined : value.slice(split + 1);
        if (!name || (folder != null && !folder.trim())) throw new Error("--open requires a session name or name=directory");
        out.open ??= [];
        const prior = out.open.find((tab) => tab.name === name);
        if (prior && prior.folder !== folder) throw new Error("Conflicting --open targets for " + name);
        if (!prior) out.open.push({ name, ...(folder && { folder }) });
        break;
      }
      case "--session":
        if (!value) throw new Error("--session requires a name");
        out.name = sanitizeName(value);
        if (!out.name) throw new Error(nameError(value));
        break;
      default:
        throw new Error(`unknown option: ${flag}`);
    }
  }
  if (positional.length) out.prompt = positional.join(" ");
  validateModes(out);
  return out;
}

function validateModes(out) {
  const prompt = out.prompt != null || out.stdin;
  const checks = out.checkCommands || out.verifyCommands;
  if (out.sessions || out.open) {
    if (out.open && out.sessions || out.forceNew || out.name || prompt || out.continueRun || out.resolution ||
        out.review || out.trail || out.usage || out.current || out.turn || checks || (out.open && (out.json || out.directory)) ||
        (out.sessions && (out.readOnly || out.model || out.maxSteps))) {
      throw new Error("Use --sessions [--cwd dir] [--json] or --open <name[=folder]> [--open ...]");
    }
    return;
  }
  if (out.forceNew && out.name) throw new Error("--new and --session cannot be used together");
  if (out.forceNew && prompt) throw new Error("--new is only valid in interactive mode");
  if (out.continueRun && !out.name) throw new Error("--continue requires --session <name>");
  if (out.resolution && !out.continueRun) throw new Error("--resolve requires --continue");
  if (out.current && !out.review) throw new Error("--current requires --review");
  if (out.turn && !(out.review || out.usage)) throw new Error("--turn requires --review or --usage");
  const modes = ["review", "trail", "usage"].filter((key) => out[key]);
  if (modes.length > 1) throw new Error("choose one of --review, --trail or --usage");
  if (modes.length) {
    if (out.directory && !out.current) throw new Error("Omit --cwd for saved history. Use --review --current --cwd <dir> to compare a project.");
    if (!out.name || out.continueRun || prompt || out.model || checks || out.readOnly || out.maxSteps) {
      throw new Error(`--${modes[0]} requires --session <name> and no prompt or run options`);
    }
    return;
  }
  if (out.readOnly && checks) throw new Error("--read-only cannot run shell checks");
  if (!out.continueRun && !prompt && (out.json || checks)) {
    throw new Error("--json, --check and --verify require a headless prompt. Use /check or /verify inside the TUI");
  }
}
