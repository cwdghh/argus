import { consistentUsage } from "./agent/usage.mjs";

/** Only the official Responses endpoint has this cache and pricing contract. */
export const ASTRA_MODEL = "gpt-6.3-astra";
export const OPENAI_URL = "https://api.openai.com/v1";
export const ASTRA_STANDARD = "astra-standard-30m-2026-12";

export function isAstraResponses(config) {
  return config.apiStyle === "responses" && config.model === ASTRA_MODEL &&
    config.baseUrl?.replace(/\/+$/, "") === OPENAI_URL;
}

export function requestPricing(config, serviceTier, responseModel) {
  if (!isAstraResponses(config)) return null;
  if (responseModel !== ASTRA_MODEL) return { pricing: null, pricingUnavailable: "model_unconfirmed" };
  if (!["default", "standard"].includes(serviceTier)) return { pricing: null, pricingUnavailable: "tier_unconfirmed" };
  return { pricing: ASTRA_STANDARD, pricingUnavailable: null };
}

// Tenths of a microdollar per token. Preserve this historical price schedule.
// https://developers.openai.com/api/docs/models/gpt-6.3-astra
export const SHORT_INPUT_LIMIT = 272_000;
const short = { input: 80, read: 4, write: 100, output: 400 };
const long = { input: 160, read: 8, write: 200, output: 600 };

export function priceAttempt(attempt) {
  if (attempt?.pricing !== ASTRA_STANDARD || attempt.model !== ASTRA_MODEL || !consistentUsage(attempt.usage)) return null;
  const { prompt_tokens: input, completion_tokens: output,
    cached_tokens: read, cache_creation_input_tokens: write } = attempt.usage;
  if (read == null || write == null) return null;
  const longContext = input > SHORT_INPUT_LIMIT;
  const rates = longContext ? long : short;
  const ordinary = input - read - write;
  const units = ordinary * rates.input + read * rates.read + write * rates.write + output * rates.output;
  const uncached = input * rates.input + output * rates.output;
  if (!Number.isSafeInteger(units) || !Number.isSafeInteger(uncached)) return null;
  return { units, uncached, longContext };
}
