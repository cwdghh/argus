import assert from "node:assert/strict";
import { test } from "node:test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runTurn } from "../src/agent.mjs";
import { createEvidence, summarizeEvidence, workspaceFingerprint } from "../src/agent/evidence.mjs";
import { parseArgs } from "../src/main.mjs";
import { createMockServer } from "./helpers/mock-llm.mjs";

test("designated checks distinguish passed, not run, and stale evidence in a dirty worktree", (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "argus-evidence-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  execFileSync("git", ["init", "-q"], { cwd });
  writeFileSync(join(cwd, "file.txt"), "base\n");
  execFileSync("git", ["add", "file.txt"], { cwd });
  execFileSync("git", ["-c", "user.name=Argus Test", "-c", "user.email=test@example.invalid", "-c", "commit.gpgsign=false", "commit", "-qm", "base"], { cwd });
  writeFileSync(join(cwd, "file.txt"), "pre-existing user change\n");
  const initial = workspaceFingerprint(cwd);
  assert.equal(initial.dirty, true);
  assert.equal(initial.complete, true);
  const evidence = createEvidence(["node check.mjs", "npm test"], initial);
  const before = evidence.beforeTool("bash", { command: "node check.mjs" }, cwd);
  evidence.afterTool({ name: "bash", args: { command: "node check.mjs" }, result: {
    exitCode: 0, signal: null, termination: "completed", outputTruncated: false,
  }, cwd, attemptId: "a1", before });
  assert.equal(evidence.checks[0].state, "passed");
  assert.equal(evidence.checks[0].freshness, "fresh");
  assert.equal(evidence.checks[1].state, "not_run");
  evidence.afterTool({ name: "bash", args: { command: "rm -rf protected" }, result: {
    error: true, message: "blocked: approval required",
  }, cwd, attemptId: "denied", executed: false });
  assert.equal(evidence.checks[0].freshness, "fresh", "a denied shell call did not run");
  evidence.afterTool({ name: "edit", args: { path: "file.txt" }, result: { ok: true }, cwd, attemptId: "a2" });
  assert.equal(evidence.checks[0].freshness, "stale");
  assert.match(summarizeEvidence(evidence.result()), /passed \(stale\).*not_run \(unknown\)/);
});

test("CLI accepts repeated optional exact check commands", () => {
  assert.deepEqual(parseArgs(["fix", "--check", "npm test", "--check", "npm run check"]).checkCommands,
    ["npm test", "npm run check"]);
  assert.throws(() => parseArgs(["fix", "--check"]), /requires a command/);
});

test("a failing designated check stays failed beside confident model prose", async (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "argus-evidence-prose-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  writeFileSync(join(cwd, "check.mjs"), "process.exit(1);\n");
  execFileSync("git", ["init", "-q"], { cwd });
  execFileSync("git", ["add", "."], { cwd });
  execFileSync("git", ["-c", "user.name=Argus Test", "-c", "user.email=test@example.invalid",
    "-c", "commit.gpgsign=false", "commit", "-qm", "base"], { cwd });
  const srv = await createMockServer((index) => index === 0
    ? [{ tool_calls: [{ index: 0, id: "c1", function: { name: "bash", arguments: '{"command":"node check.mjs"}' } }] }]
    : [{ content: "All checks passed. The suite is green." }]);
  t.after(() => srv.close());
  const result = await runTurn({ baseUrl: srv.url, apiKey: "", model: "mock", systemPrompt: "s" },
    [], "fix it", () => {}, { cwd, checkCommands: ["node check.mjs"] });
  assert.equal(result.outcome, "completed");
  assert.match(result.finalText, /All checks passed/);
  assert.equal(result.evidence.checks[0].state, "failed", "prose never promotes a failed check");
  assert.equal(result.evidence.checks[0].freshness, "fresh");
  assert.match(summarizeEvidence(result.evidence), /node check\.mjs: failed \(fresh\)/);
});

test("truncated check output records truncation but keeps its exit-derived state", (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "argus-evidence-truncated-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const evidence = createEvidence(["npm test"]);
  const before = evidence.beforeTool("bash", { command: "npm test" }, cwd);
  evidence.afterTool({ name: "bash", args: { command: "npm test" }, cwd, before, attemptId: "trunc-ok",
    result: { exitCode: 0, signal: null, termination: "completed", outputTruncated: true } });
  assert.equal(evidence.checks[0].state, "passed");
  assert.equal(evidence.observations[0].outputTruncated, true);
  evidence.afterTool({ name: "bash", args: { command: "npm test" }, cwd, before, attemptId: "trunc-fail",
    result: { exitCode: 1, signal: null, termination: "completed", outputTruncated: true } });
  assert.equal(evidence.checks[0].state, "failed", "a nonzero exit stays failed even with truncated output");
});

test("external and ignored changes are not attributed to a check (documented limit)", (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "argus-evidence-attribution-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  execFileSync("git", ["init", "-q"], { cwd });
  writeFileSync(join(cwd, ".gitignore"), "ignored.log\n");
  writeFileSync(join(cwd, "file.txt"), "base\n");
  execFileSync("git", ["add", "."], { cwd });
  execFileSync("git", ["-c", "user.name=Argus Test", "-c", "user.email=test@example.invalid",
    "-c", "commit.gpgsign=false", "commit", "-qm", "base"], { cwd });
  const initial = workspaceFingerprint(cwd);
  const evidence = createEvidence(["npm test"], initial, cwd);
  const before = evidence.beforeTool("bash", { command: "npm test" }, cwd);
  evidence.afterTool({ name: "bash", args: { command: "npm test" }, cwd, before, attemptId: "pass",
    result: { exitCode: 0, signal: null, termination: "completed", outputTruncated: false } });
  assert.equal(evidence.checks[0].freshness, "fresh");

  // GAPS §9: the ledger cannot attribute concurrent external edits or
  // ignored dependencies. No tool action observed these changes, so the check
  // keeps its earlier freshness; the final fingerprint still exposes the raw
  // difference for inspection.
  writeFileSync(join(cwd, "ignored.log"), "changed outside the tool loop\n");
  writeFileSync(join(cwd, "file.txt"), "edited outside the tool loop\n");
  const result = evidence.result();
  assert.equal(evidence.checks[0].freshness, "fresh", "attribution limitation stays explicit");
  assert.notEqual(result.final.hash, initial.hash, "the final fingerprint still differs");
});

test("a timeout that prints success and a non-Git scope remain unknown", (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "argus-evidence-nongit-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const evidence = createEvidence(["node test.mjs"]);
  const before = evidence.beforeTool("bash", { command: "node test.mjs" }, cwd);
  assert.equal(before.complete, false);
  evidence.afterTool({ name: "bash", args: { command: "node test.mjs" }, cwd,
    result: { stdout: "passed", exitCode: null, termination: "timeout", timeout: true },
    before, attemptId: "timeout" });
  assert.equal(evidence.checks[0].state, "unknown");
  assert.equal(evidence.checks[0].freshness, "unknown");
});
