import test from "node:test";
import assert from "node:assert/strict";
import { runTurn } from "../src/agent.mjs";
import { buildBody } from "../src/llm.mjs";
import {
  assembleResponsesMessage,
  buildResponsesBody,
  createResponsesStreamState,
  foldResponsesEvent,
  messagesToInput,
  toChatUsage,
} from "../src/responses.mjs";
import { createMockServer } from "./helpers/mock-llm.mjs";

const config = (srv, extra = {}) => ({
  baseUrl: `${srv.url}/`,
  apiKey: "",
  model: "mock",
  systemPrompt: "s",
  apiStyle: "responses",
  maxRetries: 0,
  ...extra,
});

const reasoningItem = { type: "reasoning", id: "rs_1", summary: [], content: [], encrypted_content: "ENCRYPTED" };
const callItem = (args) => ({
  type: "function_call",
  id: "fc_1",
  call_id: "call_1",
  name: "bash",
  arguments: args,
  status: "completed",
});
const messageItem = (text) => ({
  type: "message",
  id: "msg_1",
  role: "assistant",
  status: "completed",
  content: [{ type: "output_text", text, annotations: [] }],
});
const usage = {
  input_tokens: 100,
  input_tokens_details: { cached_tokens: 10, cache_write_tokens: 5 },
  output_tokens: 20,
  output_tokens_details: { reasoning_tokens: 7 },
  total_tokens: 120,
};

test("buildResponsesBody sends flat tools, instructions, and stateless flags", () => {
  const body = buildResponsesBody({
    model: "gpt-6.3-astra",
    systemPrompt: "sys",
    messages: [{ role: "user", content: "go" }],
    tools: [{ name: "read", description: "read a file", parameters: { type: "object", properties: {} } }],
    reasoningEffort: "xhigh",
  });
  assert.equal(body.model, "gpt-6.3-astra");
  assert.equal(body.instructions, "sys");
  assert.equal(body.store, false);
  assert.equal(body.stream, true);
  assert.equal(body.parallel_tool_calls, false);
  assert.deepEqual(body.tools, [
    { type: "function", name: "read", description: "read a file", parameters: { type: "object", properties: {} }, strict: false },
  ]);
  assert.deepEqual(body.input, [{ role: "user", content: "go" }]);
  assert.deepEqual(body.reasoning, { effort: "xhigh", summary: "auto" });
  assert.equal("service_tier" in body, false);

  const plain = buildResponsesBody({ model: "m", systemPrompt: "s", messages: [], tools: [] });
  assert.equal("reasoning" in plain, false, "no reasoning block when effort is unset");
});

test("messagesToInput replays response_items verbatim and translates fallback history", () => {
  const items = [
    reasoningItem,
    callItem('{"command":"true"}'),
    messageItem("answer"),
  ];
  const input = messagesToInput([
    { role: "system", content: "ignored; instructions carries the system prompt" },
    { role: "user", content: "go" },
    { role: "assistant", content: "answer", response_items: items },
    {
      role: "assistant",
      content: null,
      tool_calls: [{ id: "old_1", type: "function", function: { name: "read", arguments: '{"path":"a"}' } }],
    },
    { role: "tool", tool_call_id: "old_1", content: '{"ok":true}' },
  ]);
  assert.deepEqual(input[0], { role: "user", content: "go" });
  assert.deepEqual(input.slice(1, 4), items);
  assert.deepEqual(input[4], { type: "function_call", call_id: "old_1", name: "read", arguments: '{"path":"a"}' });
  assert.deepEqual(input[5], { type: "function_call_output", call_id: "old_1", output: '{"ok":true}' });
});

test("foldResponsesEvent assembles text, tool calls, usage, and replay items", () => {
  let state = createResponsesStreamState();
  const events = [
    { type: "response.output_text.delta", delta: "hel" },
    { type: "response.output_text.delta", delta: "lo" },
    { type: "response.output_item.added", output_index: 0, item: { ...callItem(""), arguments: "" } },
    { type: "response.function_call_arguments.delta", output_index: 0, delta: '{"path":' },
    { type: "response.function_call_arguments.delta", output_index: 0, delta: '"a"}' },
    { type: "response.function_call_arguments.done", output_index: 0, arguments: '{"path":"a"}' },
    {
      type: "response.completed",
      response: {
        status: "completed",
        output: [callItem('{"path":"a"}'), messageItem("hello")],
        usage,
      },
    },
  ];
  const shown = [];
  let usageReport = null;
  for (const event of events) {
    const folded = foldResponsesEvent(state, event);
    state = folded.state;
    shown.push(...folded.events);
    usageReport = folded.usageReport ?? usageReport;
  }
  assert.deepEqual(shown, [
    { type: "text_delta", delta: "hel" },
    { type: "text_delta", delta: "lo" },
  ]);
  assert.deepEqual(usageReport, toChatUsage(usage));
  assert.deepEqual(state.usage, toChatUsage(usage));
  assert.equal(state.finishReason, "tool_calls");

  const message = assembleResponsesMessage(state);
  assert.equal(message.role, "assistant");
  assert.equal(message.content, "hello");
  assert.deepEqual(message.tool_calls, [
    { id: "call_1", type: "function", function: { name: "bash", arguments: '{"path":"a"}' } },
  ]);
  assert.deepEqual(message.response_items, [callItem('{"path":"a"}'), messageItem("hello")]);
});

test("an aborted stream assembles the partial reply without replay items", () => {
  let state = createResponsesStreamState();
  state = foldResponsesEvent(state, { type: "response.output_text.delta", delta: "half" }).state;
  const message = assembleResponsesMessage(state);
  assert.equal(message.content, "half");
  assert.equal("response_items" in message, false);
});

test("response.failed and error events throw useful messages", () => {
  const state = createResponsesStreamState();
  assert.throws(
    () => foldResponsesEvent(state, { type: "response.failed", response: { error: { message: "tool schema rejected" } } }),
    /LLM response failed: tool schema rejected/
  );
  assert.throws(() => foldResponsesEvent(state, { type: "error", message: "stream broke" }), /LLM stream error: stream broke/);
});

test("chat requests strip Responses replay items from the wire", () => {
  const body = buildBody({
    model: "mock",
    systemPrompt: "s",
    messages: [{ role: "assistant", content: "answer", response_items: [messageItem("answer")] }],
    tools: [],
  });
  const wire = body.messages.find((m) => m.role === "assistant");
  assert.deepEqual(wire, { role: "assistant", content: "answer" });
});

test("Responses tool loop replays reasoning and tool output on the next step", async (t) => {
  const bodies = [];
  const srv = await createMockServer(
    (i, body) => {
      bodies.push(body);
      if (i === 0) {
        return [
          { type: "response.output_item.added", output_index: 0, item: reasoningItem },
          { type: "response.output_item.done", output_index: 0, item: reasoningItem },
          { type: "response.output_item.added", output_index: 1, item: { ...callItem(""), arguments: "", status: "in_progress" } },
          { type: "response.function_call_arguments.delta", output_index: 1, delta: '{"command":' },
          { type: "response.function_call_arguments.delta", output_index: 1, delta: '"true"}' },
          { type: "response.function_call_arguments.done", output_index: 1, arguments: '{"command":"true"}' },
          { type: "response.output_item.done", output_index: 1, item: callItem('{"command":"true"}') },
          {
            type: "response.completed",
            response: { status: "completed", output: [reasoningItem, callItem('{"command":"true"}')], usage },
          },
        ];
      }
      return [
        { type: "response.output_text.delta", delta: "do" },
        { type: "response.output_text.delta", delta: "ne" },
        { type: "response.completed", response: { status: "completed", output: [messageItem("done")], usage } },
      ];
    },
    { protocol: "responses" }
  );
  t.after(() => srv.close());

  const result = await runTurn(config(srv), [], "go");
  assert.equal(result.finalText, "done");
  assert.equal(srv.calls(), 2, "one tool call, one follow-up model step");

  const [first, second] = bodies;
  assert.deepEqual(first.input, [{ role: "user", content: "go" }], "first request carries only the user turn");
  assert.equal(first.instructions, "s");
  assert.equal(first.store, false);

  // The follow-up replays the reasoning item (with its encrypted content), the
  // function call, and the tool output — the order and shapes the API expects.
  assert.deepEqual(second.input[0], { role: "user", content: "go" });
  assert.deepEqual(second.input[1], reasoningItem);
  assert.deepEqual(second.input[2], callItem('{"command":"true"}'));
  assert.equal(second.input[3].type, "function_call_output");
  assert.equal(second.input[3].call_id, "call_1");
  assert.equal(typeof second.input[3].output, "string");
  assert.ok(second.input[3].output.length > 0);
  assert.equal("reasoning" in second, false, "no reasoning block without an effort");
});

test("the Astra tool loop replays commentary and a denied result without executing the call", async (t) => {
  const bodies = [];
  const update = { ...messageItem("Checking."), phase: "commentary" };
  const call = callItem('{"command":"rm -r"}'); // No operand, even if the policy regresses.
  const srv = await createMockServer((index, body) => {
    bodies.push(body);
    if (index === 0) {
      return [
        { type: "response.output_item.done", output_index: 2, item: call },
        { type: "response.completed", response: { status: "completed", output: [update, reasoningItem, call] } },
      ];
    }
    return [{ type: "response.completed", response: { status: "completed", output: [messageItem("Stopped.")] } }];
  }, { protocol: "responses" });
  t.after(() => srv.close());

  const checkpoints = [];
  const result = await runTurn(config(srv, { model: "gpt-6.3-astra", reasoningEffort: "xhigh" }), [], "go", undefined, {
    authorize: async () => false,
    onCheckpoint: ({ kind }) => checkpoints.push(kind),
  });
  assert.equal(result.finalText, "Stopped.");
  assert.equal(checkpoints.includes("tool_intent"), false);
  assert.equal(bodies.length, 2);
  for (const body of bodies) {
    assert.equal(body.model, "gpt-6.3-astra");
    assert.deepEqual(body.reasoning, { effort: "xhigh", summary: "auto" });
    assert.equal(body.store, false);
    assert.deepEqual(body.tools.map((tool) => tool.name), ["read", "write", "edit", "bash"]);
  }
  const replay = bodies[1].input;
  assert.deepEqual(replay.slice(1, 4), [update, reasoningItem, call]);
  assert.equal(replay[4].type, "function_call_output");
  assert.equal(replay[4].call_id, call.call_id);
  assert.match(JSON.parse(replay[4].output).message, /denied/);
});

test("pricing requires the actual response model, independently of the requested model", async (t) => {
  const { usageSummary, formatUsage } = await import("../src/usage-report.mjs");
  const astra = { baseUrl: "https://api.openai.com/v1", model: "gpt-6.3-astra", apiStyle: "responses",
    apiKey: "", systemPrompt: "s", maxRetries: 0 };
  const replies = [astra.model, "private-routing-id", undefined];
  t.mock.method(globalThis, "fetch", async () => {
    const response = { model: replies.shift(), service_tier: "default", status: "completed",
      output: [messageItem("private-answer")], usage };
    return new Response('data: ' + JSON.stringify({ type: "response.completed", response }) + '\n\n', {
      headers: { "Content-Type": "text/event-stream" },
    });
  });
  for (let i = 0; i < 3; i++) {
    const run = await runTurn(astra, [], "private-prompt");
    const report = usageSummary([run], { number: 1 });
    assert.equal(report.totals.total_tokens, 120);
    assert.equal(report.cost.complete, i === 0);
    assert.equal(report.breakdown[0].unavailable, i === 0 ? null : "model_unconfirmed");
    assert.equal(report.breakdown[0].estimatedUsd, i === 0 ? 0.001534 : null);
    assert.doesNotMatch(JSON.stringify(report), /private-/);
    assert.doesNotMatch(formatUsage(report), /private-/);
  }
});
