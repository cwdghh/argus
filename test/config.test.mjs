// Config sources: process env > project .env > ~/.argus/.env > defaults.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { getConfig, validateConfig, argusHome, loadHomeEnv } from "../src/config.mjs";

// Every test file runs in its own process under `node --test`, but keep the
// shared environment tidy anyway.
const SAVED = new Map();
const providerKeys = ["OPENAI_BASE_URL", "ANTHROPIC_API_KEY", "ARGUS_MAX_OUTPUT_TOKENS", "ARGUS_MODEL", "ARGUS_API_KEY", "OPENAI_API_KEY", "ARGUS_BASE_URL", "ARGUS_REASONING_EFFORT", "ARGUS_API_STYLE"];
for (const key of ["ARGUS_HOME", "ARGUS_SYSTEM_PROMPT", ...providerKeys]) {
  SAVED.set(key, process.env[key]);
}
function restoreEnv() {
  for (const [key, value] of SAVED) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
}

function clearProviderEnv(t) {
  t.after(restoreEnv);
  for (const key of providerKeys) delete process.env[key];
}

function tempHome() {
  const dir = mkdtempSync(join(tmpdir(), "argus-config-test-"));
  process.env.ARGUS_HOME = dir;
  return dir;
}

test("argusHome defaults to ~/.argus and honors ARGUS_HOME", () => {
  const saved = process.env.ARGUS_HOME;
  try {
    delete process.env.ARGUS_HOME;
    assert.equal(argusHome(), join(homedir(), ".argus"));
    process.env.ARGUS_HOME = "/tmp/argus-custom";
    assert.equal(argusHome(), "/tmp/argus-custom");
  } finally {
    process.env.ARGUS_HOME = saved;
  }
});

test("loadHomeEnv() applies ~/.argus/.env values that nothing else set", () => {
  const dir = tempHome();
  try {
    delete process.env.ARGUS_MODEL;
    writeFileSync(join(dir, ".env"), "ARGUS_MODEL=from-home\n");
    loadHomeEnv();
    assert.equal(getConfig().model, "from-home");
  } finally {
    restoreEnv();
  }
});

test("loadHomeEnv() tolerates a missing home .env", () => {
  tempHome(); // no .env written
  try {
    assert.doesNotThrow(() => loadHomeEnv());
  } finally {
    restoreEnv();
  }
});

test("process env wins over the home .env", () => {
  const dir = tempHome();
  try {
    process.env.ARGUS_MODEL = "from-process";
    writeFileSync(join(dir, ".env"), "ARGUS_MODEL=from-home\n");
    loadHomeEnv();
    assert.equal(process.env.ARGUS_MODEL, "from-process");
    assert.equal(getConfig().model, "from-process");
  } finally {
    restoreEnv();
  }
});

test("a project .env (loaded first) beats the home .env", () => {
  const dir = tempHome();
  try {
    process.env.ARGUS_MODEL = "from-project"; // as if the project .env loaded earlier
    writeFileSync(join(dir, ".env"), "ARGUS_MODEL=from-home\n");
    loadHomeEnv();
    assert.equal(process.env.ARGUS_MODEL, "from-project");
  } finally {
    restoreEnv();
  }
});

test("an explicit request cap cannot silently fall back to a larger default", () => {
  const saved = process.env.ARGUS_MAX_REQUEST_CHARS;
  try {
    delete process.env.ARGUS_MAX_REQUEST_CHARS;
    const fallback = getConfig().maxRequestChars;
    assert.ok(Number.isInteger(fallback) && fallback >= 500, `a sane default (got ${fallback})`);
    process.env.ARGUS_MAX_REQUEST_CHARS = "12345";
    assert.equal(getConfig().maxRequestChars, 12345);
    process.env.ARGUS_MAX_REQUEST_CHARS = "500";
    assert.equal(getConfig().maxRequestChars, 500);
    for (const bad of ["10", "499", "bogus", "-1", "500.1", "Infinity", "9007199254740992"]) {
      process.env.ARGUS_MAX_REQUEST_CHARS = bad;
      const config = getConfig();
      assert.equal(config.maxRequestChars, 0);
      assert.throws(() => validateConfig(config), /ARGUS_MAX_REQUEST_CHARS.*at least 500/);
    }
  } finally {
    if (saved === undefined) delete process.env.ARGUS_MAX_REQUEST_CHARS;
    else process.env.ARGUS_MAX_REQUEST_CHARS = saved;
  }
});

test("ARGUS_REASONING_EFFORT accepts documented values and ignores anything else", () => {
  try {
    delete process.env.ARGUS_REASONING_EFFORT;
    assert.equal(getConfig().reasoningEffort, null, "unset omits the field");
    process.env.ARGUS_REASONING_EFFORT = "xhigh";
    assert.equal(getConfig().reasoningEffort, "xhigh");
    process.env.ARGUS_REASONING_EFFORT = " HIGH ";
    assert.equal(getConfig().reasoningEffort, "high", "trimmed and case-insensitive");
    process.env.ARGUS_REASONING_EFFORT = "extra high";
    assert.equal(getConfig().reasoningEffort, null, "UI labels are not wire values");
    process.env.ARGUS_REASONING_EFFORT = "bogus";
    assert.equal(getConfig().reasoningEffort, null);
  } finally {
    restoreEnv();
  }
});

test("OpenAI defaults to GPT-6.3 Astra on Responses and requires a key", (t) => {
  clearProviderEnv(t);
  assert.throws(() => validateConfig(getConfig()), /OPENAI_API_KEY/);
  process.env.OPENAI_API_KEY = "test-openai";
  const config = validateConfig(getConfig());
  assert.equal(config.baseUrl, "https://api.openai.com/v1");
  assert.equal(config.model, "gpt-6.3-astra");
  assert.equal(config.apiStyle, "responses");
  assert.equal(config.apiKey, "test-openai");
  assert.equal(config.reasoningEffort, null);
  process.env.ARGUS_API_STYLE = " CHAT ";
  assert.equal(getConfig().apiStyle, "chat");
});

test("startup rejects none and minimal for GPT-6.3 Astra without restricting other models", (t) => {
  clearProviderEnv(t);
  process.env.OPENAI_API_KEY = "test-openai";
  for (const effort of ["none", "minimal"]) {
    process.env.ARGUS_REASONING_EFFORT = effort;
    assert.throws(() => validateConfig(getConfig()), /gpt-6\.3-astra.*ARGUS_REASONING_EFFORT/);
  }
  process.env.ARGUS_MODEL = "other-model";
  assert.equal(validateConfig(getConfig()).reasoningEffort, "minimal");
});

test("the setup template selects Astra at xhigh and respects the shell key", (t) => {
  clearProviderEnv(t);
  process.env.OPENAI_API_KEY = "test-openai";
  process.loadEnvFile(new URL("../.env.example", import.meta.url));
  const config = validateConfig(getConfig());
  assert.equal(config.baseUrl, "https://api.openai.com/v1");
  assert.equal(config.model, "gpt-6.3-astra");
  assert.equal(config.apiStyle, "responses");
  assert.equal(config.reasoningEffort, "xhigh");
  assert.equal(config.apiKey, "test-openai");
});

test("upgrading a key-only DashScope install preserves its endpoint and chat model", (t) => {
  clearProviderEnv(t);
  process.env.ARGUS_API_KEY = "test-dashscope";
  const config = validateConfig(getConfig());
  assert.equal(config.baseUrl, "https://dashscope.aliyuncs.com/compatible-mode/v1");
  assert.equal(config.model, "deepseek-v4-flash-0731");
  assert.equal(config.apiStyle, "chat");
  assert.equal(config.apiKey, "test-dashscope");
});

test("other models default to chat and honor an explicit Responses override", () => {
  try {
    process.env.ARGUS_BASE_URL = "http://localhost:11434/v1";
    process.env.ARGUS_MODEL = "local-model";
    delete process.env.ARGUS_API_STYLE;
    assert.equal(getConfig().model, "local-model");
    assert.equal(getConfig().apiStyle, "chat");
    process.env.ARGUS_API_STYLE = "responses";
    assert.equal(getConfig().apiStyle, "responses");
    process.env.ARGUS_API_STYLE = " RESPONSES ";
    assert.equal(getConfig().apiStyle, "responses", "trimmed and case-insensitive");
    process.env.ARGUS_API_STYLE = "bogus";
    assert.throws(() => validateConfig(getConfig()), /ARGUS_API_STYLE/);
  } finally {
    restoreEnv();
  }
});

test("default system prompt names the agent Argus", () => {
  delete process.env.ARGUS_SYSTEM_PROMPT;
  const prompt = getConfig().systemPrompt;
  assert.match(prompt, /Your name is Argus\./);
});

test("home .env supports double-quoted multiline values", () => {
  const dir = tempHome();
  try {
    delete process.env.ARGUS_SYSTEM_PROMPT;
    writeFileSync(join(dir, ".env"), 'ARGUS_SYSTEM_PROMPT="line one\nline two"\n');
    loadHomeEnv();
    assert.equal(process.env.ARGUS_SYSTEM_PROMPT, "line one\nline two");
  } finally {
    restoreEnv();
  }
});

test("home .env can supply the API key for a DashScope base URL", () => {
  const dir = tempHome();
  try {
    process.env.ARGUS_BASE_URL = "https://dashscope.aliyuncs.com/compatible-mode/v1";
    delete process.env.ARGUS_API_KEY;
    writeFileSync(join(dir, ".env"), "ARGUS_API_KEY=sk-home-key\n");
    loadHomeEnv();
    assert.equal(getConfig().apiKey, "sk-home-key");
    assert.doesNotThrow(() => validateConfig(getConfig()));
  } finally {
    restoreEnv();
  }
});

test("key selection is tied to a matching HTTPS origin and full routes are normalized", (t) => {
  clearProviderEnv(t);
  process.env.OPENAI_API_KEY = "openai-only";
  process.env.ANTHROPIC_API_KEY = "anthropic-only";
  process.env.ARGUS_MODEL = "chosen";
  for (const [url, style, key] of [
    ["https://api.anthropic.com/v1/messages", "messages", "anthropic-only"],
    ["https://api.openai.com/v1/responses", "responses", "openai-only"],
    ["https://gateway.example/v1/chat/completions", "chat", ""],
    ["https://gateway.example/v1/messages", "messages", ""],
  ]) {
    process.env.ARGUS_BASE_URL = url + "/";
    const config = validateConfig(getConfig());
    assert.equal(config.apiStyle, style);
    assert.equal(config.apiKey, key);
    assert.ok(config.baseUrl.endsWith("/v1"));
  }
  process.env.ARGUS_API_STYLE = "chat";
  assert.throws(() => validateConfig(getConfig()), /conflicts/);
  for (const url of ["https://api.openai.com:444/v1", "http://api.anthropic.com/v1",
    "https://example.org/v1?key=hidden", "https://u:secret@example.org/v1"]) {
    process.env.ARGUS_BASE_URL = url;
    assert.equal(getConfig().apiKey, "");
    assert.throws(() => validateConfig(getConfig()), (err) => !/secret|hidden/.test(err.message));
  }
});

test("Messages requires a model and a positive output ceiling", (t) => {
  clearProviderEnv(t);
  process.env.ARGUS_BASE_URL = "http://127.0.0.1:8080/v1";
  process.env.ARGUS_API_STYLE = "messages";
  assert.throws(() => validateConfig(getConfig()), /ARGUS_MODEL/);
  process.env.ARGUS_MODEL = "fixture";
  assert.equal(validateConfig(getConfig()).maxOutputTokens, 8192);
  process.env.ARGUS_MAX_OUTPUT_TOKENS = "0";
  assert.throws(() => validateConfig(getConfig()), /ARGUS_MAX_OUTPUT_TOKENS/);
});

test("home gateway credentials cannot fill a different project endpoint", (t) => {
  clearProviderEnv(t);
  const dir = tempHome();
  process.env.ARGUS_BASE_URL = "https://gateway.example/elsewhere/v1";
  writeFileSync(join(dir, ".env"), "ARGUS_BASE_URL=https://gateway.example/mine/v1\nARGUS_API_KEY=private\n");
  loadHomeEnv();
  assert.equal(getConfig().apiKey, "");
});

test("a conflicting SDK base can neither redirect a provider key nor silently use the default", async (t) => {
  clearProviderEnv(t);
  const { runDoctor } = await import("../src/doctor.mjs");
  process.env.OPENAI_API_KEY = "test-only";
  process.env.OPENAI_BASE_URL = "http://127.0.0.1:1/v1";
  let probes = 0;
  for (const fallback of ["official", "legacy"]) {
    if (fallback === "legacy") process.env.ARGUS_API_KEY = "legacy-test";
    const config = getConfig();
    assert.throws(() => validateConfig(config), /OPENAI_BASE_URL.*ARGUS_BASE_URL/);
    const lines = [];
    assert.equal(await runDoctor(config, {
      fetchImpl: () => { probes++; }, write: (line) => lines.push(line),
    }), false);
    assert.doesNotMatch(lines.join(""), /test-only|legacy-test|127\.0\.0\.1/);
  }
  assert.equal(probes, 0);
  delete process.env.ARGUS_API_KEY;
  process.env.ARGUS_BASE_URL = "http://127.0.0.1:1/v1";
  assert.equal(validateConfig(getConfig()).apiKey, "");
  delete process.env.ARGUS_BASE_URL;
  process.env.OPENAI_BASE_URL = "https://api.openai.com/v1/";
  assert.equal(validateConfig(getConfig()).apiKey, "test-only");
});
