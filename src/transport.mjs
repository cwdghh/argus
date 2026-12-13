/** One SSE connection lifecycle across providers. No tool execution or session state. */
import { randomUUID } from "node:crypto";
import { decodeSseChunk, ssePayload } from "./sse.mjs";

const DEFAULT_REQUEST_TIMEOUT_MS = 600_000;
const DEFAULT_STREAM_IDLE_TIMEOUT_MS = 300_000;
const DEFAULT_QUOTA_RETRY_DELAY_MS = 10_000;

const EXHAUSTED_MARKER = /^LLM request failed \(\d+\):/;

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
export async function* streamSse(options) {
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
