import { strict as assert } from "node:assert";
import { test } from "node:test";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { Conversation, openConversation } from "../src/core/conversation.mjs";
import { loadSession, Session } from "../src/session/index.mjs";
import { createMockServer } from "./helpers/mock-llm.mjs";

async function fixture(t, script) {
  const previous = process.env.ARGUS_HOME;
  const root = mkdtempSync(join(tmpdir(), "argus-core-"));
  const cwd = join(root, "购物 清单");
  mkdirSync(cwd);
  process.env.ARGUS_HOME = join(root, "state");
  const server = await createMockServer(script);
  t.after(async () => {
    await server.close();
    if (previous === undefined) delete process.env.ARGUS_HOME;
    else process.env.ARGUS_HOME = previous;
    rmSync(root, { recursive: true, force: true });
  });
  const config = { model: "fixture", baseUrl: server.url, apiKey: "fake-key", systemPrompt: "demo", maxRetries: 0 };
  return { config, cwd, server };
}

const call = (name, args) => [{ tool_calls: [{ index: 0, id: "call", function: {
  name, arguments: JSON.stringify(args),
} }] }];

test("a client with no terminal can edit, resume and inspect one structured result", async (t) => {
  const { config, cwd } = await fixture(t, (i) => {
    if (i === 0) return call("read", { path: "sum.mjs" });
    if (i === 1) return call("edit", { path: "sum.mjs", edits: [{ old: "a-b", new: "a+b" }] });
    return [{ content: "已修复" }, { usage: { prompt_tokens: 100, completion_tokens: 3, total_tokens: 103 } }];
  });
  writeFileSync(join(cwd, "sum.mjs"), "export const sum=(a,b)=>a-b;\n");
  const { conversation } = await openConversation(config, { name: "修复", cwd });
  const seen = [];
  const signals = ["SIGTERM", "SIGINT"].map((s) => process.listenerCount(s));
  const { report } = await conversation.submit("修好加法", { onEvent: ({ type }) => seen.push(type) });
  assert.deepEqual(["SIGTERM", "SIGINT"].map((s) => process.listenerCount(s)), signals);
  assert.equal(report.answer, "已修复");
  assert.equal(report.session, "修复");
  assert.deepEqual(report.tools, { calls: 2, errors: 0 });
  assert.equal(report.usage.total_tokens, 103);
  assert.equal(seen.filter((s) => s === "tool_result").length, 2);
  assert.match(readFileSync(join(cwd, "sum.mjs"), "utf8"), /a\+b/);
  const reopened = await openConversation(config, { name: "修复", requireExisting: true });
  assert.deepEqual(reopened.prompts, ["修好加法"]);
  assert.equal(reopened.conversation.cwd, cwd);
  assert.equal(reopened.conversation.lastUsage.prompt_tokens, 100);
  assert.deepEqual(reopened.conversation.turnSizes, conversation.turnSizes);
  assert.doesNotMatch(JSON.stringify(report), /fake-key/);
  await assert.rejects(openConversation(config, { name: "缺失", requireExisting: true }), /not found/);
});

test("conversations can overlap, but the same conversation rejects overlapping submits", async (t) => {
  const { config, cwd } = await fixture(t, (_, body) => [{ content: body.messages.at(-1).content }]);
  const a = new Conversation(config, { cwd });
  const b = new Conversation(config, { cwd });
  await a.setModel("changed");
  assert.equal(b.config.model, "fixture");
  const first = a.submit("苹果");
  await assert.rejects(a.submit("duplicate"), /already running/);
  await assert.rejects(a.setModel("mid-turn"), /active turn/);
  const [apple, pear] = await Promise.all([first, b.submit("梨")]);
  assert.equal(apple.report.answer, "苹果");
  assert.equal(pear.report.answer, "梨");
  assert.equal(a.history.length, 2);
  assert.doesNotMatch(JSON.stringify(b.history), /苹果/);
});

test("the core blocks credential reads without an approval callback and observes denial", async (t) => {
  const requests = [];
  const { config, cwd } = await fixture(t, (i, body) => {
    requests.push(body);
    return i % 2 === 0 ? call("read", { path: ".env" }) : [{ content: "ok" }];
  });
  writeFileSync(join(cwd, ".env"), "fixture-must-stay-local");
  const conversation = new Conversation(config, { cwd });
  const blocked = await conversation.submit("inspect");
  let decision;
  const denied = await conversation.submit("inspect again", {
    authorize: (request) => { decision = request; return false; },
  });
  assert.equal(decision.tool, "read");
  assert.equal(decision.cwd, cwd);
  assert.equal(blocked.report.tools.errors, 1);
  assert.equal(denied.report.tools.errors, 1);
  assert.doesNotMatch(JSON.stringify(requests), /fixture-must-stay-local/);
});

test("a failed save requires reopening and cannot advance the in-memory conversation", async (t) => {
  const { config, cwd, server } = await fixture(t, () => [{ content: "reply" }]);
  const { conversation } = await openConversation(config, { name: "stopped", cwd });
  conversation.session.setConfig = async () => { throw new Error("disk offline"); };
  await assert.rejects(conversation.submit("first"), /disk offline/);
  assert.equal(conversation.activeRunId, null);
  assert.deepEqual(conversation.history, []);
  assert.equal(conversation.recoveryRequired, true);
  await assert.rejects(conversation.submit("second"), /Reopen/);
  assert.equal(server.calls(), 1);
  const { conversation: fresh } = await openConversation(config, { name: "stopped" });
  assert.ok(fresh.continuation?.runId);
  const next = await fresh.submit("", { continueRun: true });
  assert.equal(next.report.outcome, "completed");
  const { turns } = await loadSession("stopped");
  assert.equal(turns[1].parentRunId, turns[0].runId);
});

test("a late correction remains pending after local rejection and crosses over to headless once", async (t) => {
  const requests = [];
  const { config, cwd } = await fixture(t, (_, body) => {
    requests.push(body);
    return [{ content: "ok" }];
  });
  const { conversation } = await openConversation(config, { name: "互通", cwd });
  await conversation.submit("first", { onStarted: () => conversation.steer("保留用户的改动") });
  assert.equal(conversation.pendingSteering.length, 1);
  const { runHeadless } = await import("../src/headless.mjs");
  const options = { session: new Session("互通", config), stdout() {}, stderr() {} };
  const oldExitCode = process.exitCode;
  t.after(() => { process.exitCode = oldExitCode; });
  await runHeadless({ ...config, maxRequestChars: 500 }, "rejected", options);
  assert.equal((await loadSession("互通")).meta.pendingSteering.length, 1);
  await runHeadless(config, "second", options);
  assert.equal((await loadSession("互通")).meta.pendingSteering.length, 0);
  await runHeadless(config, "third", options);
  assert.equal(requests[1].messages.at(-1).content, "保留用户的改动\nsecond");
  assert.equal(requests[2].messages.at(-1).content, "third");
  assert.doesNotMatch(JSON.stringify(requests), /rejected/);
});

test("events and local client annotations cannot add display-only content to the saved transcript", async (t) => {
  let addNote;
  const { config, cwd } = await fixture(t, () => {
    addNote();
    return [{ content: "recorded" }];
  });
  const { MinimalTui } = await import("../src/tui.mjs");
  const { conversation } = await openConversation(config, { name: "界面", cwd });
  const tab = new MinimalTui(config, { conversation, sessionName: "界面" });
  addNote = () => tab.pushBlock({ kind: "local", text: "LOCAL_VIEW_ONLY" });
  tab.editor.buffer = "example";
  await tab.submit();
  assert.ok(tab.blocks.some((b) => b.text === "LOCAL_VIEW_ONLY"));
  const { turns } = await loadSession("界面");
  assert.deepEqual(turns[0].blocks.map((b) => b.kind), ["user", "assistant", "timing"]);
  assert.doesNotMatch(JSON.stringify(turns), /LOCAL_VIEW_ONLY/);
});

test("a stored task cannot move across unrelated project folders or read-only roots", async (t) => {
  const { config, cwd, server } = await fixture(t, () => [{ content: "ok" }]);
  const { conversation } = await openConversation(config, { name: "test", cwd });
  await conversation.submit("first");
  const other = join(cwd, "..", "other");
  mkdirSync(other);
  await assert.rejects(openConversation(config, { name: "test", cwd: other }), /belongs to/);
  await assert.rejects(openConversation({ ...config, readOnlyRoot: other }, { name: "test" }), /belongs to/);
  assert.equal(server.calls(), 1);
});

test("a pending model change cannot silently switch a submitted task to another model", async () => {
  let release;
  const session = { setModel: () => new Promise((resolve) => { release = resolve; }) };
  const conversation = new Conversation({ model: "current" }, { session });
  const change = conversation.setModel("chosen");
  assert.equal(conversation.config.model, "current");
  await assert.rejects(conversation.submit("start"), /model change is already running/);
  release();
  await change;
  assert.equal(conversation.config.model, "chosen");
});
