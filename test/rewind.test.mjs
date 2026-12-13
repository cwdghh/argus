import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { readReview, readTrail, readUsage } from "../src/history.mjs";
import { loadSession } from "../src/session/index.mjs";
import { dispWidth, stripAnsi } from "../src/tui/renderers.mjs";
import { createTerminalTabs } from "../src/tui/start.mjs";
import { createMockServer } from "./helpers/mock-llm.mjs";

async function setup(t, script) {
  const cwd = mkdtempSync(join(tmpdir(), "argus-rewind-"));
  const old = process.env.ARGUS_HOME;
  process.env.ARGUS_HOME = join(cwd, "state");
  const bodies = [];
  const server = await createMockServer((i, body) => {
    bodies.push(body);
    return script?.(i, body) ?? [{ content: "reply-" + i },
      { usage: { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 } }];
  });
  t.after(async () => {
    await server.close();
    if (old == null) delete process.env.ARGUS_HOME;
    else process.env.ARGUS_HOME = old;
    rmSync(cwd, { recursive: true, force: true });
  });
  const reopen = async () => {
    const tabs = await createTerminalTabs({ model: "fixture", systemPrompt: "test", baseUrl: server.url,
      apiKey: "", maxRetries: 0 }, { sessionName: "验收", cwd });
    tabs.active.refreshGitStatus = () => {};
    return tabs.active;
  };
  return { tab: await reopen(), reopen, bodies, cwd };
}

async function send(tab, text) {
  tab.editor.buffer = text;
  tab.editor.cursor = text.length;
  await tab.submit();
}

const esc = (tab) => tab.runAction({ type: "escape" });
const twice = (tab) => tab.onData(Buffer.from("\x1b\x1b"));

test("double Esc restores a whole turn to edit and keeps files, draft and lifetime usage", async (t) => {
  const { tab, reopen, bodies, cwd } = await setup(t, (i) => i === 1 ? [
    { tool_calls: [{ index: 0, id: "id", function: { name: "write", arguments:
      JSON.stringify({ path: "kept", content: "yes", ensureFinalNewline: true }) } }] },
    { usage: { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 } },
  ] : undefined);
  await send(tab, "第一轮");
  await tab.runCommand("/verify node check.mjs");
  const prompt = "第二轮修改 👨‍👩‍👧‍👦";
  await send(tab, prompt);
  await send(tab, "第三轮");
  const log = () => readFileSync(tab.session.file, "utf8");
  const previous = log();
  tab.insertText("my unsent draft");
  twice(tab);
  assert.equal(tab.rewindIndex, 2);
  tab.onData(Buffer.from("\x1b[A"));
  for (const width of [28, 40, 80]) {
    tab.width = width;
    const rows = tab.buildFrame().map(stripAnsi);
    assert.match(rows.join("\n"), /▸ 第二轮修改/);
    assert.ok(rows.every((row) => dispWidth(row) <= width));
  }
  await tab.runAction({ type: "enter" });
  assert.equal(tab.editor.buffer, prompt);
  assert.equal(tab.editor.history.at(-1), "my unsent draft");
  assert.equal(tab.history.length, 2);
  assert.deepEqual(tab.conversation.turnSizes, [2]);
  assert.equal(readFileSync(join(cwd, "kept"), "utf8"), "yes\n");
  assert.ok(log().startsWith(previous));
  assert.equal(bodies.length, 4);
  assert.equal((await readUsage("验收")).report.totals.total_tokens, 48);
  assert.deepEqual((await readTrail("验收")).turns.map((r) => !!r.rewound), [false, true, true]);
  assert.equal((await readReview("验收")).report.answer, "reply-0");
  assert.equal((await readReview("验收", { number: 2 })).report.rewound, true);
  const next = await reopen();
  assert.equal(next.editor.buffer, prompt);
  assert.deepEqual(next.history, tab.history);
  assert.equal(next.conversation.continuation, null);
  await send(next, "new direction");
  const last = JSON.stringify(bodies.at(-1));
  assert.match(last, /第一轮/);
  assert.doesNotMatch(last, /第二轮|第三轮|reply-2|node check.mjs|my unsent draft/);
  assert.equal((await readReview("验收")).report.answer, "reply-4");
  assert.equal((await readUsage("验收")).report.totals.total_tokens, 60);
  assert.equal((await reopen()).editor.buffer, "");
  await next.runCommand("/rewind");
  assert.match(next.buildFrame().map(stripAnsi).join("\n"), /Rewind #4/);
  next.runAction({ type: "home" });
  await next.runAction({ type: "enter" });
  assert.equal((await loadSession("验收")).turns.length, 0);
  assert.equal((await reopen()).editor.buffer, "第一轮");
  await assert.rejects(readReview("验收"), /No active turn/);
});

test("single Esc keeps existing priorities, double Esc is timed, and cancel is free", async (t) => {
  const { tab, bodies } = await setup(t);
  await send(tab, "一个问题");
  const original = readFileSync(tab.session.file, "utf8");
  let now = 10;
  tab.now = () => now;
  esc(tab);
  now += 800;
  esc(tab);
  assert.equal(tab.rewindIndex, undefined);
  tab.insertText("draft");
  esc(tab);
  assert.equal(tab.rewindIndex, undefined);
  now += 200;
  esc(tab);
  assert.equal(tab.rewindIndex, 0);
  tab.pasteLiteral("\r");
  tab.insertText("\r\r");
  esc(tab);
  assert.equal(tab.editor.buffer, "draft");
  const decision = tab.confirm({ tool: "bash", command: "review" });
  twice(tab);
  assert.equal(await decision, false);
  tab.mode = "idle"; // local confirmation owner returns to idle
  assert.equal(tab.rewindIndex, null);
  tab.onData(Buffer.from("\x1b"));
  await delay(85);
  tab.onData(Buffer.from("\x1b"));
  await delay(85);
  assert.equal(tab.rewindIndex, 0);
  tab.insertText("\x03");
  assert.equal(tab.rewindIndex, null);
  tab.onData(Buffer.from("\x1b\x1b[200~paste\rmore\x1b[201~"));
  assert.equal(tab.editor.buffer, "draftpaste\nmore");
  assert.equal(bodies.length, 1);
  assert.equal(readFileSync(tab.session.file, "utf8"), original);
});

test("a stale rewind is rejected without concealing a different writer's work", async (t) => {
  const { tab, reopen } = await setup(t);
  await send(tab, "original");
  const other = await reopen();
  twice(tab);
  await send(other, "later");
  await tab.runAction({ type: "enter" });
  assert.equal(tab.recoveryRequired, true);
  assert.equal((await loadSession("验收")).turns.length, 2);
  assert.match(tab.blocks.at(-1).text, /another terminal/);
});

test("rewind blocks unresolved work and never submits bursts", async (t) => {
  const { tab, bodies, reopen } = await setup(t);
  await send(tab, "initial");
  await send(tab, "later");
  tab.onData(Buffer.from("\x1b\x1b\r"));
  while (tab.transition) await delay(5);
  tab.onData(Buffer.from("\r"));
  assert.equal(bodies.length, 2);
  assert.equal(tab.editor.buffer, "later");
  const session = tab.session;
  await session.beginRun({ runId: "crash", prompt: "unfinished", cwd: tab.cwd });
  await session.leaveRunUnfinished();
  const unsafe = await reopen();
  await assert.rejects(unsafe.conversation.rewind(unsafe.conversation.choices[0].runId), /recovery/);
  assert.equal((await loadSession("验收")).turns.length, 2);
});

test("rewind invalidates the old context digest on disk and in the next model request", async (t) => {
  const { tab, bodies, reopen } = await setup(t);
  const core = tab.conversation;
  await core.submit("EXCLUDED " + "题".repeat(4000));
  await core.submit("middle");
  await core.submit("compact", { compactAtTokens: 1, keepTurns: 1 });
  assert.ok(core.contextRevision?.coveredMessages);
  await core.rewind(core.choices[0].runId);
  assert.equal(core.contextRevision, null);
  const next = await reopen();
  assert.equal(next.conversation.contextRevision, null);
  await send(next, "replacement");
  assert.deepEqual(bodies.at(-1).messages.map((item) => item.content), ["test", "replacement"]);
});

test("40-column picker distinguishes Chinese requests with the same long introduction", async (t) => {
  const { tab } = await setup(t);
  const opening = "相同的项目背景与注意事项".repeat(100);
  await send(tab, opening + "只修改后端");
  await send(tab, opening + "只修改前端");
  tab.width = 40;
  tab.height = 12;
  twice(tab);
  const lines = tab.buildFrame().map(stripAnsi);
  assert.ok(lines.every((line) => dispWidth(line) <= 40));
  assert.match(lines.join(""), /Rewind #2/);
  assert.match(lines.join(""), /只修改后端/);
  assert.match(lines.join("").replace(/\s/g, ""), /只修改前端/);
});
