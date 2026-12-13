/** Select a wire adapter, account for each request and validate completed replies. */
import { streamSse } from "./transport.mjs";
import { routes } from "./endpoints.mjs";
import { messagesAdapter } from "./messages.mjs";

import {
  assembleChatMessage,
  createChatStreamState,
  foldChatDelta,
} from "./sse.mjs";
import {
  assembleResponsesMessage,
  buildResponsesBody,
  createResponsesStreamState,
  foldResponsesEvent,
  toChatUsage,
} from "./responses.mjs";

// Units of the messages array that may carry a cache marker (Aliyun docs:
// system, user, assistant, and tool messages; tool *definitions* cannot be
// marked, they ride along inside the system message's cache block).
const CACHEABLE_ROLES = new Set(["system", "user", "assistant", "tool"]);

/**
 * Build the chat-completions request body.
 *
 * When `contextCache` is enabled, two `cache_control` markers are added
 * (DashScope explicit cache, max four per request):
 *
 *   1. On the system message (covers the system prompt AND the tool schemas,
 *      which DashScope folds into the system message for cache accounting —
 *      the most stable prefix across *every* request).
 *   2. On the newest message (a rolling marker: each request caches everything
 *      up to the end, so the next request of a multi-turn session or a
 *      multi-step tool-calling loop re-reads it instead of reprocessing it).
 *
 * Remember to put shared content at the front: a cache hit is a *prefix* hit,
 * and marker lookback is limited to 20 content blocks. Markers require
 * content-block message shapes, so only the marked message is rewritten to an
 * array; everything else keeps the plain string form.
 */
export function buildBody({ model, apiStyle, systemPrompt, messages, tools, contextCache, reasoningEffort, stepNotice }) {
  const system = contextCache
    ? { role: "system", content: [{ type: "text", text: systemPrompt, cache_control: { type: "ephemeral" } }] }
    : { role: "system", content: systemPrompt };
  // Local outcome metadata and Responses replay items stay in the transcript
  // but are not Chat Completions fields accepted by compatible providers.
  const projectedMessages = messages.map(({ partial, truncated, response_items, ...wire }) => wire);
  const bodyMessages = contextCache ? markNewestMessage(projectedMessages) : projectedMessages;
  // Keep transient guidance beyond the last marked block, including when
  // the last actual input is a JSON tool result.
  if (stepNotice) bodyMessages.push({ role: "user", content: "[Argus runtime] " + stepNotice });
  return {
    model,
    messages: [system, ...bodyMessages],
    tools: tools.map((t) => ({
      type: "function",
      function: {
        name: t.name,
        description: t.description,
        parameters: t.parameters,
      },
    })),
    stream: true,
    ...(apiStyle !== "chat-minimal" && {
      tool_choice: "auto", parallel_tool_calls: false, stream_options: { include_usage: true },
    }),
    ...(reasoningEffort ? { reasoning_effort: reasoningEffort } : {}),
  };
}

/** Rewrite only the newest message so it carries a rolling cache marker. */
function markNewestMessage(messages) {
  if (messages.length === 0) return messages;
  const copy = messages.slice();
  const last = copy.length - 1;
  const message = copy[last];
  if (!CACHEABLE_ROLES.has(message.role)) return copy;
  const content = message.content;
  if (content == null) return copy; // e.g. assistant message with tool_calls
  if (Array.isArray(content)) {
    const tail = content[content.length - 1];
    if (!tail || typeof tail !== "object" || tail.type !== "text") return copy;
    const next = content.slice();
    next[next.length - 1] = { ...tail, cache_control: { type: "ephemeral" } };
    copy[last] = { ...message, content: next };
    return copy;
  }
  copy[last] = {
    ...message,
    content: [{ type: "text", text: String(content), cache_control: { type: "ephemeral" } }],
  };
  return copy;
}

const bearer = (key) => key ? { authorization: `Bearer ${key}` } : {};
const chat = {
  build: buildBody, start: createChatStreamState, fold: foldChatDelta, assemble: assembleChatMessage,
  headers: bearer, report: (_, event) => event.usage, lateUsage: true,
};
const responses = {
  build: buildResponsesBody, start: createResponsesStreamState, fold: foldResponsesEvent,
  assemble: assembleResponsesMessage, headers: bearer, report: (_, event) => toChatUsage(event.response?.usage),
};
const protocols = { chat, "chat-minimal": chat, responses, messages: messagesAdapter };

function protocol({ apiStyle = "chat" }) {
  if (!Object.hasOwn(protocols, apiStyle)) throw new Error("Unsupported ARGUS_API_STYLE");
  return protocols[apiStyle];
}

export function buildRequestBody(config, messages, tools) {
  return protocol(config).build({ ...config, messages, tools });
}

/** Consume only a measured request body. Retries reuse the same string. */
export async function* streamModel(config, body, { signal, onEvent }) {
  const adapter = protocol(config);
  let state = adapter.start();
  let attemptId = null;
  let aborted = false;
  let sentinel = false;
  const path = routes[config.apiStyle ?? "chat"];
  const auth = adapter.headers(config.apiKey);
  for await (const item of streamSse({ ...config, path, auth, body, signal, onEvent })) {
    if (item.kind === "aborted") { aborted = true; break; }
    if (item.kind === "sentinel") { sentinel = true; break; }
    attemptId = item.attemptId;
    // Preserve usage even when this very frame fails protocol validation.
    const report = adapter.report(state, item.json);
    if (report) yield {
      type: "usage_report", attemptId, usage: report,
      serviceTier: item.json.response?.service_tier, responseModel: item.json.response?.model,
    };
    const failure = item.json.type === "response.failed" ? item.json.response?.error
      : item.json.type === "error" ? item.json : item.json.error;
    if (failure?.code === "context_length_exceeded") {
      const error = new Error("Model context length exceeded");
      error.contextExceeded = true;
      throw error;
    }
    const folded = adapter.fold(state, item.json);
    state = folded.state;
    if (report) state.usage = report;
    yield* folded.events;
    // Chat can send a final usage chunk after finish_reason.
    if (!adapter.lateUsage && state.finishReason) break;
  }
  if (!aborted && !state.finishReason && !(adapter.lateUsage && sentinel)) {
    throw new Error("LLM stream ended without a completion marker");
  }
  const message = adapter.assemble(state);
  if (!aborted) validateReply(message, state);
  yield {
    type: "done", attemptId, aborted, finishReason: state.finishReason,
    usage: state.usage, message,
  };
}

// Reject an ambiguous batch before the first side effect. Every published
// result must be addressable by one ID within this reply, including on replay.
function validateReply(message, { finishReason, refusal }) {
  const calls = message.tool_calls ?? [];
  let problem;
  if (refusal) problem = "The provider refused the request";
  else if (finishReason !== "length" && (finishReason === "tool_calls") !== (calls.length > 0)) {
    problem = "Tool calls and completion reason disagree";
  } else if (calls.some(({ id }) => typeof id !== "string" || !id.trim()) ||
      new Set(calls.map((call) => call.id)).size !== calls.length) {
    problem = "Missing or duplicate tool call ID";
  }
  if (problem) throw Object.assign(new Error(problem), { nonRetryable: true });
}
