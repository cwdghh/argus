import { isAstraResponses } from "../astra.mjs";
import { abortableDelay } from "../transport.mjs";
import { buildRequestBody, streamModel } from "../llm.mjs";

function countdown(remaining) {
  return remaining === 1
    ? "Final model step. No more tools can run. Report completed and outstanding work accurately."
    : `${remaining} model steps left in this turn including this one. Reserve the last for the answer and leave time for requested checks.`;
}

/** Other providers may require a fixed system message. Only annotate a wire copy. */
function withStepNotice(messages, note, maxToolChars) {
  const last = messages.at(-1);
  if (last?.role === "tool") {
    const result = JSON.parse(last.content);
    const content = JSON.stringify({ ...result, argusStepNotice: note });
    if (content.length > maxToolChars) return messages;
    return [...messages.slice(0, -1), { ...last, content }];
  }
  // The initial prompt or a steering message can also start a short window.
  if (last?.role !== "user" || typeof last.content !== "string") return messages;
  return [...messages.slice(0, -1), { ...last, content: last.content + "\n\n[Argus runtime] " + note }];
}

/** Measure the exact body we send. An optional hint may never block a request. */
export function stepBody(config, messages, tools, { remaining, oneShot, maxToolChars, maxRequestChars }) {
  const astra = isAstraResponses(config);
  const wire = astra && oneShot && remaining === 1 ? { ...config, finalOneShot: true } : config;
  const encode = (settings, input = messages) => JSON.stringify(buildRequestBody(settings, input, tools));
  const note = remaining <= 6 ? countdown(remaining) : null;
  const separated = astra || (config.contextCache && config.apiStyle !== "responses");
  const serialize = (settings) => {
    if (!note) return encode(settings);
    const body = separated
      ? encode({ ...settings, stepNotice: note })
      : encode(settings, withStepNotice(messages, note, maxToolChars));
    return body.length <= maxRequestChars ? body : encode(settings);
  };
  const body = serialize(wire);
  // Optional markers must never force compaction or reject a fitting prompt.
  // An explicit opt-out, in contrast, must never be silently dropped.
  if (astra && body.length > maxRequestChars && (config.astraCache ?? "auto") === "auto") {
    return serialize({ ...config, astraCache: "implicit" });
  }
  return body;
}

/**
 * One model step, retried at the loop level when the stream died before any
 * visible text arrived (a disconnect ahead of the first token, or a body that
 * produced nothing). Once a text/thinking delta has been forwarded the step is
 * not retried — re-streaming would duplicate the visible text in the
 * transcript — and it fails as it always has. The in-request `request()`
 * retries inside llm.mjs already cover the initial POST; this wraps the whole
 * step on top of that for mid-body failures.
 */
export async function runModelStep(config, body, { onEvent, signal, stepRetries }) {
  for (let attempt = 0; ; attempt++) {
    let sawContent = false;
    const forward = (ev) => {
      if (ev.type === "text_delta" || ev.type === "thinking_delta") sawContent = true;
      try {
        onEvent(ev);
      } catch (err) {
        err.eventCallbackError = true;
        throw err;
      }
    };
    try {
      return {
        ...(await streamAssistant(config, body, forward, signal)),
        sawContent,
      };
    } catch (err) {
      // Only a pristine failure may be retried: a user abort, a step that
      // already streamed visible text, or a request that *already* exhausted
      // its in-`request()` retry budget (`LLM request …` errors) all fail the
      // step — re-running those would duplicate text or multiply the retries.
      if (err.nonRetryable || err.contextExceeded || err.eventCallbackError || signal?.aborted || sawContent || err?.message?.startsWith("LLM request ") || attempt >= stepRetries) throw err;
      const delayMs = 250 * 2 ** attempt;
      onEvent({ type: "retrying", reason: "step", attempt: attempt + 1, budget: stepRetries, delayMs });
      await abortableDelay(delayMs, signal);
    }
  }
}

/**
 * Stream one assistant reply from the model, emitting text deltas as they
 * arrive and returning the fully-assembled assistant message. `body` is the
 * prebuilt request body passed down so measurement and send share one object.
 */
async function streamAssistant(config, body, onEvent, signal) {
  onEvent({ type: "assistant_start" });
  const stream = streamModel(config, body, { signal, onEvent });
  let message = null;
  let finishReason = null;
  let aborted = false;
  let partialText = "";
  let partialReasoning = "";
  try {
    for await (const ev of stream) {
      if (ev.type === "text_delta") {
        partialText += ev.delta;
        onEvent({ type: "text_delta", delta: ev.delta });
      } else if (ev.type === "thinking_delta") {
        partialReasoning += ev.delta;
        onEvent({ type: "thinking_delta", delta: ev.delta });
      } else if (ev.type === "usage_report") {
        onEvent({ ...ev, type: "request_usage" });
      } else if (ev.type === "done") {
        message = ev.message;
        finishReason = ev.finishReason;
        aborted = ev.aborted === true;
      }
    }
  } catch (err) {
    err.partial = { text: partialText, reasoning: partialReasoning };
    if (!err.eventCallbackError) err.operational = true;
    throw err;
  }
  if (!message) {
    const err = new Error("model returned no message");
    err.operational = true;
    err.partial = { text: partialText, reasoning: partialReasoning };
    throw err;
  }
  if (finishReason !== "length" && !message.content && !(message.tool_calls?.length > 0) && !aborted && !signal?.aborted) {
    const err = new Error("model returned an empty response");
    err.operational = true;
    err.partial = { text: partialText, reasoning: partialReasoning };
    throw err;
  }
  onEvent({ type: "assistant_stop" });
  return { message, finishReason, aborted, partial: { text: partialText, reasoning: partialReasoning } };
}
