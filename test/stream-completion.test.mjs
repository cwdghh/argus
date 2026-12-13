import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { mkdtempSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runTurn } from "../src/agent.mjs";

const args = JSON.stringify({ path: "must-not-exist", content: "effect", ensureFinalNewline: true });
const chatCall = { choices: [{ delta: { tool_calls: [
  { index: 0, id: "c", function: { name: "write", arguments: args } },
] } }] };
const tool = { type: "function_call", call_id: "c", name: "write", arguments: args };
const responseCall = { type: "response.output_item.done", output_index: 0, item: tool };
const chatText = (content) => ({ choices: [{ delta: { content } }] });
const message = (text) => ({ type: "message", role: "assistant", content: [{ type: "output_text", text }] });
const completed = (...output) => ({ type: "response.completed", response: { status: "completed", output } });

async function exercise(t, apiStyle, events, { holdOpen = false, maxRetries = 0 } = {}) {
  const cwd = mkdtempSync(join(tmpdir(), "argus-completion-"));
  let calls = 0;
  const server = createServer((req, res) => {
    req.resume();
    res.writeHead(200, { "content-type": "text/event-stream" });
    const batch = calls++ === 0 ? events : apiStyle === "responses" ? [completed(message("done"))] : [chatText("done"), "[DONE]"];
    for (const item of batch) res.write("data: " + (typeof item === "string" ? item : JSON.stringify(item)) + "\n\n");
    if (!holdOpen) res.end();
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    server.close();
    server.closeAllConnections();
    rmSync(cwd, { recursive: true, force: true });
  });
  const config = {
    baseUrl: "http://127.0.0.1:" + server.address().port, apiStyle, model: "mock",
    apiKey: "", systemPrompt: "test", maxRetries, streamIdleTimeoutMs: 500,
  };
  let displayed = "";
  const result = await runTurn(config, [], "local fixture", (ev) => {
    if (ev.type === "text_delta") displayed += ev.delta;
  }, { cwd });
  return { result, calls, displayed, wrote: existsSync(join(cwd, "must-not-exist")) };
}

for (const [protocol, call] of [["chat", chatCall], ["responses", responseCall]]) {
  test(protocol + " EOF after valid tool JSON cannot authorize a tool", async (t) => {
    const { result, wrote, calls } = await exercise(t, protocol, [call]);
    assert.equal(wrote, false);
    assert.equal(calls, 1);
    assert.equal(result.outcome, "failed");
    assert.equal(result.toolAttempts.length, 0);
  });
}

test("visible partial text survives an unmarked close exactly once", async (t) => {
  const { result, displayed } = await exercise(t, "chat", [chatText("unfinished")]);
  assert.equal(result.outcome, "failed");
  assert.equal(result.partial.text, "unfinished");
  assert.equal(displayed, "unfinished");
  assert.equal(result.messages.filter((m) => m.content === displayed).length, 1);
});

test("a malformed data frame cannot be dropped between a tool request and the sentinel", async (t) => {
  const { result, wrote } = await exercise(t, "chat", [chatCall, '{"choices":', "[DONE]"]);
  assert.equal(wrote, false);
  assert.equal(result.outcome, "failed");
});

test("terminal Responses output fills the missing text suffix and does not wait for socket close", async (t) => {
  const { result, displayed } = await exercise(t, "responses", [
    { type: "response.output_text.delta", delta: "Hel" }, completed(message("Hello")),
  ], { holdOpen: true });
  assert.equal(result.outcome, "completed");
  assert.equal(displayed, "Hello");
  assert.equal(result.finalText, displayed);
});

test("a completed response with no streamed deltas still displays text and dispatches its confirmed tools", async (t) => {
  const { result, calls, displayed } = await exercise(t, "responses", [completed(message("checking"), {
    ...tool, name: "read", arguments: '{"path":"."}',
  })]);
  assert.equal(calls, 2);
  assert.equal(displayed, "checkingdone");
  assert.equal(result.toolAttempts[0].name, "read");
});

test("an incomplete Responses event never runs a call, even without a redundant status field", async (t) => {
  const { result, wrote } = await exercise(t, "responses", [responseCall,
    { type: "response.incomplete", response: { output: [tool] } }]);
  assert.equal(wrote, false);
  assert.equal(result.outcome, "truncated");
});

test("a superseded tool draft cannot escape the final Responses item list", async (t) => {
  const { result, displayed, wrote, calls } = await exercise(t, "responses", [
    responseCall, completed(message("cancelled draft")),
  ]);
  assert.equal(calls, 1);
  assert.equal(wrote, false);
  assert.equal(displayed, "cancelled draft");
  assert.equal(result.toolAttempts.length, 0);
});

test("finished item fallback and a missing delta do not duplicate text", async (t) => {
  const { result, displayed } = await exercise(t, "responses", [
    { type: "response.output_text.delta", delta: "hello" },
    { type: "response.output_item.done", output_index: 0, item: message("hello") },
    { type: "response.completed", response: { status: "completed" } },
  ]);
  assert.equal(result.finalText, "hello");
  assert.equal(displayed, "hello");
});

test("Chat errors and filtered endings fail without executing earlier calls", async (t) => {
  for (const terminal of [{ error: { message: "stopped" } }, { choices: [{ finish_reason: "content_filter" }] }]) {
    const { result, wrote } = await exercise(t, "chat", [chatCall, terminal, "[DONE]"]);
    assert.equal(wrote, false);
    assert.equal(result.outcome, "failed");
  }
});

test("refusals are visible once with actual usage, no tool dispatch or empty-response retry", async (t) => {
  const refusal = "Request declined.";
  const response = completed({ type: "message", content: [{ type: "refusal", refusal }] }, tool);
  response.response.usage = { input_tokens: 30, output_tokens: 5, total_tokens: 35 };
  for (const events of [[response], [{ type: "response.refusal.delta", delta: "Request " }, response]]) {
    const { result, calls, displayed, wrote } = await exercise(t, "responses", events, { maxRetries: 2 });
    assert.equal(displayed, refusal);
    assert.equal(result.outcome, "failed");
    assert.equal(result.usage.total_tokens, 35);
    assert.equal(calls, 1);
    assert.equal(wrote, false);
  }
  const chat = await exercise(t, "chat", [{ choices: [{ delta: { refusal }, finish_reason: "stop" }] }], { maxRetries: 2 });
  assert.equal(chat.displayed, refusal);
  assert.equal(chat.result.outcome, "failed");
  assert.equal(chat.calls, 1);
});

test("ambiguous tool IDs and inconsistent terminal events cannot commit an effect", async (t) => {
  const extra = { ...chatCall.choices[0].delta.tool_calls[0], index: 1 };
  const end = (finish_reason) => ({ choices: [{ finish_reason }] });
  for (const [style, frames] of [
    ["chat", [chatCall, { choices: [{ delta: { tool_calls: [extra] } }] }, end("tool_calls")]],
    ["chat", [chatCall, end("stop")]],
    ["chat-minimal", [chatCall, "[DONE]"]],
    ["responses", [completed(tool, tool)]],
    ["responses", [completed({ ...tool, call_id: "" })]],
    ["responses", [{ type: "response.output_text.delta", delta: "Yes." }, completed(message("No."), tool)]],
  ]) {
    const { result, calls, wrote } = await exercise(t, style, frames, { maxRetries: 2 });
    assert.equal(result.outcome, "failed");
    assert.equal(calls, 1);
    assert.equal(wrote, false);
    assert.equal(result.toolAttempts.length, 0);
  }
});
