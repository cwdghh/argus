import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runTurn } from "../src/agent.mjs";
import { findTool } from "../src/tools.mjs";
import { createMockServer } from "./helpers/mock-llm.mjs";
import { parseArgs } from "../src/cli.mjs";
import { MinimalTui } from "../src/tui.mjs";
import { loadSession, Session } from "../src/session/index.mjs";
import { previewResult } from "../src/format.mjs";

function fixture(t) {
  const outer = mkdtempSync(join(tmpdir(), "argus-inspection-"));
  t.after(() => rmSync(outer, { recursive: true, force: true }));
  const cwd = join(outer, "project");
  mkdirSync(cwd);
  mkdirSync(join(cwd, "src"));
  writeFileSync(join(cwd, "src", "a"), "hello");
  writeFileSync(join(outer, "private"), "SENSITIVE");
  writeFileSync(join(cwd, ".env"), "SENSITIVE");
  writeFileSync(join(cwd, ".env.example"), "example");
  symlinkSync("../private", join(cwd, "outside"));
  symlinkSync(".env", join(cwd, "indirect"));
  return cwd;
}

test("directory paging is bounded, visits each visible entry once and never follows links", async (t) => {
  const cwd = fixture(t);
  const entries = [];
  let offset = 1;
  do {
    const page = await findTool("read").execute({ path: ".", limit: 2, offset }, { cwd, readOnlyRoot: cwd });
    assert.ok(page.entries.length <= 2);
    assert.ok(previewResult(page).includes(page.entries[0]));
    entries.push(...page.entries);
    offset = page.nextOffset;
  } while (offset);
  assert.deepEqual(entries.sort(), [".env.example", "indirect@", "outside@", "src/"]);
  const read = (path) => findTool("read").execute({ path }, { cwd, readOnlyRoot: cwd });
  for (const path of [".env", "../private", "outside", "indirect"]) {
    const result = await read(path);
    assert.equal(result.error, true);
    assert.doesNotMatch(JSON.stringify(result), /SENSITIVE/);
  }
  assert.match((await read("src/a")).numberedText, /hello/);
});

test("read-only enforces the advertised surface before approval or tool intent", async (t) => {
  const cwd = fixture(t);
  const calls = [["bash", { command: "echo no > src/a" }], ["edit", { path: "src/a", edits: [{ old: "hello", new: "no" }] }],
    ["write", { path: "src/a", content: "no", overwrite: true, ensureFinalNewline: false }], ["read", { path: "." }]];
  const requests = [];
  const server = await createMockServer((i, body) => {
    requests.push(body);
    if (!calls[i]) return [{ content: "done" }];
    const [name, args] = calls[i];
    return [{ tool_calls: [{ index: 0, id: "id" + i, function: { name, arguments: JSON.stringify(args) } }] }];
  });
  t.after(() => server.close());
  const config = { baseUrl: server.url, apiKey: "", model: "mock", readOnlyRoot: cwd };
  const intents = [];
  const result = await runTurn(config, [], "inspect", undefined, {
    cwd, authorize: async () => true,
    onCheckpoint: async (item) => { if (item.kind === "tool_intent") intents.push(item.tool); },
  });
  assert.equal(result.outcome, "completed");
  assert.deepEqual(intents, ["read"]);
  assert.equal(requests.length, 5);
  for (const body of requests) assert.deepEqual(body.tools.map((tool) => tool.function.name), ["read"]);
  assert.deepEqual(result.toolAttempts.map((step) => step.resultError), [true, true, true, false]);
  assert.equal(readFileSync(join(cwd, "src/a"), "utf8"), "hello");
  assert.equal(parseArgs(["--read-only", "explain"]).readOnly, true);
  assert.throws(() => parseArgs(["--read-only", "explain", "--check", "ls"]), /cannot run/);
  const ui = new MinimalTui(config, { initialCwd: cwd });
  ui.width = 80;
  assert.match(ui.header(), /read-only/);
  await ui.runCommand("/check ls");
  assert.deepEqual(ui.checkCommands, []);
});

test("switching inspection mode records the actual tool surface on journaled runs", async (t) => {
  const cwd = fixture(t);
  const old = process.env.ARGUS_HOME;
  process.env.ARGUS_HOME = join(cwd, ".argus-test");
  t.after(() => { if (old == null) delete process.env.ARGUS_HOME; else process.env.ARGUS_HOME = old; });
  let run = 0;
  for (const config of [{}, { readOnlyRoot: cwd }, {}]) {
    const session = new Session("inspection-surface", config);
    const runId = "inspection-" + ++run;
    await session.beginRun({ runId, prompt: "inspect", cwd, model: "mock" });
    await session.endRun(runId, { messages: [], blocks: [] });
    const saved = await loadSession(session.name);
    assert.deepEqual(saved.meta.tools.map((tool) => tool.name),
      config.readOnlyRoot ? ["read"] : ["read", "write", "edit", "bash"]);
  }
});

test("shell children do not inherit provider keys", async (t) => {
  const cwd = fixture(t);
  for (const key of ["OPENAI_API_KEY", "ARGUS_API_KEY", "ANTHROPIC_API_KEY"]) {
    const prior = process.env[key];
    t.after(() => { if (prior == null) delete process.env[key]; else process.env[key] = prior; });
    process.env[key] = "fixture-only";
  }
  const result = await findTool("bash").execute({ command: 'test -z "$OPENAI_API_KEY$ARGUS_API_KEY$ANTHROPIC_API_KEY" && echo clean' }, { cwd });
  assert.equal(result.stdout.trim(), "clean");
  assert.equal(process.env.OPENAI_API_KEY, "fixture-only");
});
