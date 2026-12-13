/**
 * OpenAI Responses API protocol: request translation and stream folding, as
 * pure functions.
 *
 * The network layer (src/transport.mjs) owns fetch, retries, and timeouts; this
 * module owns only the wire shapes. Requests are stateless by construction:
 * `store: false`, and every step replays the full recorded input — including
 * the reasoning items an earlier step returned (with their encrypted
 * content), which the API requires when a reasoning model uses tools.
 *
 * Argus uses this protocol for GPT-6.3 Astra so the tool loop can retain
 * reasoning across calls. See GAPS.md §6 for Chat Completions limitations.
 */

import { isAstraResponses } from "./astra.mjs";
import { astraCache } from "./response-cache.mjs";

/**
 * Translate argus's provider-neutral message history into Responses input
 * items. Assistant replies recorded on this protocol carry `response_items`
 * (reasoning + function_call + message items) and are replayed verbatim;
 * assistant replies recorded on Chat Completions fall back to a plain text
 * item plus translated function_call items.
 */
export function messagesToInput(messages) {
  const input = [];
  for (const message of messages) {
    if (message.role === "user") {
      input.push({ role: "user", content: textOf(message.content) });
    } else if (message.role === "assistant") {
      if (Array.isArray(message.response_items) && message.response_items.length > 0) {
        input.push(...message.response_items);
        continue;
      }
      if (message.content) input.push({ role: "assistant", content: textOf(message.content) });
      for (const call of message.tool_calls ?? []) {
        input.push({
          type: "function_call",
          call_id: call.id,
          name: call.function?.name ?? "",
          arguments: call.function?.arguments ?? "",
        });
      }
    } else if (message.role === "tool") {
      input.push({ type: "function_call_output", call_id: message.tool_call_id, output: textOf(message.content) });
    }
  }
  return input;
}

function textOf(content) {
  if (typeof content === "string") return content;
  if (content == null) return "";
  return JSON.stringify(content);
}

/** Build the Responses request body for one model step. */
export function buildResponsesBody(config) {
  const { model, systemPrompt, messages, tools, reasoningEffort, stepNotice } = config;
  const input = messagesToInput(messages);
  let instructions = systemPrompt;
  let cache;
  if (isAstraResponses(config)) {
    // Astra renders instructions after input. Keep the stable developer
    // message in the reusable prefix and only the countdown outside it.
    if (systemPrompt) input.unshift({ role: "developer", content: systemPrompt });
    instructions = stepNotice;
    cache = astraCache(input, config);
  }
  return {
    model,
    ...cache,
    ...(instructions != null ? { instructions } : {}),
    input,
    tools: tools.map((tool) => ({
      type: "function",
      name: tool.name,
      description: tool.description,
      parameters: tool.parameters,
      // Chat Completions functions are non-strict by default; keep that
      // behavior identical here instead of letting Responses try strict mode.
      strict: false,
    })),
    tool_choice: "auto",
    // Ask for one call; agent.mjs executes provider batches sequentially.
    parallel_tool_calls: false,
    // Self-contained sessions: never persist conversation state server-side.
    store: false,
    stream: true,
    ...(reasoningEffort ? { reasoning: { effort: reasoningEffort, summary: "auto" } } : {}),
  };
}

/** The initial state for a Responses stream. */
export function createResponsesStreamState() {
  return { content: "", finishReason: null, usage: null, items: [], doneItems: new Map() };
}

/**
 * Fold one parsed Responses SSE event into the streaming state.
 *
 * Keep completed output items for providers that omit the output array.
 * The final list owns both the executed calls and subsequent replay.
 * `response.completed` (or `response.incomplete`) carries the authoritative
 * output items and usage; `response.failed` and `error` events throw.
 *
 * @returns {{ state: object, events: Array, usageReport: object|null }}
 */
export function foldResponsesEvent(state, event) {
  const events = [];
  let { content, finishReason, usage, items, doneItems } = state;
  let usageReport = null;
  let refusal = state.refusal;

  switch (event.type) {
    case "response.refusal.delta":
      refusal = true;
      // Refusal text is visible, but cannot authorize tools.
    case "response.output_text.delta":
      if (event.delta) {
        content += event.delta;
        events.push({ type: "text_delta", delta: event.delta });
      }
      break;
    case "response.reasoning_summary_text.delta":
    case "response.reasoning_text.delta":
      if (event.delta) events.push({ type: "thinking_delta", delta: event.delta });
      break;
    case "response.output_item.done":
      if (event.item) {
        doneItems = new Map(doneItems);
        doneItems.set(event.output_index ?? doneItems.size, event.item);
      }
      break;
    case "response.completed":
    case "response.incomplete": {
      const response = event.response ?? {};
      const incomplete = event.type === "response.incomplete" || response.status === "incomplete";
      if (!incomplete && response.status && response.status !== "completed") {
        throw new Error("LLM response did not complete");
      }
      // The terminal output is also what the next request replays. Execute
      // calls from this same list, never an abandoned draft seen in a delta.
      items = Array.isArray(response.output) ? response.output : orderedItems(doneItems);
      const calls = items.filter((item) => item?.type === "function_call");
      if (!incomplete && calls.some((item) => item.status && item.status !== "completed")) {
        throw new Error("LLM response contained an unfinished tool call");
      }
      const finalText = outputText(items);
      refusal ||= items.some((item) => item?.type === "message" &&
        item.content?.some((part) => part?.type === "refusal"));
      if (finalText && !finalText.startsWith(content)) {
        throw Object.assign(new Error("Responses final text differs from the stream"), { nonRetryable: true });
      }
      if (finalText.length > content.length) {
        events.push({ type: "text_delta", delta: finalText.slice(content.length) });
        content = finalText;
      }
      if (response.usage) {
        usage = toChatUsage(response.usage);
        usageReport = usage;
      }
      finishReason = incomplete ? "length" : calls.length ? "tool_calls" : "stop";
      break;
    }
    case "response.failed": {
      const error = event.response?.error ?? {};
      throw new Error(`LLM response failed: ${error.message ?? error.code ?? "unknown error"}`);
    }
    case "error":
      throw new Error(`LLM stream error: ${event.message ?? event.code ?? "unknown error"}`);
    default:
      break; // created/in_progress/queued/content-part/bookkeeping events
  }

  return { state: { content, finishReason, usage, items, doneItems, refusal }, events, usageReport };
}

/**
 * Assemble the provider-neutral assistant message. `response_items` keeps the
 * raw output items (reasoning, function calls, messages) so later requests can
 * replay them; Chat mode strips this local metadata from the wire.
 */
export function assembleResponsesMessage(state) {
  const { items } = state;
  const message = { role: "assistant", content: state.content || null };
  const calls = items.filter((item) => item?.type === "function_call");
  if (calls.length) {
    message.tool_calls = calls.map((call) => ({
      id: call.call_id ?? call.id,
      type: "function",
      function: { name: call.name, arguments: call.arguments },
    }));
  }
  if (items.length > 0) message.response_items = items;
  return message;
}

function orderedItems(items) {
  return [...items.entries()].sort(([a], [b]) => a - b).map(([, item]) => item);
}

function outputText(items) {
  const parts = [];
  for (const item of items) {
    if (item?.type !== "message") continue;
    for (const part of item.content ?? []) {
      if (part?.type === "output_text" && part.text) parts.push(part.text);
      if (part?.type === "refusal" && part.refusal) parts.push(part.refusal);
    }
  }
  return parts.join("");
}

/** Map Responses usage onto the Chat-shaped counts the agent already folds. */
export function toChatUsage(usage) {
  if (!usage) return null;
  return {
    prompt_tokens: usage.input_tokens,
    completion_tokens: usage.output_tokens,
    total_tokens: usage.total_tokens,
    prompt_tokens_details: {
      cached_tokens: usage.input_tokens_details?.cached_tokens,
      cache_creation_input_tokens: usage.input_tokens_details?.cache_write_tokens,
    },
    completion_tokens_details: {
      reasoning_tokens: usage.output_tokens_details?.reasoning_tokens,
    },
  };
}
