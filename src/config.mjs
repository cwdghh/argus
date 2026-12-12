/**
 * Runtime configuration, read from environment variables (and `.env`).
 *
 * OpenAI Responses and OpenAI-compatible Chat Completions share this config.
 */
import { homedir } from "node:os";
import { join } from "node:path";
import { COMPACT_DEFAULTS } from "./compact.mjs";

const ASTRA_MODEL = "gpt-6.3-astra";
const OPENAI_URL = "https://api.openai.com/v1";
const DASHSCOPE_URL = "https://dashscope.aliyuncs.com/compatible-mode/v1";

/**
 * Root directory for argus state (sessions, the home config file). Resolved
 * lazily so an `ARGUS_HOME` set by an earlier-loaded `.env` is honored.
 */
export function argusHome() {
  return process.env.ARGUS_HOME || join(homedir(), ".argus");
}

/**
 * Load global defaults from $ARGUS_HOME/.env (or ~/.argus/.env) if present —
 * the same variables and format as the project `.env`. Node's env-file loader
 * never overrides a variable that is already set, so calling this AFTER the
 * project `.env` yields the precedence: process env > project `.env` >
 * home `.env` > built-in defaults.
 */
export function loadHomeEnv() {
  try {
    process.loadEnvFile(join(argusHome(), ".env"));
  } catch (err) {
    if (err.code !== "ENOENT") throw err;
  }
}

function positiveInt(value, fallback, minimum = 1) {
  const n = Number(value);
  return Number.isSafeInteger(n) && n >= minimum ? n : fallback;
}

function nonNegativeInt(value, fallback) {
  const n = Number(value);
  return Number.isInteger(n) && n >= 0 ? n : fallback;
}

/** Case-insensitive "on": accepts 1/true/on/yes; anything else is off. */
function envIsOn(value) {
  return /^(1|true|on|yes)$/i.test(String(value ?? "").trim());
}

// Both protocols use the same effort names. Support depends on the model.
const REASONING_EFFORTS = new Set(["none", "minimal", "low", "medium", "high", "xhigh", "max"]);

function reasoningEffort(value) {
  const v = String(value ?? "").trim().toLowerCase();
  return REASONING_EFFORTS.has(v) ? v : null;
}

export function getConfig() {
  // A bare ARGUS_API_KEY previously went to DashScope. Never redirect it to
  // OpenAI just because a user upgraded without setting ARGUS_BASE_URL.
  const defaultUrl = process.env.ARGUS_API_KEY ? DASHSCOPE_URL : OPENAI_URL;
  const baseUrl = (process.env.ARGUS_BASE_URL ?? defaultUrl).replace(/\/+$/, "");
  let hostname = "";
  try {
    hostname = new URL(baseUrl).hostname;
  } catch {
    // validateConfig reports the useful error after the config is assembled.
  }
  const openAI = hostname === "api.openai.com";
  const model = process.env.ARGUS_MODEL ?? (openAI ? ASTRA_MODEL : "deepseek-v4-flash-0731");
  const style = String(process.env.ARGUS_API_STYLE ?? "").trim().toLowerCase();
  const defaultStyle = model === ASTRA_MODEL ? "responses" : "chat";
  return {
    baseUrl,
    // Never send an OpenAI credential to a custom provider by accident.
    // Local servers can leave this empty; other providers use ARGUS_API_KEY.
    apiKey: process.env.ARGUS_API_KEY ?? (openAI ? process.env.OPENAI_API_KEY : "") ?? "",
    model,
    apiStyle: style === "chat" || style === "responses" ? style : defaultStyle,
    // Bound network stalls and runaway tool-call loops. Reasoning models can
    // think for a long time before the first byte arrives and between chunks,
    // so both defaults are deliberately generous; tune down for local models.
    requestTimeoutMs: positiveInt(process.env.ARGUS_REQUEST_TIMEOUT_MS, 600_000, 100),
    // For streaming, the idle timeout resets on each chunk received.
    streamIdleTimeoutMs: positiveInt(process.env.ARGUS_STREAM_IDLE_TIMEOUT_MS, 300_000, 100),
    maxRetries: nonNegativeInt(process.env.ARGUS_MAX_RETRIES, 2),
    // Explicit context-cache markers (`cache_control: {type: "ephemeral"}`) on
    // the system message and the newest message, so the DashScope backend can
    // create and re-read 5-minute cache blocks. Opt-in: the marker requires
    // content-block message shapes and model-side support (Aliyun Model Studio
    // "explicit cache"), so plain OpenAI-compatible servers keep the old shape.
    contextCache: envIsOn(process.env.ARGUS_CONTEXT_CACHE),
    // Null omits effort on both protocols.
    reasoningEffort: reasoningEffort(process.env.ARGUS_REASONING_EFFORT),
    // Dedicated retry budget for HTTP 429 "insufficient quota" errors. A quota
    // reset is slower than a rate-limit burst, so these retries use their own
    // longer backoff (ARGUS_QUOTA_RETRY_DELAY_MS, doubling) instead of the
    // generic 250ms schedule, and their own cap (ARGUS_QUOTA_RETRIES). The
    // generic maxRetries budget is untouched, so a 0 here only disables quota
    // retries while normal 429/5xx retries keep their own count.
    quotaRetries: nonNegativeInt(process.env.ARGUS_QUOTA_RETRIES, 2),
    quotaRetryDelayMs: positiveInt(process.env.ARGUS_QUOTA_RETRY_DELAY_MS, 10_000, 1),
    maxSteps: positiveInt(process.env.ARGUS_MAX_STEPS, 100),
    // Hard cap on one request's serialized payload, checked before every model
    // step. Previously this silently reused the compaction char budget; it is
    // now its own explicit knob (`ARGUS_MAX_REQUEST_CHARS`, keep >= 500) so a
    // request can fail fast instead of being sent over a window it cannot fit.
    maxRequestChars: positiveInt(process.env.ARGUS_MAX_REQUEST_CHARS, COMPACT_DEFAULTS.compactAtChars, 500),
    maxToolResultChars: positiveInt(process.env.ARGUS_MAX_TOOL_RESULT_CHARS, 50_000, 500),
    // Bound cumulative tool output inside one active turn; next-turn
    // compaction cannot help until that turn finishes.
    maxTurnToolResultChars: positiveInt(process.env.ARGUS_MAX_TURN_TOOL_RESULT_CHARS, 400_000, 1_000),
    // Keep only the N most recent saved sessions (the active one is never
    // pruned); 0 keeps everything. Pruning runs on TUI startup.
    sessionKeep: nonNegativeInt(process.env.ARGUS_SESSION_KEEP, 0),
    // Optional system prompt that shapes the agent's behaviour.
    systemPrompt:
      process.env.ARGUS_SYSTEM_PROMPT ??
      "Your name is Argus. You are a careful coding agent. Before changing a " +
        "repository, read and follow its instruction files (for example AGENTS.md). " +
        "Inspect relevant files before editing; treat @path mentions as file " +
        "references: read them before relying on their contents. Make small focused " +
        "changes, preserve unrelated user work, run relevant checks, and report " +
        "results honestly. Prefer tools over guessing. Keep answers concise.",
  };
}

/** Fail early with a useful message instead of deep inside fetch. */
export function validateConfig(config) {
  if (!String(config.model ?? "").trim()) throw new Error("ARGUS_MODEL must not be empty");
  let url;
  try {
    url = new URL(config.baseUrl);
  } catch {
    throw new Error(`ARGUS_BASE_URL is not a valid URL: ${config.baseUrl}`);
  }
  if (!/^https?:$/.test(url.protocol)) {
    throw new Error(`ARGUS_BASE_URL must use http or https: ${config.baseUrl}`);
  }
  const missingKey = !config.apiKey || config.apiKey === "sk-your-key-here";
  if (url.hostname === "api.openai.com") {
    if (missingKey) {
      throw new Error("Set OPENAI_API_KEY or ARGUS_API_KEY for the OpenAI endpoint in .env or your environment");
    }
    if (config.model === ASTRA_MODEL && ["none", "minimal"].includes(config.reasoningEffort)) {
      throw new Error(
        `${ASTRA_MODEL} does not support ARGUS_REASONING_EFFORT=${config.reasoningEffort}. ` +
        "Use low, medium, high, xhigh or max, or unset it."
      );
    }
  }
  if (url.hostname.endsWith("aliyuncs.com") && missingKey) {
    throw new Error("ARGUS_API_KEY is required for the configured Alibaba Cloud endpoint; set it in .env or your environment");
  }
  return config;
}
