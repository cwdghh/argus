import assert from "node:assert/strict";
import { test } from "node:test";
import { execFile, execFileSync } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createEvidence, workspaceFingerprint } from "../src/agent/evidence.mjs";
import { MinimalTui } from "../src/tui.mjs";
import { parseArgs } from "../src/main.mjs";
import { createMockServer } from "./helpers/mock-llm.mjs";

const cli = fileURLToPath(new URL("../src/main.mjs", import.meta.url));
const exec = promisify(execFile);

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "argus-review-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const cwd = join(root, "repo");
  mkdirSync(cwd);
  const git = (...args) => execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.invalid",
    "-c", "commit.gpgsign=false", ...args], { cwd, stdio: "ignore" });
  git("init", "-q");
  const home = join(root, "home");
  const run = async (endpoint, ...args) => {
    const env = { ...process.env, ARGUS_HOME: home, ARGUS_MODEL: "mock", ARGUS_API_STYLE: "chat",
      ARGUS_BASE_URL: endpoint, ARGUS_API_KEY: "", OPENAI_API_KEY: "", ARGUS_MAX_RETRIES: "0" };
    try {
      return { code: 0, ...await exec(process.execPath, [cli, ...args], { env, cwd, timeout: 10000 }) };
    } catch (error) {
      return { code: error.code, stdout: error.stdout, stderr: error.stderr };
    }
  };
  return { cwd, home, run, git };
}

function call(name, args) {
  return [{ tool_calls: [{ index: 0, id: "tool", function: { name, arguments: JSON.stringify(args) } }] }];
}

test("two required checks can pass together and offline review reproduces the same record", async (t) => {
  const { cwd, home, run } = fixture(t);
  writeFileSync(join(cwd, "user.txt"), "existing change");
  const requests = [];
  const srv = await createMockServer((i, body) => {
    requests.push(body);
    if (i === 0) return call("write", { path: "new.txt", content: "private payload", ensureFinalNewline: true });
    if (i === 1) return call("bash", { command: "test -f new.txt" });
    if (i === 2) return call("bash", { command: "true" });
    return [{ content: "final answer" }];
  });
  t.after(() => srv.close());
  const result = await run(srv.url, "implement", "--session", "case", "--verify", "test -f new.txt",
    "--check", "optional", "--verify", "true", "--json");
  assert.equal(result.code, 0, result.stderr);
  assert.match(requests[0].messages.at(-1).content, /test -f new.txt/);
  assert.doesNotMatch(requests[0].messages.at(-1).content, /optional/);
  const report = JSON.parse(result.stdout);
  assert.equal(report.answer, "final answer");
  assert.equal(report.initiallyDirty, true);
  assert.equal(report.verification, "passed");
  assert.deepEqual(report.checks.map((c) => c.freshness), ["unknown", "fresh", "fresh"]);
  assert.equal(report.files[0].tool, "write");
  assert.equal(report.tools.calls, 3);
  assert.doesNotMatch(result.stdout, /private payload/);
  const file = join(home, "sessions", "case.jsonl");
  const prior = readFileSync(file);
  const review = await run("https://api.openai.com/v1", "--review", "--session", "case", "--json");
  assert.equal(review.code, 0, review.stderr);
  assert.deepEqual(JSON.parse(review.stdout), report);
  assert.deepEqual(readFileSync(file), prior);
  const override = await run(srv.url, "next", "--model", "other", "--session", "case", "--json");
  assert.equal(override.code, 0, override.stderr);
  assert.equal(requests.at(-1).model, "other");
  assert.equal(JSON.parse(override.stdout).model, "other");
});

test("confident prose cannot make an absent, failed, stale or wrong-directory check pass", async (t) => {
  const { run, cwd } = fixture(t);
  mkdirSync(join(cwd, "sub"));
  const scenarios = [
    ["false", [], "not_run", "unknown"],
    ["false", [call("bash", { command: "false" })], "failed", "fresh"],
    ["true", [call("bash", { command: "true" }),
      call("write", { path: "after", content: "late", ensureFinalNewline: false })], "passed", "stale"],
    ["true", [call("bash", { command: "cd sub" }), call("bash", { command: "true" })], "not_run", "unknown"],
  ];
  for (const [command, steps, state, freshness] of scenarios) {
    const srv = await createMockServer((i) => steps[i] ?? [{ content: "All tests passed." }]);
    t.after(() => srv.close());
    const out = await run(srv.url, "--json", "--verify", command, "fix");
    assert.equal(out.code, 2, out.stderr);
    const report = JSON.parse(out.stdout);
    assert.equal(report.outcome, "completed");
    assert.equal(report.verification, "unmet");
    assert.equal(report.checks[0].state, state);
    assert.equal(report.checks[0].freshness, freshness);
  }
});

test("fingerprints include HEAD changes and untracked siblings outside a nested cwd", (t) => {
  const { cwd, git } = fixture(t);
  const sub = join(cwd, "sub");
  mkdirSync(sub);
  git("commit", "--allow-empty", "-qm", "one");
  const base = workspaceFingerprint(sub);
  git("commit", "--allow-empty", "-qm", "two");
  const next = workspaceFingerprint(sub);
  assert.ok(base.complete && next.complete);
  assert.notEqual(base.hash, next.hash);
  writeFileSync(join(cwd, "sibling"), "old");
  const before = workspaceFingerprint(sub);
  writeFileSync(join(cwd, "sibling"), "new");
  assert.notEqual(before.hash, workspaceFingerprint(sub).hash);
});

test("TUI command spacing, verification consumption and task review", async (t) => {
  const { cwd } = fixture(t);
  const command = "printf 'a  b'";
  const srv = await createMockServer((i) => i === 0 ? call("bash", { command }) : [{ content: "done" }]);
  t.after(() => srv.close());
  const tui = new MinimalTui({ model: "mock", baseUrl: srv.url, apiKey: "" }, { initialCwd: cwd });
  await tui.runCommand("/verify " + command);
  await tui.runCommand("/check " + command);
  assert.deepEqual(tui.checkCommands, [command]);
  assert.deepEqual(tui.verifyCommands, [command]);
  tui.editor.buffer = "check";
  await tui.submit();
  assert.deepEqual(tui.verifyCommands, []);
  assert.deepEqual(tui.checkCommands, []);
  await tui.runCommand("/review");
  assert.match(tui.blocks.at(-1).text, /Required verification: passed/);
  assert.match(tui.blocks.at(-1).text, /fresh at handoff/);
});

test("CLI rejects ambiguous review or verification modes before any run", () => {
  for (const args of [["--review"], ["--session", "x", "--review", "run"],
    ["--verify", "--json"], ["--json"], ["--read-only", "--verify", "true", "run"], ["--model"]]) {
    assert.throws(() => parseArgs(args));
  }
});

test("a non-Git scope cannot satisfy a required check even on successful exit", (t) => {
  const { home } = fixture(t);
  mkdirSync(home);
  const evidence = createEvidence([], workspaceFingerprint(home), home, ["true"]);
  const before = evidence.beforeTool("bash", { command: "true" }, home);
  evidence.afterTool({ name: "bash", args: { command: "true" }, cwd: home, before,
    result: { exitCode: 0, termination: "completed" } });
  assert.equal(evidence.result().checks[0].freshness, "unknown");
});
