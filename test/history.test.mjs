import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { appendFileSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { test } from "node:test";
import { compareWorkspace, workspaceFingerprint } from "../src/agent/workspace.mjs";
import { currentReview, readReview, readTrail } from "../src/history.mjs";
import { Session } from "../src/session/index.mjs";
import { MinimalTui } from "../src/tui.mjs";
import { blockLines } from "../src/tui/blocks.mjs";
import { stripAnsi } from "../src/tui/renderers.mjs";

function directory(t) {
  const dir = mkdtempSync(join(tmpdir(), "argus-history-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test("trail follows continuation links, preserves unknowns and keeps local inspection out of history", async (t) => {
  const home = directory(t);
  const old = process.env.ARGUS_HOME;
  process.env.ARGUS_HOME = home;
  t.after(() => {
    if (old == null) delete process.env.ARGUS_HOME;
    else process.env.ARGUS_HOME = old;
  });
  const session = new Session("test", { model: "mock" });
  const start = { runId: "a", prompt: "private instructions", model: "mock", cwd: home };
  await session.appendTurn({ messages: [], blocks: [] });
  await session.beginRun(start);
  await session.leaveRunUnfinished();
  await session.beginRun({ ...start, runId: "b", parentRunId: "a" });
  await session.endRun("b", { messages: [], blocks: [{ kind: "timing", runId: "b", outcome: "completed",
    requestUsage: { totals: { total_tokens: 15, complete: true } }, toolAttempts: [] }] });
  const trail = await readTrail("test");
  assert.deepEqual(trail.turns.map((r) => r.outcome), ["unknown", "unfinished", "completed"]);
  assert.equal(trail.turns[2].continuedFrom, 2);
  assert.equal(trail.turns[2].toolCalls, 0);
  assert.equal(trail.turns[1].toolCalls, null);
  assert.equal(trail.tokens, 15);
  assert.equal(trail.complete, false);
  const huge = new Session("overflow", { model: "mock" });
  for (const tokens of [Number.MAX_SAFE_INTEGER, 1240, 5]) {
    await huge.appendTurn({ messages: [], blocks: [{ kind: "timing",
      requestUsage: { totals: { total_tokens: tokens, complete: true } } }] });
  }
  const overflow = await readTrail("overflow");
  assert.equal(overflow.tokens, null);
  assert.equal(overflow.complete, false);
  assert.doesNotMatch(JSON.stringify(trail), /private instructions/);
  assert.equal((await readReview("test", { number: 2 })).report.outcome, "unfinished");
  const tui = new MinimalTui({ model: "mock" }, { session, sessionName: "test" });
  await tui.runCommand("/usage");
  assert.match(tui.blocks.at(-1).text, /3 turns/);
  await tui.runCommand("/usage 1");
  assert.match(tui.blocks.at(-1).text, /Turn #1/);
  await tui.runCommand("/trail");
  const rendered = blockLines(tui.blocks.at(-1), 100).map(stripAnsi).join("\n");
  assert.match(rendered, /#3 ← #2/);
  await tui.runCommand("/review 2");
  assert.match(tui.blocks.at(-1).text, /Turn #2: unfinished/);
  await tui.runCommand("/review 3 now");
  assert.match(tui.blocks.at(-1).text, /verification now: unverified/);
  await tui.runCommand("/review -5");
  assert.equal(tui.blocks.at(-1).kind, "error");
  assert.deepEqual(tui.history, []);
  assert.equal(tui.mode, "idle");
  appendFileSync(session.file, '{"type":');
  const damaged = await readReview("test", { cwd: home });
  assert.equal(damaged.report.current.reason, "damaged_history");
});

test("a matching tree cannot upgrade a failed run or a missing check", async (t) => {
  const cwd = directory(t);
  execFileSync("git", ["init", "-q"], { cwd });
  const final = await workspaceFingerprint(cwd);
  const timing = { evidence: { final } };
  const review = await currentReview({ verification: "passed", outcome: "limited" }, timing, cwd);
  assert.equal(review.current.state, "same");
  assert.equal(review.current.verification, "unverified");
  const other = directory(t);
  execFileSync("git", ["init", "-q"], { cwd: other });
  assert.equal(compareWorkspace(final, await workspaceFingerprint(other)).reason, "different_worktree");
  const { parts, ...legacy } = final;
  assert.equal(compareWorkspace(legacy, final).state, "same");
  writeFileSync(join(cwd, "empty"), "");
  const updated = await workspaceFingerprint(cwd);
  assert.ok(updated.complete);
  assert.equal(compareWorkspace(legacy, updated).state, "changed");
  symlinkSync("empty", join(cwd, "link"));
  const unknown = await workspaceFingerprint(cwd);
  assert.equal(unknown.complete, false);
  assert.equal(compareWorkspace(final, unknown).state, "unknown");
});
