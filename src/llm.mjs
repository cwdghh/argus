/**
 * Streaming model clients share one network lifecycle. Adapters translate
 * measured requests, usage reports, content deltas and terminal messages.
 * The SSE pump owns fetch, retries, timeouts, framing and cancellation.
 *
 * This is intentionally minimal, but it is the only place that talks to the
 * network, and all turns stream so token usage can be captured.
 *
 * Two DashScope-specific extensions live here, both opt-in via config:
 *   - Explicit context cache (`contextCache`): stamps `cache_control` markers
 *     on the system message and the newest message so the backend creates and
 *     re-reads 5-minute cache blocks (see buildBody). Chat Completions only.
 *   - Quota retries (`quotaRetries`/`quotaRetryDelayMs`): HTTP 429 errors with
 *     code `insufficientquota` get their own, longer backoff because a quota
 *     reset is slower than a rate-limit burst. Applies to both protocols.
 */
// Timeout defaults (also the .env.example template). Reasoning models can
// spend a long time "thinking" before the first byte or between chunks, so
// both are generous; mirror the values in src/config.mjs.
import { randomUUID } from "node:crypto";

const DEFAULT_REQUEST_TIMEOUT_MS = 600_000;
const DEFAULT_STREAM_IDLE_TIMEOUT_MS = 300_000;
const DEFAULT_QUOTA_RETRY_DELAY_MS = 10_000;

import { routes } from "./endpoints.mjs";
import { messagesAdapter } from "./messages.mjs";

// Units of the messages array that may carry a cache marker (Aliyun docs:
// system, user, assistant, and tool messages; tool *definitions* cannot be
// marked, they ride along inside the system message's cache block).
const CACHEABLE_ROLES = new Set(["system", "user", "assistant", "tool"]);
const EXHAUSTED_MARKER = /^LLM request failed \(\d+\):/;

import {
  assembleChatMessage,
  createChatStreamState,
  decodeSseChunk,
  foldChatDelta,
  ssePayload,
} from "./sse.mjs";
import {
  assembleResponsesMessage,
  buildResponsesBody,
  createResponsesStreamState,
  foldResponsesEvent,
  toChatUsage,
} from "./responses.mjs";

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
export function buildBody({ model, apiStyle, systemPrompt, messages, tools, contextCache, reasoningEffort }) {
  const system = contextCache
    ? { role: "system", content: [{ type: "text", text: systemPrompt, cache_control: { type: "ephemeral" } }] }
    : { role: "system", content: systemPrompt };
  // Local outcome metadata and Responses replay items stay in the transcript
  // but are not Chat Completions fields accepted by compatible providers.
  const projectedMessages = messages.map(({ partial, truncated, response_items, ...wire }) => wire);
  const bodyMessages = contextCache ? markNewestMessage(projectedMessages) : projectedMessages;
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

/** Pull the machine-readable error code out of a DashScope/OpenAI error body. */
function errorCode(responseText) {
  if (!responseText) return null;
  try {
    return JSON.parse(responseText)?.error?.code ?? null;
  } catch {
    return null;
  }
}

function requestError(res, responseText) {
  const error = new Error(`LLM request failed (${res.status}): ${responseText.slice(0, 500)}`);
  if ([400, 413, 422].includes(res.status) && errorCode(responseText) === "context_length_exceeded") {
    error.contextExceeded = true;
  }
  return error;
}

async function request({ baseUrl, path, auth, model, body, signal, requestTimeoutMs, maxRetries, quotaRetries, quotaRetryDelayMs, onEvent }) {
  const timeoutMs = requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
  const genericBudget = maxRetries ?? 0;
  const quotaBudget = quotaRetries ?? 0;
  const quotaDelayMs = quotaRetryDelayMs ?? DEFAULT_QUOTA_RETRY_DELAY_MS;
  const url = `${baseUrl.replace(/\/+$/, "")}${path}`;

  for (let generic = 0, quota = 0; ; ) {
    const attemptId = randomUUID();
    onEvent?.({ type: "request_attempt", attemptId, model });
    const timeoutSignal = AbortSignal.timeout(timeoutMs);
    const requestSignal = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;
    let backoffMs;
    let retryKind;
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json", ...auth },
        redirect: "manual",
        body,
        signal: requestSignal,
      });
      if (res.ok) return { response: res, timeoutSignal, attemptId };

      const responseText = await res.text();
      // A 429 can mean "slow down" (rate limit) or "you are out of money"
      // (insufficient quota). Only the latter gets the longer quota backoff —
      // repeat users of a resetting quota often just need a longer wait than
      // the generic 250ms-doubling schedule would ever give them.
      const isQuota = res.status === 429 && errorCode(responseText) === "insufficientquota";
      if (isQuota) {
        if (quota >= quotaBudget) throw requestError(res, responseText);
        retryKind = "quota";
        quota++;
        backoffMs = quotaDelayMs * 2 ** (quota - 1);
      } else {
        const retryable = res.status === 408 || res.status === 429 || res.status >= 500;
        if (!retryable || generic >= genericBudget) throw requestError(res, responseText);
        retryKind = "retry";
        generic++;
        backoffMs = 250 * 2 ** (generic - 1);
      }
    } catch (err) {
      if (err.eventCallbackError) throw err;
      if (signal?.aborted) throw err;
      if (timeoutSignal.aborted) {
        if (generic >= genericBudget) throw new Error(`LLM request timed out after ${timeoutMs}ms`);
        generic++;
        retryKind = "retry";
        backoffMs = 250 * 2 ** (generic - 1);
      } else if (EXHAUSTED_MARKER.test(err.message)) {
        // Both budgets spent: the error was already wrapped with its status.
        throw err;
      } else if (generic >= genericBudget) {
        throw err;
      } else {
        generic++;
        retryKind = "retry";
        backoffMs = 250 * 2 ** (generic - 1);
      }
    }

    onEvent?.({
      type: "retrying",
      reason: retryKind,
      attempt: retryKind === "quota" ? quota : generic,
      budget: retryKind === "quota" ? quotaBudget : genericBudget,
      delayMs: backoffMs,
    });
    await abortableDelay(backoffMs, signal);
  }
}

export function abortableDelay(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

/**
 * Race a reader.read() against an idle timeout. Returns `{ done, value }` on
 * success or throws if the idle timeout fires first (without aborting the
 * user's cancellation signal).
 *
 * When the race is lost the reader is cancelled so the underlying connection is
 * torn down; otherwise the pending read() would leak the open body for as long
 * as the server keeps the stream alive.
 */
async function readWithIdleTimeout(reader, idleTimeoutMs, signal) {
  if (idleTimeoutMs == null || idleTimeoutMs <= 0) {
    return reader.read();
  }
  const idleSignal = AbortSignal.timeout(idleTimeoutMs);
  const combined = signal ? AbortSignal.any([signal, idleSignal]) : idleSignal;

  // Race the read against the idle timeout.
  return new Promise((resolve, reject) => {
    let settled = false;
    const cleanup = () => {
      combined.removeEventListener("abort", onAbort);
    };
    const settle = (fn, val) => {
      if (settled) return;
      settled = true;
      cleanup();
      fn(val);
    };

    const onAbort = () => {
      if (settled) return;
      // Settle the race BEFORE tearing down: cancel() resolves the pending
      // read() as {done:true}, which would swallow the error below if it
      // settled first.
      settled = true;
      cleanup();
      if (signal?.aborted) {
        reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
      } else {
        // Idle timeout fired.
        reject(new Error(`LLM stream idle timeout after ${idleTimeoutMs}ms`));
      }
      // Cancel the pending read so the underlying connection is torn down
      // instead of staying open for however long the server holds the stream.
      reader.cancel().catch(() => {
        // the request may already be gone; nothing left to tear down
      });
    };
    combined.addEventListener("abort", onAbort, { once: true });

    reader.read().then(
      (result) => settle(resolve, result),
      (err) => settle(reject, err)
    );
  });
}

/** A socket close does not by itself complete a model response. */
async function* streamSse(options) {
  const { signal, streamIdleTimeoutMs = DEFAULT_STREAM_IDLE_TIMEOUT_MS } = options;
  let timeoutSignal;
  let reader;
  try {
    const requested = await request(options);
    timeoutSignal = requested.timeoutSignal;
    reader = requested.response.body.getReader();
    const decoder = new TextDecoder("utf-8", { fatal: true });
    let buffer = "";
    while (true) {
      const { done, value } = await readWithIdleTimeout(reader, streamIdleTimeoutMs, signal);
      if (done) {
        if (buffer.trim()) throw new Error("LLM stream closed in a partial frame");
        return;
      }
      const { lines, rest } = decodeSseChunk(buffer, decoder.decode(value, { stream: true }));
      buffer = rest;
      for (const line of lines) {
        const data = ssePayload(line);
        if (!data) continue;
        if (data === "[DONE]") {
          yield { kind: "sentinel" };
          return;
        }
        let json;
        try { json = JSON.parse(data); }
        catch { throw new Error("LLM stream contained malformed JSON"); }
        yield { kind: "json", json, attemptId: requested.attemptId };
      }
    }
  } catch (err) {
    if (err.eventCallbackError) throw err;
    if (timeoutSignal?.aborted && !signal?.aborted) {
      throw new Error(`LLM request timed out after ${options.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS}ms`);
    }
    if (!signal?.aborted && err?.name !== "AbortError") throw err;
    yield { kind: "aborted" };
  } finally {
    // A provider can leave the socket open after its terminal event.
    if (reader) {
      await reader.cancel().catch(() => {});
      reader.releaseLock();
    }
  }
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
  yield {
    type: "done", attemptId, aborted, finishReason: state.finishReason,
    usage: state.usage, message: adapter.assemble(state),
  };
}
