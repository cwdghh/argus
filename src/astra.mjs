/** Only the official Responses endpoint has this cache and pricing contract. */
export const ASTRA_MODEL = "gpt-6.3-astra";
export const OPENAI_URL = "https://api.openai.com/v1";
export const ASTRA_STANDARD = "astra-standard-30m-2026-12";

export function isAstraResponses(config) {
  return config.apiStyle === "responses" && config.model === ASTRA_MODEL &&
    config.baseUrl?.replace(/\/+$/, "") === OPENAI_URL;
}

export function pricingProfile(config, serviceTier) {
  if (isAstraResponses(config) && ["default", "standard"].includes(serviceTier)) return ASTRA_STANDARD;
  return null;
}
