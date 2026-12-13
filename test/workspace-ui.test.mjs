import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { parseArgs, readStdinPrompt } from "../src/cli.mjs";
import { turnReview, formatReview } from "../src/review.mjs";
import { MinimalTui } from "../src/tui.mjs";
import { gitBadge, workspaceDiff } from "../src/tui/git.mjs";
import { blockLines } from "../src/tui/blocks.mjs";
import { stripAnsi } from "../src/tui/renderers.mjs";
import { createMockServer } from "./helpers/mock-llm.mjs";

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "argus-ui-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const cwd = join(root, "other project");
  mkdirSync(cwd);
  return { root, cwd, git: (...args) => execFileSync("git", args, { cwd, stdio: "ignore" }) };
}

test("stdin is explicit, bounded by bytes and preserves split UTF-8 and line breaks", async () => {
  const bytes = Buffer.from("中文\n");
  assert.equal(await readStdinPrompt([bytes.subarray(0, 1), bytes.subarray(1)], "review"), "review\n\n中文\n");
  await assert.rejects(readStdinPrompt([bytes], "", 6), /exceeds/);
  await assert.rejects(readStdinPrompt(["  \n"]), /no text/);
  await assert.rejects(readStdinPrompt({ isTTY: true }), /piped/);
  for (const args of [["--stdin", "--new"], ["--cwd"], ["--cwd", "--json"], ["--review", "--session", "x", "--stdin"]]) {
    assert.throws(() => parseArgs(args));
  }
});

test("piped CLI input uses launch configuration and read-only tools see the target project", async (t) => {
  const { root, cwd } = fixture(t);
  writeFileSync(join(cwd, "target"), "only in project");
  writeFileSync(join(cwd, ".env"), "ARGUS_MODEL=unexpected\nARGUS_BASE_URL=http://127.0.0.1:1\n");
  const requests = [];
  const srv = await createMockServer((i, body) => {
    requests.push(body);
    if (i === 0) return [{ tool_calls: [{ index: 0, id: "one", function: {
      name: "read", arguments: JSON.stringify({ path: "target" }),
    } }] }];
    return [{ content: "ok" }];
  });
  t.after(() => srv.close());
  writeFileSync(join(root, ".env"), "ARGUS_BASE_URL=" + srv.url + "\nARGUS_MODEL=launch\n");
  const env = { ...process.env, ARGUS_HOME: join(root, "home"), OPENAI_API_KEY: "",
    ARGUS_API_KEY: "", ARGUS_API_STYLE: "chat", ARGUS_MAX_RETRIES: "0" };
  delete env.ARGUS_MODEL;
  delete env.ARGUS_BASE_URL;
  const cli = fileURLToPath(new URL("../src/main.mjs", import.meta.url));
  const report = await new Promise((resolve, reject) => {
    const child = execFile(process.execPath, [cli, "--cwd", "other project", "--read-only", "--stdin", "--json", "review"],
      { env, cwd: root, timeout: 10000 }, (err, stdout) => err ? reject(err) : resolve(stdout));
    child.stdin.end("核对 target");
  });
  assert.equal(JSON.parse(report).answer, "ok");
  assert.equal(requests[0].model, "launch");
  assert.deepEqual(requests[0].tools.map((tool) => tool.function.name), ["read"]);
  assert.match(requests[0].messages.at(-1).content, /review\n\n核对 target/);
  assert.match(requests[1].messages.at(-1).content, /only in project/);
});

test("local diff shows both layers on an unborn branch and preserves literal paths and text", async (t) => {
  const { cwd, git } = fixture(t);
  git("init", "-q");
  assert.equal((await gitBadge(cwd)).dirty, false);
  assert.match(await workspaceDiff(cwd), /No changes/);
  const file = "a  b[1].txt";
  writeFileSync(join(cwd, file), "initial\n");
  git("add", file);
  writeFileSync(join(cwd, file), "**revision**\n");
  writeFileSync(join(cwd, "other"), "untracked body");
  assert.equal((await gitBadge(cwd)).dirtyCount, 2);
  const diff = await workspaceDiff(cwd);
  assert.match(diff, /Staged[\s\S]*\+initial[\s\S]*Unstaged[\s\S]*-initial/);
  assert.match(diff, /\?\? other/);
  assert.doesNotMatch(diff, /untracked body/);
  const tui = new MinimalTui({ model: "mock", readOnlyRoot: cwd }, { initialCwd: cwd });
  tui.width = 70;
  tui.height = 15;
  assert.match(tui.buildFrame().join("\n"), /like to inspect/);
  await tui.runCommand("/diff " + file);
  const block = tui.blocks.at(-1);
  assert.equal(block.kind, "diff");
  assert.doesNotMatch(block.text, /other/);
  assert.match(blockLines(block, 75).map(stripAnsi).join("\n"), /\+\*\*revision\*\*/);
  assert.deepEqual(tui.history, []);
  await tui.runCommand("/diff ../");
  assert.equal(tui.blocks.at(-1).kind, "error");
  assert.equal(tui.mode, "idle");
});

test("an older turn has unknown counts and only local review paths are shortened", (t) => {
  const report = turnReview({ evidence: { files: [
    { tool: "write", path: "/repo/lib/a" }, { tool: "edit", path: "/other/b" },
  ] } });
  assert.equal(report.tools, null);
  assert.match(formatReview(report, "/repo"), /write lib\/a\n- edit \/other\/b/);
  assert.match(formatReview(report), /write \/repo\/lib\/a/);
});

test("a long diff gives a narrowing hint, a queued check stays visible", async (t) => {
  const { cwd, git } = fixture(t);
  git("init", "-q");
  writeFileSync(join(cwd, "big"), "x\n".repeat(2000));
  git("add", "big");
  const text = await workspaceDiff(cwd);
  assert.match(text, /Partial preview/);
  assert.ok(text.split("\n").length < 165);
  const tui = new MinimalTui({ model: "mock" }, { initialCwd: cwd });
  tui.width = 70;
  tui.height = 15;
  await tui.runCommand("/verify node test.mjs");
  assert.match(tui.buildFrame().at(-3), /Verify next turn: node test.mjs/);
  await tui.runCommand("/verify clear");
  assert.doesNotMatch(tui.buildFrame().at(-3), /Verify next turn/);
});

test("per-invocation step limits are positive integers and are irrelevant to offline review", () => {
  assert.equal(parseArgs(["--max-steps", "8", "go"]).maxSteps, 8);
  for (const value of ["", "0", "1.5", "-1", "Infinity", "1e3", "999999999999999999"]) {
    assert.throws(() => parseArgs(["--max-steps", value]), /positive integer/);
  }
  assert.throws(() => parseArgs(["--review", "--session", "task", "--max-steps", "2"]), /no prompt/);
});

test("offline discovery scopes projects without displaying their messages or needing a provider", (t) => {
  const { root, cwd } = fixture(t);
  const env = { PATH: process.env.PATH, ARGUS_HOME: join(root, "home"), ARGUS_BASE_URL: "invalid!" };
  const cli = fileURLToPath(new URL("../src/main.mjs", import.meta.url));
  const run = (...args) => execFileSync(process.execPath, [cli, ...args], { cwd: root, env, encoding: "utf8" });
  assert.deepEqual(JSON.parse(run("--sessions", "--json")), []);
  const dir = join(env.ARGUS_HOME, "sessions");
  mkdirSync(dir, { recursive: true });
  for (const [name, folder] of [["前端", cwd], ["后端", root]]) {
    const rows = [{ type: "cwd", cwd: folder }, { type: "run_start", prompt: "PRIVATE", cwd: folder }];
    writeFileSync(join(dir, name + ".jsonl"), rows.map((row) => JSON.stringify(row)).join("\n"));
  }
  assert.match(run("--version"), /^\d+\.\d+\.\d+\s*$/);
  assert.doesNotMatch(run("--sessions"), /PRIVATE/);
  const found = JSON.parse(run("--sessions", "--cwd", cwd, "--json"));
  assert.deepEqual(found.map((item) => item.name), ["前端"]);
  assert.deepEqual(parseArgs(["--open", "甲", "--open", "乙", "--open", "甲"]).open, [{ name: "甲" }, { name: "乙" }]);
  for (const args of [["--open", "甲", "prompt"], ["--open", "甲", "--session", "乙"],
    ["--sessions", "--verify", "cmd"], ["--open", "../bad"], ["--sessions", "--continue"]]) {
    assert.throws(() => parseArgs(args));
  }
});

test("invalid request limits stop before I/O and still allow offline usage review", async (t) => {
  const { root } = fixture(t);
  const srv = await createMockServer(() => [{ content: "ok" }]);
  t.after(() => srv.close());
  const cli = fileURLToPath(new URL("../src/main.mjs", import.meta.url));
  const env = { ...process.env, ARGUS_HOME: join(root, "home"), ARGUS_API_KEY: "", OPENAI_API_KEY: "",
    ARGUS_BASE_URL: srv.url, ARGUS_API_STYLE: "chat", ARGUS_MODEL: "mock", ARGUS_MAX_REQUEST_CHARS: "18000" };
  const run = (...args) => new Promise((resolve) => {
    execFile(process.execPath, [cli, ...args], { cwd: root, env, timeout: 10000 },
      (error, stdout, stderr) => resolve({ code: error?.code ?? 0, stdout, stderr }));
  });
  assert.equal((await run("--session", "限额", "first")).code, 0);
  env.ARGUS_MAX_REQUEST_CHARS = "10";
  const result = await run("--session", "限额", "keep private");
  assert.equal(result.code, 1);
  assert.match(result.stderr, /ARGUS_MAX_REQUEST_CHARS.*at least 500/);
  assert.doesNotMatch(result.stderr, /keep private/);
  const doctor = await run("doctor");
  assert.equal(doctor.code, 1);
  assert.match(doctor.stdout, /skipped due to configuration error/);
  const usage = await run("--usage", "--session", "限额", "--json");
  assert.equal(usage.code, 0);
  assert.equal(JSON.parse(usage.stdout).requests, 1);
  assert.equal(srv.calls(), 1);
});

test("a shell-selected config skips project and home dotenv, failing closed if missing", async (t) => {
  const { root, cwd } = fixture(t);
  const file = join(root, "trusted config.env");
  const home = join(root, "home");
  mkdirSync(home);
  writeFileSync(join(home, ".env"), "ARGUS_API_KEY=must-not-inherit\nARGUS_MAX_REQUEST_CHARS=10\n");
  writeFileSync(join(cwd, ".env"), "ARGUS_BASE_URL=invalid\nARGUS_ENV_FILE=wrong\n");
  const srv = await createMockServer((_, body, { headers }) => {
    assert.equal(body.model, "chosen");
    assert.equal(headers.authorization, undefined);
    return [{ content: "ok" }];
  });
  t.after(() => srv.close());
  writeFileSync(file, "ARGUS_BASE_URL=" + srv.url + "/chat/completions\nARGUS_MODEL=chosen\n");
  const cli = fileURLToPath(new URL("../src/main.mjs", import.meta.url));
  const run = (path, ...args) => new Promise((resolve) => {
    execFile(process.execPath, [cli, ...args], {
      cwd, env: { PATH: process.env.PATH, ARGUS_HOME: home, ARGUS_ENV_FILE: path },
    }, (err, stdout, stderr) => resolve({ code: err?.code ?? 0, stdout, stderr }));
  });
  assert.equal((await run(file, "doctor", "--session", "project")).code, 1);
  assert.match((await run(file + ".missing", "hi")).stderr, /ARGUS_ENV_FILE/);
  assert.equal(srv.calls(), 0);
  const result = await run(file, "hi");
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.stdout.trim(), "ok");
  assert.equal(srv.calls(), 1);
});

test("named CLI tasks cannot submit, prune or write in a different project by accident", async (t) => {
  const { root, cwd: a } = fixture(t);
  const b = join(root, "项目 乙");
  mkdirSync(b);
  const srv = await createMockServer((i) => i === 1
    ? [{ tool_calls: [{ index: 0, id: "write", function: { name: "write",
      arguments: JSON.stringify({ path: "checklist.txt", content: "only A", ensureFinalNewline: true }) } }] }]
    : [{ content: "done" }]);
  t.after(() => srv.close());
  const home = join(root, "home");
  const cli = fileURLToPath(new URL("../src/main.mjs", import.meta.url));
  const env = { PATH: process.env.PATH, ARGUS_HOME: home, ARGUS_MODEL: "mock", ARGUS_BASE_URL: srv.url };
  const run = (cwd, ...args) => new Promise((resolve) => {
    execFile(process.execPath, [cli, "--session", "订单", ...args], { cwd, env },
      (err, stdout, stderr) => resolve({ code: err?.code ?? 0, stdout, stderr }));
  });
  assert.equal((await run(a, "start")).code, 0);
  const sentinel = join(home, "sessions", "earlier.jsonl");
  writeFileSync(sentinel, "{}\n");
  utimesSync(sentinel, 10, 10);
  env.ARGUS_SESSION_KEEP = "1";
  for (const mode of [[], ["--read-only"], ["--cwd", b]]) {
    const result = await run(b, ...mode, "private task");
    assert.equal(result.code, 1);
    assert.match(result.stderr, /belongs.*--cwd/);
    assert.doesNotMatch(result.stderr, /private task/);
  }
  assert.equal(srv.calls(), 1);
  assert.equal(existsSync(sentinel), true);
  assert.equal(existsSync(join(a, "checklist.txt")), false);
  assert.equal(existsSync(join(b, "checklist.txt")), false);
  delete env.ARGUS_SESSION_KEEP;
  assert.equal((await run(b, "--cwd", a, "write")).code, 0);
  assert.equal(readFileSync(join(a, "checklist.txt"), "utf8"), "only A\n");
  assert.equal(existsSync(join(b, "checklist.txt")), false);
  assert.equal((await run(b, "--review")).code, 0);
  assert.equal(srv.calls(), 3);
  assert.equal((await run(a, "--verify", "node check.mjs", "unfinished")).code, 2);
  assert.equal((await run(b, "--continue")).code, 2);
  assert.equal(srv.calls(), 5);
});
