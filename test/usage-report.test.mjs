import test from "node:test";
import assert from "node:assert/strict";
import { ASTRA_MODEL, ASTRA_STANDARD, priceAttempt } from "../src/astra.mjs";
import { usageSummary, formatUsage } from "../src/usage-report.mjs";

function request(input, read = 0, write = 0, output = 10) {
  return { model: ASTRA_MODEL, pricing: ASTRA_STANDARD, usage: {
    prompt_tokens: input, cached_tokens: read, cache_creation_input_tokens: write,
    completion_tokens: output, reasoning_tokens: 2, total_tokens: input + output,
  } };
}
const turn = (...attempts) => ({ requestUsage: { attempts } });

test("charge each request at its own tier, including writes, without double-counting reasoning", () => {
  const short = request(272_000, 100_000, 72_000);
  const long = request(272_001, 100_000, 72_000);
  const report = usageSummary([turn(short), turn(long)]);
  const first = 100000 * 80 + 100000 * 4 + 72000 * 100 + 4000;
  const second = 100001 * 160 + 100000 * 8 + 72000 * 200 + 6000;
  assert.equal(priceAttempt(short).units, first);
  assert.equal(priceAttempt(long).units, second);
  assert.equal(report.cost.estimatedUsd, (first + second) / 1e7);
  assert.equal(report.cost.longContext, 1);
  assert.equal(report.cost.complete, true);
  assert.equal(report.totals.total_tokens, 544021);
  assert.equal(report.totals.reasoning_tokens, 4);
  assert.equal(usageSummary([turn(short, short)]).cost.longContext, 0);
});

test("cache reads use a weighted input share and writes can cost more than they save", () => {
  const report = usageSummary([turn(request(100, 100), request(900, 0, 900))]);
  assert.equal(report.cacheReadPercent, 10);
  assert.equal(report.cacheHitRequests, 1);
  assert.equal(report.cacheHitPercent, 50);
  assert.equal(report.cost.uncachedUsd, 0.0088);
  assert.match(formatUsage(report), /1\/2 requests \(50%\)/);
  assert.equal(report.cost.cacheSavingsUsd, -0.00104);
  assert.match(formatUsage(report), /Cache overhead/);
});

test("missing, unsupported and inconsistent reports never imply free usage", () => {
  const ok = request(50, 10);
  for (const invalid of [{ ...ok, pricing: null }, { ...ok, model: "other" }, null, request(20, 15, 6),
    request(5, 0, 0, 1), request(Number.MAX_SAFE_INTEGER - 10), request(100, null), request(10, 0, null)]) {
    const report = usageSummary([turn(invalid)]);
    assert.equal(report.cost.complete, false);
    assert.equal(report.cost.estimatedUsd, null);
  }
  const report = usageSummary([turn(ok, { usage: null }), {}, turn(ok)]);
  assert.equal(report.requests, 3);
  assert.equal(report.reconciled, 2);
  assert.equal(report.unknownTurns, 1);
  assert.equal(report.cost.priced, 2);
  assert.equal(report.cost.complete, false);
  assert.equal(report.totals.complete, false);
  assert.equal(report.cacheReadPercent, null);
  assert.equal(report.cacheHitPercent, null);
  assert.doesNotMatch(formatUsage(report), /Cache hits/);
  assert.match(formatUsage(report), /Astra Standard est\. .*\(partial\)/);
  assert.match(formatUsage(report), /Cache savings .*\(partial\)/);
  assert.match(formatUsage(report), /Reconciled usage · 2\/3 requests/);
  assert.equal(usageSummary([turn(ok)], { damaged: true }).cost.complete, false);
});

test("local size guards have no request and do not dilute real cache rates", () => {
  const report = usageSummary([{ reason: "request_size_limit", ...turn() }, turn(request(5000, 4000))]);
  assert.equal(report.cacheReadPercent, 80);
  assert.equal(report.unsent, 1);
  assert.equal(report.cost.complete, true);
  assert.equal(report.cost.priced, 1);
});

test("paired read-only trace agrees with independently computed Standard costs", () => {
  const a = usageSummary([
    turn(request(404, 0, 0, 23), request(2507, 0, 2442, 23), request(4604, 0, 4539, 11)),
    turn(request(401, 0, 0, 24), request(2506, 0, 2441, 24), request(4605, 0, 4540, 11)),
  ]);
  const b = usageSummary([
    turn(request(402, 0, 0, 23), request(2505, 0, 2474, 23), request(4602, 2474, 2104, 11)),
    turn(request(399, 0, 0, 23), request(2503, 0, 2472, 23), request(4601, 2472, 2105, 11)),
  ]);
  assert.equal(a.cost.estimatedUsd, 0.152780);
  assert.equal(b.cost.estimatedUsd, 0.1053764);
  assert.equal(b.cacheReadPercent, 32.95);
});

test("a turn identifies price gaps, with a compact layout at 44 columns", () => {
  const rows = [request(272001, 250000, 1000), request(1, null), { usage: null },
    { ...request(5), pricing: null, pricingUnavailable: "tier_unconfirmed" }];
  const report = usageSummary([turn(...rows)], { number: 2 });
  assert.equal(report.breakdown[0].context, "long");
  assert.equal(report.breakdown[0].cacheRead, 250000);
  assert.equal(report.breakdown[0].reasoning, 2);
  assert.equal(report.breakdown[2].reasoning, null);
  assert.deepEqual(report.breakdown.map((row) => row.unavailable),
    [null, "no_cache", "no_usage", "tier_unconfirmed"]);
  for (const line of formatUsage(report).split("\n")) assert.ok(line.length <= 44, line);
  assert.equal(usageSummary([turn(...rows)]).breakdown, undefined);
});

test("/status describes the actual last priced input at the long rate boundary", async () => {
  const { MinimalTui } = await import("../src/tui.mjs");
  for (const [input, expected] of [[272000, "short"], [272001, "long"]]) {
    const entry = request(input);
    const timing = { kind: "timing", summary: "complete", ...turn(entry) };
    const t = new MinimalTui({ model: "changed" }, { initialBlocks: [timing] });
    await t.runCommand("/status");
    assert.ok(t.blocks.at(-1).text.includes(input.toLocaleString("en-US")));
    assert.ok(t.blocks.at(-1).text.includes("Astra Standard " + expected + " rate"));
    entry.pricing = null;
    await t.runCommand("/status");
    assert.doesNotMatch(t.blocks.at(-1).text, /Astra Standard/);
  }
});
