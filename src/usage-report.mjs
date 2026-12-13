/** Numeric projections only. A session may combine models, missing replies and retries. */
import { consistentUsage, count, rejectedLocally, totalReportedUsage, turnTotals } from "./agent/usage.mjs";
import { ASTRA_MODEL, ASTRA_STANDARD, priceAttempt } from "./astra.mjs";

function referenceCost(attempts, complete) {
  let priced = 0;
  let longContext = 0;
  let units = 0;
  let uncached = 0;
  for (const attempt of attempts) {
    const cost = priceAttempt(attempt);
    if (!cost) continue;
    priced++;
    if (cost.longContext) longContext++;
    units += cost.units;
    uncached += cost.uncached;
  }
  const known = priced > 0 && Number.isSafeInteger(units) && Number.isSafeInteger(uncached);
  return {
    profile: priced ? ASTRA_STANDARD : null,
    priced, longContext, complete: known && complete && priced === attempts.length,
    estimatedUsd: known ? units / 1e7 : null,
    uncachedUsd: known ? uncached / 1e7 : null,
    cacheSavingsUsd: known ? (uncached - units) / 1e7 : null,
  };
}

export function usageSummary(turns, { damaged = false, number = null } = {}) {
  const attempts = [];
  let unknownTurns = 0;
  let unsent = 0;
  for (const turn of turns) {
    if (rejectedLocally(turn)) {
      unsent++;
      continue;
    }
    const entries = turn?.requestUsage?.attempts;
    if (!Array.isArray(entries) || !entries.length) {
      unknownTurns++;
      continue;
    }
    for (const entry of entries) attempts.push(entry);
  }
  const totals = unsent && !attempts.length && !unknownTurns
    ? turnTotals(turns[0]) : totalReportedUsage(attempts);
  const reconciled = attempts.filter((entry) => consistentUsage(entry?.usage)).length;
  if (unknownTurns || damaged) totals.complete = false;
  const knownReads = totals.complete && attempts.every((entry) => count(entry.usage.cached_tokens) != null);
  const cacheHitRequests = knownReads && attempts.length ? attempts.filter(({ usage }) => usage.cached_tokens > 0).length : null;
  const cacheHitPercent = cacheHitRequests == null ? null : Number((100 * cacheHitRequests / attempts.length).toFixed(2));
  const cacheReadPercent = knownReads && totals.prompt_tokens > 0
    ? Number((100 * totals.cached_tokens / totals.prompt_tokens).toFixed(2)) : null;
  const detailsComplete = knownReads && attempts.every(({ usage }) =>
    count(usage.cache_creation_input_tokens) != null && count(usage.reasoning_tokens) != null);
  return {
    version: 1, number, turns: turns.length, unsent, unknownTurns, damaged,
    requests: attempts.length, reconciled, totals, detailsComplete, cacheReadPercent, cacheHitRequests, cacheHitPercent,
    cost: referenceCost(attempts, totals.complete),
    ...(number != null ? { breakdown: attempts.map(requestRow) } : {}),
  };
}

const tokens = (n) => n == null ? "—" : n.toLocaleString("en-US");
const usd = (n) => "$" + n.toFixed(7).replace(/0{1,5}$/, "");

const missingPrice = {
  no_usage: "usage unavailable",
  invalid_usage: "incomplete or inconsistent usage",
  model_unconfirmed: "Astra model unconfirmed",
  tier_unconfirmed: "Standard tier unconfirmed",
  no_profile: "no applicable price profile",
  no_cache: "cache details unavailable",
  overflow: "price exceeds safe range",
};

function priceIssue(attempt) {
  if (!attempt?.usage) return "no_usage";
  if (!consistentUsage(attempt.usage)) return "invalid_usage";
  if (["model_unconfirmed", "tier_unconfirmed"].includes(attempt.pricingUnavailable)) return attempt.pricingUnavailable;
  if (attempt.pricing !== ASTRA_STANDARD || attempt.model !== ASTRA_MODEL) return "no_profile";
  if (attempt.usage.cached_tokens == null || attempt.usage.cache_creation_input_tokens == null) return "no_cache";
  return "overflow";
}

// Only allow numeric facts and local labels in the public report. Session data
// may include arbitrary model IDs, commands and private provider diagnostics.
function requestRow(attempt, index) {
  const u = attempt?.usage;
  const cost = priceAttempt(attempt);
  return {
    number: index + 1, input: count(u?.prompt_tokens), output: count(u?.completion_tokens),
    cacheRead: count(u?.cached_tokens), cacheWrite: count(u?.cache_creation_input_tokens),
    reasoning: count(u?.reasoning_tokens),
    context: !cost ? null : cost.longContext ? "long" : "short",
    estimatedUsd: cost ? cost.units / 1e7 : null, unavailable: cost ? null : priceIssue(attempt),
  };
}

export function formatUsage(report) {
  const { number, turns, requests, totals, cacheReadPercent, cost } = report;
  const scope = number != null ? "Turn #" + number : turns + (turns === 1 ? " turn" : " turns");
  const lines = [scope + " · " + requests + (requests === 1 ? " request" : " requests")];
  if (requests && !totals.complete) lines.push("Reconciled usage · " + report.reconciled + "/" + requests + " requests");
  if (report.unsent) lines.push("Local stops before sending · " + report.unsent);
  if (report.unknownTurns) lines.push("Turns without a ledger · " + report.unknownTurns);
  if (report.damaged) lines.push("Incomplete session log");
  if (!requests) return lines.concat(totals.complete ? "0 tokens sent" : "No reported requests to measure.").join("\n");
  lines.push(
    "Tokens    " + tokens(totals.total_tokens) + (totals.complete ? "" : " (partial)"),
    "Input     " + tokens(totals.prompt_tokens) + (cacheReadPercent == null ? "" : " · " + cacheReadPercent + "% cached"),
    "Cache     " + tokens(totals.cached_tokens) + " read · " + tokens(totals.cache_creation_input_tokens) + " written",
    "Output    " + tokens(totals.completion_tokens) + " · " + tokens(totals.reasoning_tokens) + " reasoning",
  );
  if (report.cacheHitRequests != null) {
    lines.push("Cache hits · " + report.cacheHitRequests + "/" + requests + " requests (" + report.cacheHitPercent + "%)");
  }
  if (!report.detailsComplete) lines.push("Partial details · — unavailable");
  if (cost.estimatedUsd == null) lines.push("Cost unavailable");
  else {
    const amount = (value) => usd(value) + (cost.complete ? "" : " (partial)");
    lines.push("Astra Standard est. · " + amount(cost.estimatedUsd));
    lines.push("Priced " + cost.priced + "/" + requests + " · long context " + cost.longContext + (cost.complete ? "" : " (partial)"));
    lines.push("Without caching · " + amount(cost.uncachedUsd));
    lines.push("Cache " + (cost.cacheSavingsUsd < 0 ? "overhead" : "savings") + " · " + amount(Math.abs(cost.cacheSavingsUsd)));
  }
  if (report.breakdown) {
    lines.push("");
    for (const row of report.breakdown) {
      const rate = row.unavailable ? missingPrice[row.unavailable] : row.context + " · " + usd(row.estimatedUsd);
      lines.push("#" + row.number + "  " + rate);
      const io = "    ↑" + tokens(row.input) + " ↓" + tokens(row.output) + " ✶" + tokens(row.reasoning);
      const cache = "≡" + tokens(row.cacheRead) + " ✚" + tokens(row.cacheWrite);
      lines.push(io.length + cache.length <= 42 ? io + "  " + cache : io + "\n    " + cache);
    }
  } else if (!cost.complete) lines.push("See a turn for pricing details.");
  return lines.join("\n");
}
