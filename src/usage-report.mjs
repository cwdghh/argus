/** Numeric projections only. A session may combine models, missing replies and retries. */
import { consistentUsage, count, rejectedLocally, totalReportedUsage, turnTotals } from "./agent/usage.mjs";
import { ASTRA_STANDARD, priceAttempt } from "./astra.mjs";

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
  const cacheReadPercent = knownReads && totals.prompt_tokens > 0
    ? Number((100 * totals.cached_tokens / totals.prompt_tokens).toFixed(2)) : null;
  const detailsComplete = knownReads && attempts.every(({ usage }) =>
    count(usage.cache_creation_input_tokens) != null && count(usage.reasoning_tokens) != null);
  return {
    version: 1, number, turns: turns.length, unsent, unknownTurns, damaged,
    requests: attempts.length, reconciled, totals, detailsComplete, cacheReadPercent,
    cost: referenceCost(attempts, totals.complete),
  };
}

const tokens = (n) => n == null ? "—" : n.toLocaleString("en-US");
const usd = (n) => "$" + n.toFixed(7).replace(/0{1,5}$/, "");

export function formatUsage(report) {
  const { number, turns, requests, totals, cacheReadPercent, cost } = report;
  const scope = number != null ? "Turn #" + number : turns + (turns === 1 ? " turn" : " turns");
  const lines = [scope + " · " + requests + (requests === 1 ? " recorded request" : " recorded requests")];
  if (report.unsent) lines.push("Local size stops before sending · " + report.unsent);
  if (report.unknownTurns) lines.push("Turns without a request ledger · " + report.unknownTurns);
  if (report.damaged) lines.push("Incomplete session log");
  if (!requests) return lines.concat("No reported requests to measure.").join("\n");
  const readRate = cacheReadPercent == null ? "" : " (" + cacheReadPercent + "% of input)";
  lines.push(
    "Tokens · " + tokens(totals.total_tokens) + (totals.complete ? "" : " (partial)") +
      " · input " + tokens(totals.prompt_tokens) + " · output " + tokens(totals.completion_tokens),
    "Cache · read " + tokens(totals.cached_tokens) + readRate + " · wrote " + tokens(totals.cache_creation_input_tokens),
    "Reasoning within output · " + tokens(totals.reasoning_tokens),
  );
  if (!report.detailsComplete) lines.push("Some details missing or inconsistent · — unavailable");
  if (cost.estimatedUsd == null) lines.push("Cost unavailable · requires Standard Astra pricing and complete cache data");
  else {
    lines.push("Astra Standard estimate · " + usd(cost.estimatedUsd) + (cost.complete ? "" : " (partial)") +
      " · priced " + cost.priced + "/" + requests + " · long context " + cost.longContext);
    lines.push("Cache " + (cost.cacheSavingsUsd < 0 ? "overhead" : "savings") + " vs ordinary input · " +
      usd(Math.abs(cost.cacheSavingsUsd)));
  }
  return lines.join("\n");
}
