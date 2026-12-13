/** Explicit wire routes. No probing or automatic cross-provider fallback. */
import { ASTRA_MODEL, OPENAI_URL } from "./astra.mjs";

const DASHSCOPE_URL = "https://dashscope.aliyuncs.com/compatible-mode/v1";
export const routes = Object.freeze({
  chat: "/chat/completions",
  "chat-minimal": "/chat/completions",
  responses: "/responses",
  messages: "/messages",
});

export function endpointConfig(env) {
  // Preserve the destination of a legacy key-only install.
  const fallback = env.ARGUS_API_KEY ? DASHSCOPE_URL : OPENAI_URL;
  const base = (env.ARGUS_BASE_URL ?? fallback).trim().replace(/\/+$/, "");
  let url;
  try { url = new URL(base); } catch { /* Report with other errors at validation. */ }
  const openAI = url?.origin === "https://api.openai.com";
  const anthropic = url?.origin === "https://api.anthropic.com";
  const explicit = env.ARGUS_API_STYLE?.trim().toLowerCase();
  const suffix = Object.keys(routes).find((style) => url?.pathname.endsWith(routes[style]));
  const model = env.ARGUS_MODEL ?? (anthropic || (explicit || suffix) === "messages" ? ""
    : openAI ? ASTRA_MODEL : "deepseek-v4-flash-0731");
  const apiStyle = explicit || suffix || (anthropic ? "messages" : model === ASTRA_MODEL ? "responses" : "chat");
  const baseUrl = suffix && routes[suffix] === routes[apiStyle] && base.endsWith(routes[suffix])
    ? base.slice(0, -routes[suffix].length) : base;
  const officialKey = openAI ? env.OPENAI_API_KEY : anthropic ? env.ANTHROPIC_API_KEY : "";
  // An SDK address is not an Argus credential destination. A conflicting
  // value must not silently send the prompt to the fallback host either.
  const sdkBase = env.OPENAI_BASE_URL?.trim().replace(/\/+$/, "");
  const baseConflict = env.ARGUS_BASE_URL == null && !!sdkBase && sdkBase !== base;
  return { baseUrl, model, apiStyle, apiKey: env.ARGUS_API_KEY ?? officialKey ?? "", baseConflict };
}

export function validateEndpoint({ baseUrl, apiStyle = "chat", apiKey, model, reasoningEffort, baseConflict }) {
  if (baseConflict) throw new Error("OPENAI_BASE_URL differs from the default. Set ARGUS_BASE_URL explicitly before connecting.");
  if (!Object.hasOwn(routes, apiStyle)) {
    throw new Error("ARGUS_API_STYLE must be chat, chat-minimal, responses or messages");
  }
  let url;
  try { url = new URL(baseUrl); }
  catch { throw new Error("ARGUS_BASE_URL is not a valid URL"); }
  if (!/^https?:$/.test(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new Error("ARGUS_BASE_URL must use http or https without credentials, query or fragment");
  }
  if (Object.values(routes).some((route) => url.pathname.endsWith(route))) {
    throw new Error("ARGUS_BASE_URL route conflicts with ARGUS_API_STYLE. Use the API base ending in /v1.");
  }
  if (!String(model ?? "").trim()) throw new Error("ARGUS_MODEL must not be empty");
  const missingKey = !apiKey || apiKey === "sk-your-key-here";
  if (["api.openai.com", "api.anthropic.com"].includes(url.hostname) && url.protocol !== "https:") {
    throw new Error("Use HTTPS for official API endpoints");
  }
  if (url.hostname === "api.anthropic.com") {
    if (apiStyle !== "messages") throw new Error("Use ARGUS_API_STYLE=messages with the Anthropic endpoint");
    if (missingKey) throw new Error("Set ANTHROPIC_API_KEY or ARGUS_API_KEY for the Anthropic endpoint");
  }
  if (url.hostname === "api.openai.com") {
    if (apiStyle === "messages") throw new Error("Set ARGUS_BASE_URL to a Messages API endpoint");
    if (missingKey) throw new Error("Set OPENAI_API_KEY or ARGUS_API_KEY for the OpenAI endpoint in .env or your environment");
    if (model === ASTRA_MODEL && ["none", "minimal"].includes(reasoningEffort)) {
      throw new Error(`${ASTRA_MODEL} does not support ARGUS_REASONING_EFFORT=${reasoningEffort}. ` +
        "Use low, medium, high, xhigh or max, or unset it.");
    }
  }
  if (url.hostname.endsWith(".aliyuncs.com") && missingKey) {
    throw new Error("ARGUS_API_KEY is required for the configured Alibaba Cloud endpoint; set it in .env or your environment");
  }
}
