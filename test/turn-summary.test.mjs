import assert from "node:assert/strict";
import { test } from "node:test";
import { totalReportedUsage } from "../src/agent/usage.mjs";
import { formatReview, savedReview, turnReview } from "../src/review.mjs";
import { MinimalTui } from "../src/tui.mjs";

test("human review shows tool counts without arguments or changes to the JSON report", () => {
  const timing = {
    kind: "timing", outcome: "completed",
    toolAttempts: [
      { args: { content: "private payload" }, resultError: false },
      { args: { command: "private command" }, resultError: true },
    ],
    requestUsage: { totals: { total_tokens: 17, complete: false } },
  };
  const report = savedReview({ turns: [{ blocks: [timing] }] }, "saved");
  const json = JSON.stringify(report);
  assert.deepEqual(report.tools, { calls: 2, errors: 1 });
  const text = formatReview(report);
  assert.match(text, /^Tool calls: 2 · Result errors: 1$/m);
  assert.match(text, /^Reported tokens: 17 \(partial\)$/m);
  assert.doesNotMatch(text, /private/);
  assert.equal(JSON.stringify(report), json);
});

test("review distinguishes unknown counts and totals from real zeros", () => {
  const unknown = turnReview({});
  assert.doesNotMatch(formatReview(unknown), /Tool calls:|Result errors:|Reported tokens:/);
  assert.match(formatReview({ ...unknown, tools: { calls: 1, errors: null } }), /^Tool calls: 1$/m);
  const zero = formatReview(turnReview({
    toolAttempts: [], requestUsage: { totals: { total_tokens: 0, complete: true } },
  }));
  assert.match(zero, /^Tool calls: 0 · Result errors: 0$/m);
  assert.match(zero, /^Reported tokens: 0$/m);
});

test("resumed /status separates the latest turn's request total from context usage", async () => {
  const attempts = [
    { usage: { prompt_tokens: 100, completion_tokens: 10, total_tokens: 110 } },
    { usage: { prompt_tokens: 130, completion_tokens: 25, total_tokens: 155 } },
  ];
  const tui = new MinimalTui({ model: "mock" }, {
    initialBlocks: [
      { kind: "timing", requestUsage: { totals: { total_tokens: 999, complete: true } } },
      {
        kind: "timing", durationMs: 2700,
        usage: { prompt_tokens: 130, completion_tokens: 35, total_tokens: 165 },
        requestUsage: { attempts, totals: totalReportedUsage(attempts) },
      },
      { kind: "result", ok: true, summary: "saved" },
    ],
  });
  await tui.runCommand("/status");
  const text = tui.blocks.at(-1).text;
  assert.match(text, /^- Last turn: 2\.7s \(last request ↑130 ↓25\)$/m);
  assert.match(text, /^- Reported tokens \(last turn, across requests\): 265$/m);
  assert.match(text, /^- Context: 130 \//m);
  assert.doesNotMatch(text, /999/);
});

test("/status marks partial totals, keeps zero and never falls back to older or context totals", async () => {
  const tui = new MinimalTui({ model: "mock" });
  await tui.runCommand("/status");
  assert.doesNotMatch(tui.blocks.at(-1).text, /Reported tokens/);
  tui.pushBlock({ kind: "timing", requestUsage: { totals: { total_tokens: 0, complete: false } } });
  await tui.runCommand("/status");
  assert.match(tui.blocks.at(-1).text, /^- Reported tokens .*: 0 \(partial\)$/m);

  tui.lastTurnUsage = { prompt_tokens: 30, completion_tokens: 5, total_tokens: 35 };
  for (const requestUsage of [undefined, { totals: { prompt_tokens: 30, completion_tokens: 5, total_tokens: null } }]) {
    tui.pushBlock({ kind: "timing", usage: tui.lastTurnUsage, requestUsage });
    await tui.runCommand("/status");
    assert.doesNotMatch(tui.blocks.at(-1).text, /Reported tokens/);
  }
});
