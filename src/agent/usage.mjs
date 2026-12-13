/** Counts reported for one network attempt. Unknown and reported zero differ. */
export function count(value) {
  return Number.isSafeInteger(value) && value >= 0 ? value : null;
}

/** Input is fixed per network attempt. Some streams end with an output-only
 * delta. Carry input details only across compatible reports from that attempt. */
export function reportedRequestUsage(raw, previous = null) {
  if (!raw || typeof raw !== "object") return null;
  const completion = count(raw.completion_tokens);
  const total = count(raw.total_tokens);
  const input = count(raw.prompt_tokens);
  if (input == null && completion == null && total == null) return null;
  const prompt = raw.prompt_tokens === undefined ? previous?.prompt_tokens ?? null : input;
  const sameInput = prompt != null && prompt === previous?.prompt_tokens;
  const details = raw.prompt_tokens_details;
  const cached = details?.cached_tokens;
  const written = details?.cache_creation_input_tokens === undefined ? details?.cache_write_tokens : details.cache_creation_input_tokens;
  return {
    prompt_tokens: prompt,
    completion_tokens: completion,
    total_tokens: total,
    reasoning_tokens: count(raw.completion_tokens_details?.reasoning_tokens),
    cached_tokens: sameInput && cached === undefined ? previous.cached_tokens : count(cached),
    cache_creation_input_tokens: sameInput && written === undefined ? previous.cache_creation_input_tokens : count(written),
  };
}

export function consistentUsage(usage) {
  const input = count(usage?.prompt_tokens);
  const output = count(usage?.completion_tokens);
  if (input == null || output == null || count(usage.total_tokens) !== input + output) return false;
  const reads = count(usage.cached_tokens ?? 0);
  const writes = count(usage.cache_creation_input_tokens ?? 0);
  const reasoning = count(usage.reasoning_tokens ?? 0);
  return reads != null && writes != null && reads + writes <= input &&
    reasoning != null && reasoning <= output;
}

const fields = ["prompt_tokens", "completion_tokens", "total_tokens", "reasoning_tokens",
  "cached_tokens", "cache_creation_input_tokens"];

/** A repeated usage delta replaces the entry for that attempt in the caller.
 * Replayed input counts each time it is reported. Details are subsets. */
export function totalReportedUsage(attempts) {
  const totals = Object.fromEntries(fields.map((field) => [field, null]));
  let complete = attempts.length > 0;
  const overflow = new Set();
  for (const attempt of attempts) {
    const usage = attempt?.usage;
    if (!consistentUsage(usage)) complete = false;
    if (!usage) continue;
    for (const field of fields) {
      const value = count(usage[field]);
      if (value == null || overflow.has(field)) continue;
      const sum = (totals[field] ?? 0) + value;
      if (!Number.isSafeInteger(sum)) {
        overflow.add(field);
        totals[field] = null;
        complete = false;
      } else totals[field] = sum;
    }
  }
  return { ...totals, complete };
}

/** A local size rejection before the first POST has no model history. */
export function rejectedLocally(record) {
  return record?.reason === "request_size_limit" && record.requestUsage?.attempts?.length === 0;
}

/** Only a confirmed zero-POST size stop can be counted as a known zero. */
export function turnTotals(record) {
  if (rejectedLocally(record)) {
    return { ...Object.fromEntries(fields.map((field) => [field, 0])), complete: true };
  }
  const ledger = record?.requestUsage;
  return Array.isArray(ledger?.attempts) ? totalReportedUsage(ledger.attempts) : ledger?.totals ?? null;
}

/** A provider rejection still counts as an attempted request for accounting. */
export function excludedPrompt(record) {
  return rejectedLocally(record) || record?.reason === "prompt_context_limit";
}

/** For context size use one actual request. Older timing blocks without
 * attempt records only have the legacy display estimate. */
export function lastRequestUsage(block) {
  const attempts = block?.requestUsage?.attempts;
  if (!Array.isArray(attempts)) return block?.usage ?? null;
  return attempts.findLast((entry) => count(entry?.usage?.prompt_tokens) != null)?.usage ?? null;
}
