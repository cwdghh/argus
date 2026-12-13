/**
 * Runtime configuration, read from environment variables (and `.env`).
 *
 * All wire protocols share limits, storage and the agent prompt.
 */
import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import { homedir } from "node:os";
import { join } from "node:path";
import { COMPACT_DEFAULTS } from "./compact.mjs";

import { endpointConfig, validateEndpoint } from "./endpoints.mjs";

/**
 * Root directory for argus state (sessions, the home config file). Resolved
 * lazily so an `ARGUS_HOME` set by an earlier-loaded `.env` is honored.
 */
export function argusHome() {
  return process.env.ARGUS_HOME || join(homedir(), ".argus");
}

// Resolve the path before loading any local file. This lets a developer
// choose one trusted configuration for every launch folder.
export function loadEnvironment() {
  const selected = process.env.ARGUS_ENV_FILE;
  if (selected != null) {
    if (!selected.trim()) throw new Error("ARGUS_ENV_FILE must be a path to a trusted configuration file.");
    try { process.loadEnvFile(selected); }
    catch (error) { throw new Error("Cannot load ARGUS_ENV_FILE (" + error.code + "). Check the file path and permissions."); }
    return;
  }
  try { process.loadEnvFile(".env"); }
  catch (error) { if (error.code !== "ENOENT") throw error; }
  loadHomeEnv();
}

export function loadHomeEnv() {
  let defaults;
  try { defaults = parseEnv(readFileSync(join(argusHome(), ".env"), "utf8")); }
  catch (error) {
    if (error.code === "ENOENT") return;
    throw error;
  }
  // A project can override the endpoint. Never fill a missing generic key
  // from home if it belongs to a different base, even on a shared gateway.
  if (defaults.ARGUS_API_KEY && process.env.ARGUS_BASE_URL != null &&
      endpointConfig(defaults).baseUrl !== endpointConfig(process.env).baseUrl) {
    delete defaults.ARGUS_API_KEY;
  }
  for (const [key, value] of Object.entries(defaults)) {
    if (process.env[key] == null && key !== "ARGUS_ENV_FILE") process.env[key] = value;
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

// Chat and Responses use the same effort names. Support depends on the model.
const REASONING_EFFORTS = new Set(["none", "minimal", "low", "medium", "high", "xhigh", "max"]);

function reasoningEffort(value) {
  const v = String(value ?? "").trim().toLowerCase();
  return REASONING_EFFORTS.has(v) ? v : null;
}

export function getConfig() {
  const endpoint = endpointConfig(process.env);
  return {
    ...endpoint,
    ...(endpoint.apiStyle === "messages" && {
      maxOutputTokens: process.env.ARGUS_MAX_OUTPUT_TOKENS == null ? 8192 : positiveInt(process.env.ARGUS_MAX_OUTPUT_TOKENS, 0),
    }),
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
    // Null omits effort. Messages does not use this option.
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
    // Keep an invalid explicit cap closed even in callers that skip validateConfig.
    maxRequestChars: process.env.ARGUS_MAX_REQUEST_CHARS == null
      ? COMPACT_DEFAULTS.compactAtChars : positiveInt(process.env.ARGUS_MAX_REQUEST_CHARS, 0, 500),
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
  if (config.maxRequestChars === 0) {
    throw new Error("ARGUS_MAX_REQUEST_CHARS must be a safe integer of at least 500. " +
      "Remove the setting to inherit ARGUS_COMPACT_AT.");
  }
  validateEndpoint(config);
  if (config.apiStyle === "messages" && config.maxOutputTokens === 0) {
    throw new Error("ARGUS_MAX_OUTPUT_TOKENS must be a positive integer");
  }
  return config;
}
