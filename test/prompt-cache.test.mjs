import test from "node:test";
import assert from "node:assert/strict";
import { stepBody } from "../src/agent/model-step.mjs";
import { reportedRequestUsage } from "../src/agent/usage.mjs";
import { ASTRA_MODEL, OPENAI_URL, requestPricing } from "../src/astra.mjs";
import { getConfig, validateConfig } from "../src/config.mjs";
import { tools } from "../src/tools.mjs";
import { usageSummary } from "../src/usage-report.mjs";
import { runHeadless } from "../src/headless.mjs";

const astra = { baseUrl: OPENAI_URL, apiStyle: "responses", model: ASTRA_MODEL, systemPrompt: "shared" };
const prompt = { role: "user", content: "找出原因" };
const pair = (id) => [
  { role: "assistant", tool_calls: [{ id, type: "function", function: { name: "read", arguments: "{}" } }] },
  { role: "tool", tool_call_id: id, content: JSON.stringify({ text: "目录 " + id }) },
];
const body = (config, messages, options) => JSON.parse(stepBody(config, messages, tools, {
  remaining: 1, maxToolChars: 10000, maxRequestChars: 100000, ...options,
}));
const marked = (v) => v?.[0]?.prompt_cache_breakpoint?.mode === "explicit";

test("reusable Astra sessions share the developer and tool prefix without leaking a project or cache key", () => {
  const a = body(astra, [prompt], { remaining: 7 });
  const b = body(astra, [{ role: "user", content: "another project" }]);
  assert.deepEqual(a.input[0], b.input[0]);
  assert.deepEqual(a.tools, b.tools);
  assert.equal(marked(a.input[0].content), true);
  assert.equal("prompt_cache_key" in a, false);
  assert.equal(b.prompt_cache_options.mode, "implicit");
  assert.equal(b.store, false);
  assert.equal(a.instructions, undefined);
  assert.match(b.instructions, /Final model step/);
});

test("anonymous last step only writes reusable earlier endpoints, including a prior tool result", () => {
  const messages = [prompt, ...pair("甲"), ...pair("乙")];
  const saved = structuredClone(messages);
  const last = body(astra, messages, { oneShot: true });
  assert.deepEqual(last.prompt_cache_options, { mode: "explicit", ttl: "30m" });
  assert.ok(marked(last.input[1].content));
  assert.equal(last.input[1].content[0].text, prompt.content);
  assert.ok(marked(last.input[3].output));
  assert.equal(last.input[3].output[0].text, messages[2].content);
  assert.equal(last.input.at(-1).output, messages.at(-1).content);
  assert.equal(body(astra, messages, { oneShot: true, remaining: 2 }).prompt_cache_options.mode, "implicit");
  assert.equal(body(astra, messages).prompt_cache_options.mode, "implicit");
  assert.equal(body(astra, [prompt], { oneShot: true }).input.at(-1).content, prompt.content);
  assert.deepEqual(messages, saved);
  const many = [prompt, ...Array.from({ length: 20 }, (_, i) => pair(String(i))).flat()];
  const batch = body(astra, many, { oneShot: true });
  assert.equal(batch.input.filter((item) => marked(item.content ?? item.output)).length, 4);
  const group = body(astra, [prompt, pair("1")[1], pair("2")[1]], { oneShot: true });
  assert.equal(typeof group.input.at(-2).output, "string");
});

test("cache controls stay on the official wire and optional markers yield to the body limit", () => {
  const baseline = body({ ...astra, astraCache: "implicit" }, [prompt], { remaining: 8 });
  assert.ok(!baseline.prompt_cache_options);
  assert.equal(baseline.input[0].content, "shared");
  const cap = JSON.stringify(baseline).length;
  assert.deepEqual(body(astra, [prompt], { maxRequestChars: cap }), baseline);
  const off = body({ ...astra, astraCache: "off" }, [prompt], { maxRequestChars: cap });
  assert.equal(off.prompt_cache_options.mode, "explicit");
  assert.doesNotMatch(JSON.stringify(off), /prompt_cache_breakpoint/);
  for (const change of [{ model: "other" }, { baseUrl: "https://example.org/v1" },
    { apiStyle: "chat-minimal" }, { apiStyle: "messages" }]) {
    const foreign = body({ ...astra, ...change }, [prompt], { oneShot: true });
    assert.doesNotMatch(JSON.stringify(foreign), /prompt_cache|cache_control/);
  }
  assert.throws(() => validateConfig({ ...getConfig(), astraCache: "12h" }), /ARGUS_ASTRA_CACHE/);
});

test("opt-in Chat and Messages keep the countdown after the actual cache boundary", () => {
  const history = [prompt, ...pair("1")];
  for (const apiStyle of ["chat", "messages"]) {
    const config = { model: "demo", apiStyle, contextCache: true, systemPrompt: "stable" };
    const { messages } = body(config, history);
    const blocks = apiStyle === "chat" ? messages.at(-2).content : messages.at(-1).content;
    const marker = blocks.find((block) => block.cache_control);
    assert.equal(marker.content ?? marker.text, history.at(-1).content);
    assert.equal(marker.cache_control.type, "ephemeral");
    assert.match(JSON.stringify(messages.at(-1)), /Final model step/);
    assert.doesNotMatch(JSON.stringify(history), /Final model step|cache_control/);
    const next = body(config, [...history, ...pair("2")]);
    assert.ok(JSON.stringify(next).includes(JSON.stringify(history.at(-1).content)));
    assert.equal(JSON.stringify(next).match(/cache_control/g).length, 2);
  }
});

test("late reports carry cache details only for the same input, preserving explicit zeros", () => {
  const first = reportedRequestUsage({ prompt_tokens: 100, prompt_tokens_details: { cached_tokens: 90, cache_write_tokens: 3 } });
  assert.equal(reportedRequestUsage({ completion_tokens: 1 }, first).cached_tokens, 90);
  assert.equal(reportedRequestUsage({ prompt_tokens: 101 }, first).cached_tokens, null);
  assert.equal(reportedRequestUsage({ prompt_tokens: 100, prompt_tokens_details: { cached_tokens: 0 } }, first).cached_tokens, 0);
  assert.equal(reportedRequestUsage({ completion_tokens: 1 }).cached_tokens, null);
});

test("paired Astra samples reconcile token share, request hits and total write premium", () => {
  const attempts = [[1322, 0, 1319], [1322, 1309, 10], [1322, 1309, 10], [1339, 1319, 17]]
    .map(([input, read, write]) => ({
      model: ASTRA_MODEL, ...requestPricing(astra, "default", ASTRA_MODEL),
      usage: reportedRequestUsage({ prompt_tokens: input, completion_tokens: 5, total_tokens: input + 5,
        prompt_tokens_details: { cached_tokens: read, cache_write_tokens: write } }),
    }));
  const report = usageSummary([{ requestUsage: { attempts } }]);
  assert.equal(report.cacheHitPercent, 75);
  assert.equal(report.cacheReadPercent, 74.21);
  assert.equal(report.cost.uncachedUsd, 0.04324);
  assert.equal(report.cost.estimatedUsd, 0.0160308);
  assert.equal(report.cost.cacheSavingsUsd, 0.0272092);
});

test("the real unnamed headless loop leaves its final read outside the last cache write", async (t) => {
  const requests = [];
  const previous = process.exitCode;
  t.after(() => { process.exitCode = previous; });
  t.mock.method(globalThis, "fetch", async (_, { body }) => {
    requests.push(JSON.parse(body));
    const output = requests.length === 1
      ? [{ type: "function_call", name: "read", arguments: '{"path":"package.json","limit":1}', call_id: "r" }]
      : [{ type: "message", role: "assistant", content: [{ type: "output_text", text: "完成" }] }];
    return new Response("data: " + JSON.stringify({ type: "response.completed",
      response: { model: ASTRA_MODEL, service_tier: "default", status: "completed", output } }) + "\n\n",
      { headers: { "Content-Type": "text/event-stream" } });
  });
  const report = await runHeadless({ ...astra, maxSteps: 2, maxRetries: 0 }, "go", {
    stdout: () => {}, stderr: () => {},
  });
  assert.equal(report.outcome, "completed");
  assert.deepEqual(requests.map((r) => r.prompt_cache_options.mode), ["implicit", "explicit"]);
  assert.equal(requests[0].input[1].content, requests[1].input[1].content[0].text);
  assert.ok(marked(requests[1].input[1].content));
  assert.equal(requests[1].input.at(-1).type, "function_call_output");
  assert.match(requests[1].input.at(-1).output, /numberedText/);
});
