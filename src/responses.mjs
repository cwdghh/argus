/**
 * OpenAI Responses API protocol: request translation and stream folding, as
 * pure functions.
 *
 * The network layer (src/llm.mjs) owns fetch, retries, and timeouts; this
 * module owns only the wire shapes. Requests are stateless by construction:
 * `store: false`, and every step replays the full recorded input — including
 * the reasoning items an earlier step returned (with their encrypted
 * content), which the API requires when a reasoning model uses tools.
 *
 * Newer OpenAI reasoning models (GPT-5.5, GPT-5.6 Sol, GPT-6.2 Sol) reject
 * function tools on Chat Completions unless reasoning is disabled, so this
 * protocol is what makes them usable with argus's tool loop at a chosen
 * reasoning effort. See GAPS.md §6.
 */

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
    // System text rides in the top-level `instructions`, not in the input.
  }
  return input;
}

function textOf(content) {
  if (typeof content === "string") return content;
  if (content == null) return "";
  return JSON.stringify(content);
}

/** Build the Responses request body for one model step. */
export function buildResponsesBody({ model, systemPrompt, messages, tools, reasoningEffort }) {
  return {
    model,
    instructions: systemPrompt,
    input: messagesToInput(messages),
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
  return { content: "", finishReason: null, usage: null, toolCalls: new Map(), items: [], doneItems: new Map() };
}

/**
 * Fold one parsed Responses SSE event into the streaming state.
 *
 * Tool calls stream as an added function_call item followed by argument
 * deltas; they are aggregated here and emitted assembled in the done message.
 * `response.completed` (or `response.incomplete`) carries the authoritative
 * output items and usage; `response.failed` and `error` events throw.
 *
 * @returns {{ state: object, events: Array, usageReport: object|null }}
 */
export function foldResponsesEvent(state, event) {
  const events = [];
  let { content, finishReason, usage, toolCalls, items, doneItems } = state;
  let usageReport = null;

  switch (event.type) {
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
    case "response.output_item.added":
      if (event.item?.type === "function_call") {
        toolCalls = updateCall(toolCalls, event.output_index, (cur) => ({
          id: event.item.call_id ?? event.item.id ?? cur.id,
          name: event.item.name ?? cur.name,
          arguments: event.item.arguments || cur.arguments,
        }));
      }
      break;
    case "response.function_call_arguments.delta":
      toolCalls = updateCall(toolCalls, event.output_index, (cur) => ({
        ...cur,
        arguments: cur.arguments + (event.delta ?? ""),
      }));
      break;
    case "response.function_call_arguments.done":
      toolCalls = updateCall(toolCalls, event.output_index, (cur) => ({
        ...cur,
        arguments: typeof event.arguments === "string" ? event.arguments : cur.arguments,
      }));
      break;
    case "response.output_item.done":
      if (event.item) {
        doneItems = new Map(doneItems);
        doneItems.set(event.output_index ?? doneItems.size, event.item);
        if (event.item.type === "function_call") {
          toolCalls = updateCall(toolCalls, event.output_index, (cur) => ({
            id: event.item.call_id ?? event.item.id ?? cur.id,
            name: event.item.name ?? cur.name,
            arguments: typeof event.item.arguments === "string" ? event.item.arguments : cur.arguments,
          }));
        }
      }
      break;
    case "response.completed":
    case "response.incomplete": {
      const response = event.response ?? {};
      if (Array.isArray(response.output) && response.output.length > 0) items = response.output;
      if (response.usage) {
        usage = toChatUsage(response.usage);
        usageReport = usage;
      }
      if (response.status === "incomplete") finishReason = "length";
      else finishReason = items.some((item) => item?.type === "function_call") ? "tool_calls" : "stop";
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

  return { state: { content, finishReason, usage, toolCalls, items, doneItems }, events, usageReport };
}

function updateCall(toolCalls, index, update) {
  const key = index ?? 0;
  const next = new Map(toolCalls);
  next.set(key, update(toolCalls.get(key) ?? { id: "", name: "", arguments: "" }));
  return next;
}

/**
 * Assemble the provider-neutral assistant message. `response_items` keeps the
 * raw output items (reasoning, function calls, messages) so later requests can
 * replay them; Chat mode strips this local metadata from the wire.
 */
export function assembleResponsesMessage(state) {
  const items =
    state.items.length > 0
      ? state.items
      : [...state.doneItems.entries()].sort(([a], [b]) => a - b).map(([, item]) => item);
  const content = state.content || outputText(items);
  const message = { role: "assistant", content: content || null };
  if (state.toolCalls.size > 0) {
    message.tool_calls = [...state.toolCalls.entries()]
      .sort(([a], [b]) => a - b)
      .map(([, call]) => ({
        id: call.id,
        type: "function",
        function: { name: call.name, arguments: call.arguments },
      }));
  }
  if (items.length > 0) message.response_items = items;
  return message;
}

function outputText(items) {
  const parts = [];
  for (const item of items) {
    if (item?.type !== "message") continue;
    for (const part of item.content ?? []) {
      if (part?.type === "output_text" && part.text) parts.push(part.text);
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
