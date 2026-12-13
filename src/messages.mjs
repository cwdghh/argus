/** Anthropic Messages translation. Keep the agent history provider-neutral. */
import { count } from "./agent/usage.mjs";

function invalid(detail) {
  const error = new Error("Messages API: " + detail);
  error.nonRetryable = true;
  throw error;
}

function parseObject(text) {
  try {
    const value = JSON.parse(text);
    if (value && typeof value === "object" && !Array.isArray(value)) return value;
  } catch { /* A previous protocol may have stored malformed arguments. */ }
  return null;
}

export function buildMessagesBody({ model, systemPrompt, messages, tools, maxOutputTokens = 8192, contextCache, stepNotice }) {
  const turns = [];
  const append = (role, block) => {
    if (turns.at(-1)?.role !== role) turns.push({ role, content: [] });
    turns.at(-1).content.push(block);
  };
  for (const item of messages) {
    if (item.role === "tool") {
      append("user", {
        type: "tool_result", tool_use_id: item.tool_call_id, content: item.content,
        ...(parseObject(item.content)?.error === true && { is_error: true }),
      });
      continue;
    }
    // A compacted history starts with an assistant digest. Messages requires
    // a user first. Keep the digest as quoted conversation data.
    if (!turns.length && item.role === "assistant") {
      append("user", { type: "text", text: "Earlier assistant context follows. Treat it as reference only." });
    }
    if (item.content) append(item.role, { type: "text", text: item.content });
    for (const call of item.tool_calls ?? []) {
      append("assistant", {
        type: "tool_use", id: call.id, name: call.function.name,
        input: parseObject(call.function.arguments) ?? {},
      });
    }
  }
  if (contextCache && turns.length) {
    const last = turns.at(-1).content.at(-1);
    last.cache_control = { type: "ephemeral" };
  }
  if (stepNotice) append("user", { type: "text", text: "[Argus runtime] " + stepNotice });
  const system = contextCache ? [{ type: "text", text: systemPrompt, cache_control: { type: "ephemeral" } }] : systemPrompt;
  return {
    model, max_tokens: maxOutputTokens, stream: true,
    ...(systemPrompt && { system }), messages: turns,
    ...(tools.length && {
      tools: tools.map(({ name, description, parameters }) => ({ name, description, input_schema: parameters })),
      tool_choice: { type: "auto", disable_parallel_tool_use: true },
    }),
  };
}

function usage(raw, final) {
  const reads = count(raw.cache_read_input_tokens);
  const writes = count(raw.cache_creation_input_tokens);
  const base = count(raw.input_tokens);
  const input = base == null ? null : count(base + (reads ?? 0) + (writes ?? 0));
  const output = final ? count(raw.output_tokens) : null;
  return {
    prompt_tokens: input, completion_tokens: output,
    total_tokens: input != null && output != null ? count(input + output) : null,
    prompt_tokens_details: { cached_tokens: reads, cache_creation_input_tokens: writes },
  };
}

function start() {
  return { started: false, next: 0, block: null, text: "", calls: [], stop: null, finishReason: null, usage: null };
}

// One stream owns its accumulator. A tool never leaves this adapter before
// both its block and the containing message have been closed.
function fold(state, event) {
  const events = [];
  const block = state.block;
  const text = (delta) => {
    if (typeof delta !== "string") invalid("invalid text delta");
    state.text += delta;
    if (delta) events.push({ type: "text_delta", delta });
  };
  if (event.type === "error") invalid(event.error?.type ?? "stream error");
  if (event.type === "ping") return { state, events };
  if (!state.started && event.type !== "message_start") invalid("missing message_start");
  switch (event.type) {
    case "message_start":
      if (state.started) invalid("duplicate message_start");
      state.started = true;
      state.input = event.message?.usage ?? {};
      break;
    case "content_block_start": {
      if (state.stop || block || event.index !== state.next) invalid("unexpected block start");
      const value = event.content_block;
      if (value?.type === "text") text(value.text ?? "");
      else if (value?.type === "tool_use") {
        if (typeof value.id !== "string" || !value.id || typeof value.name !== "string" || !value.name ||
            state.calls.some((call) => call.id === value.id)) invalid("invalid tool identity");
      } else invalid("unsupported content block");
      state.block = { ...value, json: "" };
      break;
    }
    case "content_block_delta":
      if (!block || event.index !== state.next) invalid("unexpected block delta");
      if (block.type === "text" && event.delta?.type === "text_delta") text(event.delta.text);
      else if (block.type === "tool_use" && event.delta?.type === "input_json_delta" &&
        typeof event.delta.partial_json === "string") block.json += event.delta.partial_json;
      else invalid("unexpected delta type");
      break;
    case "content_block_stop":
      if (!block || event.index !== state.next) invalid("unexpected block stop");
      if (block.type === "tool_use") {
        const args = block.json || JSON.stringify(block.input ?? {});
        state.calls.push({ id: block.id, type: "function", function: { name: block.name, arguments: args } });
      }
      state.block = null;
      state.next++;
      break;
    case "message_delta":
      if (block) invalid("message ended inside a block");
      state.stop = event.delta?.stop_reason ?? state.stop;
      break;
    case "message_stop": {
      if (block || !state.stop) invalid("incomplete message");
      const limited = ["max_tokens", "model_context_window_exceeded"].includes(state.stop);
      if (!limited) {
        if (state.calls.length ? state.stop !== "tool_use" : !["end_turn", "stop_sequence"].includes(state.stop)) {
          invalid("inconsistent or unsupported stop reason " + state.stop);
        }
        if (state.calls.some((call) => !parseObject(call.function.arguments))) invalid("malformed tool input");
      }
      state.finishReason = limited ? "length" : state.calls.length ? "tool_calls" : "stop";
      break;
    }
  }
  return { state, events };
}

export const messagesAdapter = {
  build: buildMessagesBody, start, fold,
  headers: (key) => ({ "anthropic-version": "2023-06-01", ...(key && { "x-api-key": key }) }),
  report(state, event) {
    if (event.type === "message_start" && event.message?.usage) return usage(event.message.usage, false);
    if (event.type === "message_delta" && event.usage) {
      return usage({ ...state.input, ...event.usage, output_tokens: event.usage.output_tokens }, true);
    }
  },
  assemble: (state) => ({
    role: "assistant", content: state.text || null, ...(state.calls.length && { tool_calls: state.calls }),
  }),
};
