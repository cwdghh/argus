import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runTurn } from "../src/agent.mjs";
import { buildRequestBody } from "../src/llm.mjs";
import { tools } from "../src/tools.mjs";
import { createMockServer } from "./helpers/mock-llm.mjs";

const start = { type: "message_start", message: { role: "assistant", content: [], usage: {
  input_tokens: 20, cache_read_input_tokens: 11, cache_creation_input_tokens: 4, output_tokens: 1,
} } };
const block = (value, deltas, index = 0) => [
  { type: "content_block_start", index, content_block: value },
  ...deltas.map((delta) => ({ type: "content_block_delta", index, delta })),
  { type: "content_block_stop", index },
];
const tool = (name, partial, index = 0) => block({ type: "tool_use", id: "a" + index, name, input: {} },
  partial.map((partial_json) => ({ type: "input_json_delta", partial_json })), index);
const answer = block({ type: "text", text: "" }, [{ type: "text_delta", text: "完成" }]);
const end = (stop_reason) => [
  { type: "message_delta", delta: { stop_reason }, usage: { output_tokens: 7 } }, { type: "message_stop" },
];

async function setup(t, script, protocol = "messages") {
  const cwd = mkdtempSync(join(tmpdir(), "argus-messages-"));
  const server = await createMockServer(script, { protocol });
  t.after(async () => {
    await server.close();
    rmSync(cwd, { recursive: true, force: true });
  });
  const config = { model: "mock", baseUrl: server.url, apiStyle: protocol, apiKey: "fixture", maxRetries: 0, systemPrompt: "agent" };
  return { server, cwd, config, run: (events, options) => runTurn(config, [], "help", events, { cwd, ...options }) };
}

test("Messages streams split inputs and groups paired results, accounting for each cache field once", async (t) => {
  const requests = [];
  const { cwd, run, config } = await setup(t, (i, body, request) => {
    requests.push({ body, ...request });
    if (i === 0) return [start, { type: "ping" }, ...tool("read", ['{"path":"', '甲"}']),
      ...tool("read", ['{"path":"absent"}'], 1), ...end("tool_use")];
    return [start, ...answer, ...end("end_turn")];
  });
  config.maxOutputTokens = 3072;
  writeFileSync(join(cwd, "甲"), "中文");
  const result = await run();
  assert.equal(result.outcome, "completed");
  assert.equal(result.finalText, "完成");
  assert.equal(requests.length, 2);
  const { headers, path, body } = requests[1];
  assert.equal(path, "/v1/messages");
  assert.equal(headers["x-api-key"], "fixture");
  assert.equal(headers["anthropic-version"], "2023-06-01");
  assert.equal(headers.authorization, undefined);
  assert.equal(body.max_tokens, 3072);
  assert.equal(body.system, "agent");
  assert.deepEqual(body.tools[0].input_schema, tools[0].parameters);
  assert.deepEqual(body.messages.map((m) => m.role), ["user", "assistant", "user"]);
  assert.deepEqual(body.messages[1].content[0].input, { path: "甲" });
  const results = body.messages[2].content;
  assert.deepEqual(results.map((item) => item.tool_use_id), ["a0", "a1"]);
  assert.match(results[0].content, /中文/);
  assert.ok(results[1].is_error);
  for (const attempt of result.requestUsage.attempts) {
    assert.deepEqual(attempt.usage, { prompt_tokens: 35, completion_tokens: 7, total_tokens: 42,
      cached_tokens: 11, cache_creation_input_tokens: 4, reasoning_tokens: null });
    assert.equal(attempt.pricing, undefined);
  }
  const chat = buildRequestBody({ ...config, apiStyle: "chat" }, result.messages, tools);
  assert.equal(chat.messages[2].tool_calls[0].id, "a0");
  const responses = buildRequestBody({ ...config, apiStyle: "responses" }, result.messages, tools);
  assert.deepEqual(responses.input.filter((item) => item.type === "function_call_output").map((item) => item.call_id), ["a0", "a1"]);
});

const write = tool("write", ['{"path":"target","content":"test","ensureFinalNewline":false}']);
for (const [reason, frames, outcome] of [
  ["truncated", [...write, ...end("max_tokens")], "truncated"],
  ["missing terminal", [...write, end("tool_use")[0]], "failed"],
  ["refusal", [...write, ...end("refusal")], "failed"],
  ["unexpected end", [...write, ...end("end_turn")], "failed"],
  ["invalid input", [...tool("write", ["{"]), ...end("tool_use")], "failed"],
  ["bad second call", [...write, ...tool("write", ["{}"]), ...end("tool_use")], "failed"],
  ["provider error", [...write, { type: "error", error: { type: "invalid_request_error" } }], "failed"],
]) {
  test("Messages suppresses unconfirmed writes on " + reason, async (t) => {
    const { run, cwd, server } = await setup(t, () => [start, ...frames]);
    assert.equal((await run()).outcome, outcome);
    assert.equal(existsSync(join(cwd, "target")), false);
    assert.equal(server.calls(), 1);
  });
}

test("Messages interruption keeps partial text and input without counting provisional output", async (t) => {
  const { run, server } = await setup(t, () => [start, ...answer, { delay: 50 }, ...end("end_turn")]);
  const controller = new AbortController();
  const result = await run((event) => {
    if (event.type === "text_delta") controller.abort();
  }, { signal: controller.signal });
  assert.equal(result.outcome, "interrupted");
  assert.equal(result.partial.text, "完成");
  assert.equal(result.usage.prompt_tokens, 35);
  assert.equal(result.usage.completion_tokens, null);
  assert.equal(server.calls(), 1);
});

test("chat-minimal omits optional flags while retaining tools and the chat route", async (t) => {
  const { config, run } = await setup(t, (_, body, { headers, path }) => {
    assert.equal(path, "/v1/chat/completions");
    assert.equal(headers.authorization, "Bearer fixture");
    assert.equal(headers["x-api-key"], undefined);
    assert.deepEqual(Object.keys(body).sort(), ["messages", "model", "stream", "tools"]);
    return [{ content: "compatible" }];
  }, "chat");
  config.apiStyle = "chat-minimal";
  const result = await run();
  assert.equal(result.finalText, "compatible");
  assert.equal(result.usage, null);
});
