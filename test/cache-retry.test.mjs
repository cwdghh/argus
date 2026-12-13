import test from "node:test";
import assert from "node:assert/strict";
import { ASTRA_STANDARD, requestPricing } from "../src/astra.mjs";
import { stepBody } from "../src/agent/model-step.mjs";
import { runTurn } from "../src/agent.mjs";
import { buildBody, buildRequestBody } from "../src/llm.mjs";
import { reportedRequestUsage, totalReportedUsage } from "../src/agent/usage.mjs";
import { runHeadless } from "../src/headless.mjs";
import { createMockServer } from "./helpers/mock-llm.mjs";

const config = (srv, extra = {}) => ({
  baseUrl: `${srv.url}/`,
  apiKey: "",
  model: "mock",
  systemPrompt: "s",
  ...extra,
});

const astra = { baseUrl: "https://api.openai.com/v1", model: "gpt-6.3-astra", apiStyle: "responses", systemPrompt: "stable" };

test("Astra preserves each reusable input boundary across changing countdowns", () => {
  const messages = [{ role: "user", content: "计算" }];
  const options = { maxToolChars: 1000, maxRequestChars: 9000 };
  let previous = [];
  for (const remaining of [3, 2, 1]) {
    const request = JSON.parse(stepBody(astra, messages, [], { ...options, remaining }));
    assert.equal(request.store, false);
    assert.deepEqual(request.input[0], { role: "developer", content: [
      { type: "input_text", text: "stable", prompt_cache_breakpoint: { mode: "explicit" } },
    ] });
    assert.deepEqual(request.prompt_cache_options, { mode: "implicit", ttl: "30m" });
    assert.deepEqual(request.input[1], messages[0]);
    assert.deepEqual(request.input.slice(0, previous.length), previous);
    assert.match(request.instructions, remaining === 1 ? /Final/ : new RegExp(remaining + " model steps"));
    assert.doesNotMatch(JSON.stringify(request.input), /argusStepNotice|steps left|Final model/);
    previous = request.input;
    messages.push({ role: "assistant", response_items: [
      { type: "reasoning", encrypted_content: "opaque" },
      { type: "function_call", call_id: String(remaining), name: "read", arguments: "{}" },
    ] }, { role: "tool", tool_call_id: String(remaining), content: '{"n":2}' });
  }
  const plain = JSON.stringify(buildRequestBody(astra, messages, []));
  assert.equal(stepBody(astra, messages, [], { ...options, remaining: 1, maxRequestChars: plain.length }), plain);
  assert.equal(stepBody(astra, messages, [], { ...options, remaining: 7 }), plain);
});

test("only standard official Astra attempts qualify for the price reference", () => {
  assert.equal(requestPricing(astra, "default", astra.model).pricing, ASTRA_STANDARD);
  for (const model of ["other-model", undefined]) {
    assert.equal(requestPricing(astra, "default", model).pricingUnavailable, "model_unconfirmed");
  }
  for (const tier of ["priority", "flex", "auto", null, undefined]) {
    assert.equal(requestPricing(astra, tier, astra.model).pricingUnavailable, "tier_unconfirmed");
  }
  for (const change of [{ baseUrl: "https://example.com/v1" }, { model: "other" }, { apiStyle: "chat" }]) {
    const other = { ...astra, ...change };
    assert.equal(requestPricing(other, "default", astra.model), null);
    if (other.apiStyle === "responses") {
      const body = buildRequestBody(other, [{ role: "user", content: "hi" }], []);
      assert.equal(body.instructions, "stable");
      assert.equal(body.input.length, 1);
    }
  }
});

test("buildBody adds cache markers only when contextCache is on", () => {
  const plain = buildBody({ model: "mock", systemPrompt: "s", messages: [{ role: "user", content: "hi" }], tools: [] });
  assert.equal(plain.messages[0].content, "s");
  assert.deepEqual(plain.messages[1], { role: "user", content: "hi" });

  const cached = buildBody({ model: "mock", systemPrompt: "s", messages: [{ role: "user", content: "hi" }], tools: [], contextCache: true });
  assert.deepEqual(cached.messages[0], { role: "system", content: [{ type: "text", text: "s", cache_control: { type: "ephemeral" } }] });
  assert.deepEqual(cached.messages[1], { role: "user", content: [{ type: "text", text: "hi", cache_control: { type: "ephemeral" } }] });
});

test("buildBody sends reasoning_effort only when configured", () => {
  const plain = buildBody({ model: "mock", systemPrompt: "s", messages: [], tools: [] });
  assert.equal("reasoning_effort" in plain, false);
  const high = buildBody({ model: "mock", systemPrompt: "s", messages: [], tools: [], reasoningEffort: "xhigh" });
  assert.equal(high.reasoning_effort, "xhigh");
});

test("buildRequestBody forwards the configured reasoning effort", () => {
  const base = { model: "mock", systemPrompt: "s" };
  assert.equal("reasoning_effort" in buildRequestBody({ ...base, reasoningEffort: null }, [], []), false);
  assert.equal(buildRequestBody({ ...base, reasoningEffort: "high" }, [], []).reasoning_effort, "high");
});

test("buildBody omits local partial and truncation metadata from provider messages", () => {
  const body = buildBody({
    model: "mock",
    systemPrompt: "s",
    messages: [
      { role: "assistant", content: "partial answer", partial: true },
      { role: "assistant", content: "cut off", truncated: true },
    ],
    tools: [],
  });
  assert.deepEqual(body.messages.slice(1), [
    { role: "assistant", content: "partial answer" },
    { role: "assistant", content: "cut off" },
  ]);
});

test("contextCache stamps the system + newest message only, never intermediate ones", async (t) => {
  const bodies = [];
  const srv = await createMockServer((i, body) => {
    bodies.push(body.messages);
    if (i === 0) {
      return [{ tool_calls: [{ index: 0, id: "c1", function: { name: "bash", arguments: '{"command":"true"}' } }] }];
    }
    return [{ content: "done" }];
  });
  t.after(() => srv.close());
  const { finalText } = await runTurn(config(srv, { contextCache: true }), [], "go");
  assert.equal(finalText, "done");

  // Request 1: system + user, both marked.
  const [m1] = bodies;
  assert.deepEqual(m1[0], { role: "system", content: [{ type: "text", text: "s", cache_control: { type: "ephemeral" } }] });
  assert.deepEqual(m1[1], { role: "user", content: [{ type: "text", text: "go", cache_control: { type: "ephemeral" } }] });

  // Request 2: the newest message is the tool result; it carries the rolling
  // marker while earlier messages keep their plain string shapes.
  const [m2] = bodies.slice(-1);
  const toolMsg = m2.at(-1);
  assert.equal(toolMsg.role, "tool");
  assert.ok(Array.isArray(toolMsg.content), "tool content rewritten to blocks to carry the marker");
  assert.equal(toolMsg.content[0].type, "text");
  assert.deepEqual(toolMsg.content[0].cache_control, { type: "ephemeral" });
  const userMsg = m2.find((m) => m.role === "user");
  assert.equal(typeof userMsg.content, "string", "intermediate messages are not rewritten");
});

test("cache creation tokens are accumulated alongside cached reads", () => {
  const u = reportedRequestUsage({
    prompt_tokens: 3200,
    completion_tokens: 100,
    total_tokens: 3300,
    prompt_tokens_details: { cache_creation_input_tokens: 1605, cached_tokens: 1500 },
  });
  assert.equal(u.cache_creation_input_tokens, 1605);
  assert.equal(u.cached_tokens, 1500);
  const later = reportedRequestUsage({ prompt_tokens: 10, completion_tokens: 5, total_tokens: 15,
    prompt_tokens_details: { cache_write_tokens: 5, cached_tokens: 0 } });
  const v = totalReportedUsage([{ usage: u }, { usage: later }]);
  assert.equal(v.cache_creation_input_tokens, 1610);
  assert.equal(v.cached_tokens, 1500);
});

test("HTTP 429 insufficient-quota retries on its own budget, independent of ARGUS_MAX_RETRIES", async (t) => {
  const events = [];
  const srv = await createMockServer((i) => {
    if (i < 2) return { status: 429, body: { error: { code: "insufficientquota", message: "You exceeded your current quota" } } };
    return [{ content: "ok" }];
  });
  t.after(() => srv.close());
  const res = await runTurn(config(srv, { maxRetries: 0, quotaRetries: 2, quotaRetryDelayMs: 1 }), [], "go", (e) => {
    if (e.type === "retrying") events.push(e);
  });
  assert.equal(res.finalText, "ok");
  assert.equal(srv.calls(), 3, "original + 2 quota retries");
  assert.equal(events.length, 2);
  assert.ok(events.every((e) => e.reason === "quota" && e.attempt <= e.budget), "never retries past its budget");
});

test("exhausting the quota budget still fails the request", async (t) => {
  const srv = await createMockServer(() => ({ status: 429, body: { error: { code: "insufficientquota", message: "exceeded" } } }));
  t.after(() => srv.close());
  const result = await runTurn(config(srv, { maxRetries: 0, quotaRetries: 2, quotaRetryDelayMs: 1 }), [], "go");
  assert.equal(result.outcome, "failed");
  assert.match(result.message, /LLM request failed \(429\)/);
  assert.equal(result.requestUsage.attempts.length, 3);
  assert.equal(srv.calls(), 3, "1 request + 2 retries");
});

test("a non-quota 429 respects only the generic retry budget", async (t) => {
  const srv = await createMockServer(() => ({ status: 429, body: { error: { code: "RateLimit" } } }));
  t.after(() => srv.close());
  const result = await runTurn(config(srv, { maxRetries: 0, quotaRetries: 2, quotaRetryDelayMs: 1 }), [], "go");
  assert.equal(result.outcome, "failed");
  assert.match(result.message, /LLM request failed \(429\)/);
  assert.equal(srv.calls(), 1, "generic budget 0 means no retry even with quotaRetries set");
});

test("headless surfaces quota retries on stderr", async (t) => {
  const srv = await createMockServer((i) => {
    if (i < 1) return { status: 429, body: { error: { code: "insufficientquota", message: "exceeded" } } };
    return [{ content: "ok" }];
  });
  t.after(() => srv.close());
  const err = [];
  await runHeadless(config(srv, { maxRetries: 0, quotaRetries: 2, quotaRetryDelayMs: 1 }), "hi", {
    stdout: () => {},
    stderr: (s) => err.push(s),
  });
  assert.ok(err.some((l) => l.includes("retrying (insufficient quota, attempt 1/2)")), `stderr was: ${err.join("")}`);
});
