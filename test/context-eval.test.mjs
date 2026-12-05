import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { maybeCompact, sourceHash } from "../src/compact.mjs";
import { createRetentionScenario, retentionScenarios, scoreRetentionAnswer, selectScenarios } from "../eval/context-tasks.mjs";
import { runContextEval } from "../eval/context.mjs";

const KEEP_TURNS = 8;

test("retention scenarios carry one buried secret outside the kept turns", () => {
  for (const spec of retentionScenarios) {
    const scenario = createRetentionScenario(spec);
    assert.equal(scenario.history.length, scenario.turns * 2);
    assert.equal(scenario.turnSizes.reduce((sum, n) => sum + n, 0), scenario.history.length);
    scenario.history.forEach((message, index) => {
      assert.equal(message.role, index % 2 === 0 ? "user" : "assistant");
    });
    const occurrences = JSON.stringify(scenario.history).split(scenario.secret).length - 1;
    assert.equal(occurrences, 1, `${scenario.name}: secret must appear once`);
    const secretMessage = scenario.history[(scenario.secretAt - 1) * 2];
    assert.equal(secretMessage.role, "user");
    assert.ok(secretMessage.content.indexOf(scenario.secret) > 160, `${scenario.name}: secret must follow the digest prefix`);
    assert.ok(scenario.turns - scenario.secretAt > KEEP_TURNS, `${scenario.name}: secret must be outside kept turns`);
  }
});

test("forced compaction drops the secret from the digest but keeps it in the source prefix", () => {
  for (const spec of retentionScenarios) {
    const scenario = createRetentionScenario(spec);
    const { history, compacted, dropped, revision } = maybeCompact(scenario.history, {
      compactAtChars: 1, keepTurns: KEEP_TURNS, turnSizes: scenario.turnSizes,
    });
    assert.equal(compacted, true);
    assert.equal(dropped, scenario.turns - KEEP_TURNS);
    assert.equal(history.length, 1 + KEEP_TURNS * 2);
    assert.equal(history[0].role, "assistant");
    assert.ok(!history[0].content.includes(scenario.secret), `${scenario.name}: digest must omit the secret`);
    assert.ok(history.slice(1).every((message) => !message.content.includes(scenario.secret)));
    const source = scenario.history.slice(0, revision.coveredMessages);
    assert.ok(source.some((message) => message.content.includes(scenario.secret)));
    assert.equal(revision.sourceHash, sourceHash(source));
  }
});

test("full-context projection keeps the whole scenario", () => {
  const scenario = createRetentionScenario(retentionScenarios[0]);
  const { history, compacted } = maybeCompact(scenario.history, {
    compactAtChars: Infinity, keepTurns: KEEP_TURNS, turnSizes: scenario.turnSizes,
  });
  assert.equal(compacted, false);
  assert.equal(history.length, scenario.history.length);
});

test("retention scoring accepts the exact token and rejects partial answers", () => {
  assert.equal(scoreRetentionAnswer("ORBITAL-7", "ORBITAL-7"), true);
  assert.equal(scoreRetentionAnswer('"orbital-7"', "ORBITAL-7"), true);
  assert.equal(scoreRetentionAnswer("The keyword is ORBITAL-7.", "ORBITAL-7"), true);
  assert.equal(scoreRetentionAnswer("ORBITAL", "ORBITAL-7"), false);
  assert.equal(scoreRetentionAnswer("LANTERN-3", "ORBITAL-7"), false);
  assert.equal(scoreRetentionAnswer("", "ORBITAL-7"), false);
  assert.throws(() => selectScenarios("unknown"), /unknown context scenario/);
});

test("context runner wires both arms through real revision publication", async () => {
  const spec = { name: "tiny-20", turns: 20, secretAt: 2, secret: "TOKEN-5" };
  const scenario = createRetentionScenario(spec);
  const seen = [];
  const run = async (config, history, prompt, onEvent, opts) => {
    const runId = randomUUID();
    seen.push({ compactAtChars: opts.compactAtChars, turnSizes: opts.historyTurnSizes });
    await opts.onRunStart({ runId, prompt, cwd: opts.cwd, model: config.model });
    let contextRevision = null;
    if (opts.compactAtChars === 1) {
      onEvent({ type: "compacted" });
      const projected = maybeCompact(history, {
        compactAtChars: 1, keepTurns: KEEP_TURNS, turnSizes: opts.historyTurnSizes,
      });
      contextRevision = await opts.onContextRevision(projected.revision,
        history.slice(0, projected.revision.coveredMessages));
      const artifact = await readFile(contextRevision.artifactPath, "utf8");
      assert.ok(artifact.includes(spec.secret));
      assert.ok(artifact.includes("Source hash:"));
    }
    return {
      runId, outcome: "completed", reason: null, finalText: spec.secret,
      requestUsage: { totals: { prompt_tokens: 10, completion_tokens: 2, complete: true } },
      usage: null, contextRevision,
    };
  };
  const report = await runContextEval({
    config: { model: "fake-model", baseUrl: "https://example.invalid/v1", apiKey: "unused", systemPrompt: "" },
    scenarios: [spec], trials: 1, run,
  });
  assert.equal(report.total, 2);
  assert.equal(report.passed, 2);
  assert.deepEqual(report.results.map((entry) => entry.arm), ["compacted", "full"]);
  assert.deepEqual(report.results.map((entry) => entry.compacted), [true, false]);
  assert.deepEqual(seen.map((entry) => entry.compactAtChars), [1, Infinity]);
  assert.ok(seen.every((entry) => entry.turnSizes.length === spec.turns));
  assert.equal(report.results[0].coveredMessages, scenario.history.length - KEEP_TURNS * 2);
  assert.equal(report.results[1].coveredMessages, null);
});
