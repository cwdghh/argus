/** Cache controls for the official Astra Responses wire format only.
 * Only change freshly constructed input items. Replayed response items
 * belong to the provider and may be shared with durable history. */
function boundary(text) {
  return [{ type: "input_text", text, prompt_cache_breakpoint: { mode: "explicit" } }];
}

export function astraCache(input, { astraCache = "auto", finalOneShot }) {
  if (astraCache === "implicit") return {};
  if (astraCache === "off") return { prompt_cache_options: { mode: "explicit" } };

  const developer = input[0]?.role === "developer" ? input[0] : null;
  if (developer) input[0] = { ...developer, content: boundary(developer.content) };

  // With no session and no remaining steps the newest input cannot be
  // followed by another step. Keep lookups at earlier implicit endpoints,
  // leaving the fresh suffix outside the last write. Four writes at most.
  if (finalOneShot) {
    let slots = developer ? 3 : 4;
    for (let i = input.length - 2; i >= 0 && slots; i--) {
      const item = input[i];
      const field = item.role === "user" ? "content"
        : item.type === "function_call_output" && input[i + 1].type !== "function_call_output" ? "output" : null;
      if (field && typeof item[field] === "string" && item[field]) {
        input[i] = { ...item, [field]: boundary(item[field]) };
        slots--;
      }
    }
  }
  return { prompt_cache_options: { mode: finalOneShot ? "explicit" : "implicit", ttl: "30m" } };
}
