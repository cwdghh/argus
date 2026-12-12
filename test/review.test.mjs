import assert from "node:assert/strict";
import { test } from "node:test";
import { execFile, execFileSync } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createEvidence } from "../src/agent/evidence.mjs";
import { workspaceFingerprint } from "../src/agent/workspace.mjs";
import { MinimalTui } from "../src/tui.mjs";
import { parseArgs } from "../src/cli.mjs";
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

test("fingerprints include HEAD changes and untracked siblings outside a nested cwd", async (t) => {
  const { cwd, git } = fixture(t);
  const sub = join(cwd, "sub");
  mkdirSync(sub);
  git("commit", "--allow-empty", "-qm", "one");
  const base = await workspaceFingerprint(sub);
  git("commit", "--allow-empty", "-qm", "two");
  const next = await workspaceFingerprint(sub);
  assert.ok(base.complete && next.complete);
  assert.notEqual(base.hash, next.hash);
  writeFileSync(join(cwd, "sibling"), "old");
  const before = await workspaceFingerprint(sub);
  writeFileSync(join(cwd, "sibling"), "new");
  assert.notEqual(before.hash, (await workspaceFingerprint(sub)).hash);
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

test("a non-Git scope cannot satisfy a required check even on successful exit", async (t) => {
  const { home } = fixture(t);
  mkdirSync(home);
  const evidence = createEvidence([], await workspaceFingerprint(home), home, ["true"]);
  const before = await evidence.beforeTool("bash", { command: "true" }, home);
  await evidence.afterTool({ name: "bash", args: { command: "true" }, cwd: home, before,
    result: { exitCode: 0, termination: "completed" } });
  assert.equal((await evidence.result()).checks[0].freshness, "unknown");
});

test("current review compares the chosen turn without rerunning commands or changing history", async (t) => {
  const { cwd, home, run, git } = fixture(t);
  const marker = join(home, "check-ran");
  const command = 'printf X >> "$ARGUS_HOME/check-ran"';
  const srv = await createMockServer((i) => i === 0 ? call("bash", { command }) : [{ content: "private answer" }]);
  t.after(() => srv.close());
  const secret = "private prompt";
  writeFileSync(join(cwd, "tracked"), "initial");
  git("add", "tracked");
  git("commit", "-qm", "initial");
  writeFileSync(join(cwd, "note"), "pre-existing");
  const args = ["--session", "case", "--json"];
  const live = await run(srv.url, ...args, "--verify", command, secret);
  assert.equal(live.code, 0, live.stderr);
  await run(srv.url, ...args, "follow up");
  const file = join(home, "sessions", "case.jsonl");
  const prior = readFileSync(file);
  const offline = (...extra) => run("https://api.openai.com/v1", ...args, ...extra);
  const inspect = (...extra) => offline("--review", "--turn", "1", "--current", ...extra);
  const noChecks = await offline("--review", "--current");
  assert.equal(noChecks.code, 2);
  assert.equal(JSON.parse(noChecks.stdout).current.verification, "unverified");
  const same = await inspect();
  assert.equal(same.code, 0, same.stderr);
  assert.equal(JSON.parse(same.stdout).current.verification, "current");
  const usage = await offline("--usage");
  assert.equal(usage.code, 0, usage.stderr);
  const counts = JSON.parse(usage.stdout);
  assert.equal(counts.requests, 3);
  assert.equal(counts.turns, 2);
  assert.equal(counts.cost.estimatedUsd, null);
  assert.doesNotMatch(usage.stdout, /private|check-ran|ARGUS_HOME/);
  assert.equal(JSON.parse((await offline("--usage", "--turn", "1")).stdout).requests, 2);
  assert.equal((await offline("--usage", "--turn", "3")).code, 1);
  const trail = await offline("--trail");
  assert.equal(trail.code, 0);
  assert.deepEqual(JSON.parse(trail.stdout).turns.map((r) => r.verification), ["passed", "not_requested"]);
  assert.doesNotMatch(trail.stdout, /private|check-ran|ARGUS_HOME/);
  writeFileSync(join(cwd, "note"), "new external content");
  const changed = await inspect();
  assert.equal(changed.code, 2);
  const report = JSON.parse(changed.stdout);
  assert.equal(report.verification, "passed");
  assert.equal(report.current.verification, "stale");
  assert.ok(report.current.changes.includes("untracked"));
  assert.doesNotMatch(changed.stdout, /new external content/);
  git("add", "note");
  writeFileSync(join(cwd, "tracked"), "unstaged change");
  const layers = JSON.parse((await inspect()).stdout).current.changes;
  assert.ok(layers.includes("index") && layers.includes("worktree"));
  const missing = await inspect("--cwd", join(home, "missing"));
  assert.equal(missing.code, 2);
  assert.equal(JSON.parse(missing.stdout).current.verification, "unknown");
  assert.equal((await offline("--review", "--turn", "3")).code, 1);
  assert.equal(readFileSync(marker, "utf8"), "X");
  assert.deepEqual(readFileSync(file), prior);
  assert.equal(srv.calls(), 3);
});

test("external modification after testing but before model handoff cannot certify the turn", async (t) => {
  const { cwd, run } = fixture(t);
  const file = join(cwd, "input");
  writeFileSync(file, "before");
  const srv = await createMockServer((i) => {
    if (!i) return call("bash", { command: "true" });
    writeFileSync(file, "changed by another writer");
    return [{ content: "passed" }];
  });
  t.after(() => srv.close());
  const result = await run(srv.url, "--verify", "true", "--json", "check");
  assert.equal(result.code, 2, result.stderr);
  assert.equal(JSON.parse(result.stdout).checks[0].freshness, "stale");
});

test("review flags stay offline and require a valid turn selector", () => {
  for (const flags of [["--usage"], ["--usage", "--trail"], ["--usage", "--review"], ["--usage", "--stdin"],
    ["--usage", "--current"], ["--usage", "--model", "other"], ["--trail"], ["--current"], ["--turn", "2"], ["--trail", "--review"],
    ["--trail", "--stdin"], ["--trail", "--cwd", "."], ["--review", "--turn", "1.2"],
    ["--review", "--turn", "0"], ["--review", "--current", "do work"]]) {
    const tail = flags.length > 1 ? ["--session", "case"] : [];
    assert.throws(() => parseArgs([...flags, ...tail]));
  }
});
