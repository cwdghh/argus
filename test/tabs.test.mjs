import { createTerminalTabs } from "../src/tui/start.mjs";
import { parseArgs } from "../src/cli.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MinimalTui } from "../src/tui.mjs";
import { TerminalTabs } from "../src/tui/tabs.mjs";
import { dispWidth, stripAnsi } from "../src/tui/renderers.mjs";
import { stopOnSignal } from "../src/tui/lifecycle.mjs";
import { Session, loadSession, checkProject } from "../src/session/index.mjs";
import { createMockServer } from "./helpers/mock-llm.mjs";

async function fixture(t, settings = {}) {
  const root = await realpath(await mkdtemp(join(tmpdir(), "argus-tabs-")));
  const old = process.env.ARGUS_HOME;
  process.env.ARGUS_HOME = root;
  t.after(async () => {
    if (old == null) delete process.env.ARGUS_HOME;
    else process.env.ARGUS_HOME = old;
    await rm(root, { recursive: true, force: true });
  });
  const a = join(root, "甲");
  const b = join(root, "项目 乙");
  for (const cwd of [a, b]) await mkdir(cwd);
  const make = (name, cwd, readOnlyRoot) => {
    const cfg = { model: "mock", maxRetries: 0, ...settings, readOnlyRoot };
    const session = new Session(name, cfg).restoreMetadata(null);
    const tab = new MinimalTui(cfg, { session, sessionName: name, initialCwd: cwd });
    tab.refreshGitStatus = () => {};
    return tab;
  };
  const first = make("甲", a);
  const tabs = new TerminalTabs(first, async (name, path, current, root) => make(name, path ?? current, root));
  return { tabs, first, a, b };
}

test("two overlapping turns read their own project and finish in reverse order", { timeout: 10000 }, async (t) => {
  const start = Promise.withResolvers();
  const release = Promise.withResolvers();
  const server = await createMockServer(async (index, { messages }) => {
    const last = messages.at(-1);
    if (last.role === "tool") return [{ content: JSON.parse(last.content).numberedText }];
    if (last.content === "first") {
      start.resolve();
      await release.promise;
    }
    return [{ tool_calls: [{ index: 0, id: "shared-id", function: {
      name: "read", arguments: JSON.stringify({ path: "线索.txt" }),
    } }] }];
  });
  t.after(() => { release.resolve(); server.close(); });
  const { tabs, first, a, b } = await fixture(t, { baseUrl: server.url, apiKey: "local" });
  await writeFile(join(a, "线索.txt"), "苹果");
  await writeFile(join(b, "线索.txt"), "橘子");
  first.insertText("first");
  const active = first.submit();
  await start.promise;
  try {
    first.insertText("/open 乙 ../项目 乙");
    await first.submit();
    const second = tabs.active;
    assert.notEqual(first, second);
    assert.equal(second.cwd, b);
    second.insertText("second");
    await second.submit();
    assert.equal(second.mode, "idle");
    assert.equal(first.mode, "working");
    assert.match(tabs.exitBlocker(), /甲/);
    assert.match(second.history.at(-1).content, /橘子/);
    second.insertText("草稿");
  } finally {
    release.resolve();
    await active;
  }
  assert.equal(first.unread, "completed");
  assert.match(first.history.at(-1).content, /苹果/);
  const one = await loadSession("甲");
  const two = await loadSession("乙");
  assert.equal(one.meta.cwd, a);
  assert.equal(two.meta.cwd, b);
  assert.doesNotMatch(JSON.stringify(one), /橘子|\/open/);
  assert.doesNotMatch(JSON.stringify(two), /苹果/);
  tabs.active.insertText("\x14");
  tabs.active.insertText("1");
  assert.equal(tabs.active, first);
  assert.ok(tabs.exitBlocker());
  assert.equal(tabs.items[1].editor.buffer, "草稿");
});

test("switching tabs isolates approvals, checks, drafts, history and model choice", async (t) => {
  const { first, tabs } = await fixture(t);
  first.verifyCommands = ["npm test"];
  first.editor.insert("草稿甲");
  const decision = first.confirm({ tool: "bash", command: "review" });
  first.insertText("\x14");
  first.pasteLiteral("y");
  assert.ok(first.pendingConfirm);
  first.runAction({ type: "escape" });
  await tabs.open(first, "乙");
  const second = tabs.active;
  assert.match(stripAnsi(second.header()), /approval/);
  second.config.model = "other";
  second.insertText("y");
  assert.equal(second.editor.buffer, "y");
  assert.ok(first.pendingConfirm);
  assert.deepEqual(second.verifyCommands, []);
  assert.equal(first.config.model, "mock");
  second.insertText("\x14");
  const picker = second.buildFrame().map(stripAnsi).join("\n");
  assert.match(picker, /approve\?/);
  second.insertText("\r");
  assert.equal(tabs.active, first);
  first.insertText("n");
  assert.equal(await decision, false);
  assert.equal(first.editor.buffer, "草稿甲");
  assert.deepEqual(first.verifyCommands, ["npm test"]);
});

test("tab selection refuses path mismatches, duplicate names and read-only expansion", async (t) => {
  const { first, tabs, a, b } = await fixture(t);
  await assert.rejects(tabs.open(first, "甲", b), /belongs/);
  assert.throws(() => checkProject(a, b), /belongs/);
  first.config.readOnlyRoot = a;
  await assert.rejects(tabs.open(first, "乙", b), /Read-only/);
  await assert.rejects(tabs.open(first, "../../bad"), /invalid/);
  assert.equal(tabs.items.length, 1);
  assert.equal(tabs.active, first);
  await tabs.open(first, "乙", a);
  await tabs.active.runCommand("/open 甲");
  assert.equal(tabs.active, first);
  assert.equal(tabs.items.length, 2);
  tabs.close(first);
  assert.equal(tabs.active.sessionName, "乙");
  assert.throws(() => tabs.close(tabs.active), /last tab/);
});

test("a stale terminal cannot append or amend metadata after another writer commits", async (t) => {
  const { first, a } = await fixture(t);
  const writer = first.session;
  const other = () => new Session("甲", first.config);
  const fresh = other().restoreMetadata(null);
  await writer.setCwd(a);
  const args = { prompt: "hi", model: "mock", cwd: a, runId: "one" };
  await assert.rejects(fresh.beginRun(args), { code: "STALE_SESSION" });
  const old = other().restoreMetadata((await loadSession("甲")).meta);
  await writer.beginRun(args);
  await writer.endRun("one", { messages: [], blocks: [] });
  await assert.rejects(old.setModel("other"), { code: "STALE_SESSION" });
  await assert.rejects(old.beginRun(args), { code: "STALE_SESSION" });
  await writer.beginRun({ ...args, runId: "two" });
  await writer.endRun("two", { messages: [], blocks: [] });
  assert.equal((await loadSession("甲")).turns.length, 2);
});

test("same-name recovery reloads the saved prefix and Chinese references complete inline", async (t) => {
  const { first, a } = await fixture(t);
  first.recoveryRequired = true;
  first.resumeSession = async () => ({ sessionName: "甲", cwd: a, history: [{ role: "user", content: "saved" }] });
  await first.runCommand("/resume 甲");
  assert.equal(first.recoveryRequired, false);
  assert.equal(first.editor.history[0], "saved");
  await writeFile(join(a, "发票 说明.md"), "");
  for (const prefix of ["请看", "请看："]) {
    first.editor.buffer = "";
    first.editor.cursor = 0;
    first.insertText(prefix + "@发");
    first.completePath();
    assert.equal(first.editor.buffer, prefix + '@"发票 说明.md" ');
  }
  first.insertText("a@发");
  assert.equal(first.suggestion, null);
});

test("SIGTERM cancels every running tab and resolves pending approvals", async (t) => {
  const { tabs, first } = await fixture(t);
  await tabs.open(first, "乙");
  let count = 0;
  for (const tab of tabs.items) {
    tab.mode = "working";
    tab.abortController = { abort() { count++; tab.abortController = null; } };
  }
  const decision = first.confirm("approve");
  await stopOnSignal(tabs.active, async () => {});
  assert.equal(await decision, false);
  assert.equal(count, 2);
});

test("batched tab keys cannot submit a draft, approve a command or leak a digit", async (t) => {
  const { first, tabs } = await fixture(t);
  first.editor.insert("甲草稿");
  await tabs.open(first, "乙");
  const second = tabs.active;
  second.editor.insert("乙草稿");
  for (const tab of tabs.items) tab.submit = () => assert.fail("unexpected submission");
  second.onData(Buffer.from("\x141\r"));
  assert.equal(tabs.active, first);
  first.onData(Buffer.from("\x14"));
  first.onData(Buffer.from("2\r"));
  assert.equal(tabs.active, second);
  assert.equal(first.editor.buffer, "甲草稿");
  assert.equal(second.editor.buffer, "乙草稿");
  const approval = first.confirm("needs approval");
  second.onData(Buffer.from("\x141y"));
  assert.ok(first.pendingConfirm);
  first.resolveConfirm(false);
  assert.equal(await approval, false);
});

test("stale turn reload restores an unsent draft and both check queues without replay", async (t) => {
  const { first, a } = await fixture(t, { baseUrl: "http://127.0.0.1:1" });
  const rival = new Session("甲", first.config);
  await rival.setCwd(a);
  first.verifyCommands = ["npm test"];
  first.checkCommands = ["npm run check"];
  first.insertText("我的未发送草稿");
  await first.submit();
  assert.ok(first.recoveryRequired);
  first.resumeSession = async () => ({ sessionName: "甲", cwd: a, session: rival });
  await first.runCommand("/resume 甲");
  assert.equal(first.editor.buffer, "我的未发送草稿");
  assert.equal(first.editor.history.at(-1), "我的未发送草稿");
  assert.deepEqual(first.verifyCommands, ["npm test"]);
  assert.deepEqual(first.checkCommands, ["npm run check"]);
  assert.equal((await loadSession("甲")).turns.length, 0);
});

test("deletion binds to the confirmed revision and checks open tabs again", async (t) => {
  const { deleteSession, deletionStamp } = await import("../src/session/index.mjs");
  const { first, tabs, a } = await fixture(t);
  const target = new Session("待复核", first.config);
  await target.setCwd(a);
  const expected = await deletionStamp(target.name);
  await target.setModel("changed");
  await assert.rejects(deleteSession(target.name, { expected }), /changed/);
  first.deletionStamp = deletionStamp;
  first.deleteSession = (name, exclude, expected) => deleteSession(name, { expected, exclude });
  const shown = Promise.withResolvers();
  const decision = Promise.withResolvers();
  first.confirm = () => { shown.resolve(); return decision.promise; };
  const result = first.runCommand("/delete 待复核");
  await shown.promise;
  await tabs.open(first, target.name);
  tabs.focus(first);
  decision.resolve(true);
  await result;
  assert.match(first.blocks.at(-1).text, /another tab/);
  assert.equal((await loadSession(target.name)).meta.model, "changed");
});

test("aliases of a session file share one tab and cannot bypass delete protection", async (t) => {
  const { link } = await import("node:fs/promises");
  const { sessionsDir, deleteSession } = await import("../src/session/index.mjs");
  const { first, tabs, a } = await fixture(t);
  await first.session.setCwd(a);
  await link(first.session.file, join(sessionsDir(), "alias.jsonl"));
  await tabs.open(first, "alias");
  assert.equal(tabs.items.length, 1);
  assert.equal(tabs.active, first);
  await assert.rejects(deleteSession("alias", { exclude: first.sessionName }), /active/);
  assert.ok(await loadSession("甲"));
});

for (const command of ["/new 新任务", "/open 甲", "/resume 甲", "/close", "/tabs"]) {
  test("typeahead after " + command + " stays local until a separate submit", async (t) => {
    const { first, tabs, a } = await fixture(t);
    await tabs.open(first, "乙");
    const second = tabs.active;
    // Start at a visible prompt. Input during the switch itself is covered separately.
    tabs.awaitingPaint = false;
    second.newSession = async (name) => ({
      sessionName: name, cwd: a, session: new Session(name, second.config).restoreMetadata(null),
    });
    second.resumeSession = async () => assert.fail("should focus the existing tab");
    const old = [first, second];
    for (const tab of old) {
      tab.session.beginRun = () => assert.fail("request reached the writer");
    }
    const task = "还没准备发🦊";
    second.onData(Buffer.from(command + "\r" + task + "\r"));
    for (let i = 0; second.transition && i < 100; i++) await new Promise((resolve) => setTimeout(resolve, 5));
    assert.ok(!second.transition);
    for (const tab of old) {
      assert.equal(tab.mode, "idle");
      assert.equal(tab.history.length, 0);
      assert.equal(tab.blocks.filter((b) => b.kind === "user").length, 0);
    }
    assert.equal(await loadSession("甲"), null);
    assert.equal(await loadSession("乙"), null);
    assert.equal(await loadSession("新任务"), null);
    if (command === "/tabs") {
      assert.notEqual(tabs.selected, null);
      assert.equal(second.editor.history.at(-1), task);
    } else {
      assert.equal(tabs.active.sessionName, command.startsWith("/new") ? "新任务" : "甲");
      assert.equal(tabs.active.editor.buffer, task);
    }
  });
}

test("tab picker fits compact screens and exit protects outstanding recovery", async (t) => {
  const { dispWidth } = await import("../src/tui/renderers.mjs");
  const { first, tabs } = await fixture(t);
  first.unsent = { text: "草稿", verify: ["npm test"] };
  first.recoveryRequired = true;
  for (let i = 0; i < 12; i++) await tabs.open(tabs.active, "数据核对" + i);
  assert.match(tabs.exitBlocker(), /甲/);
  assert.throws(() => tabs.close(first), /unsent/);
  tabs.picker();
  for (const width of [16, 22, 38, 48, 64, 92, 160]) {
    for (const height of [5, 8, 10, 16, 30]) {
      const { rows, inputRow } = tabs.frame(width, height);
      assert.equal(rows.length, height);
      assert.match(stripAnsi(rows[inputRow]), /▸/);
      assert.ok(rows.every((row) => dispWidth(stripAnsi(row)) <= width));
    }
  }
});

test("an unavailable stale session can transfer an unsent draft to a new name", async (t) => {
  const { first, a } = await fixture(t);
  first.unsent = { text: "原始草稿", checks: [], verify: ["npm test"] };
  first.recoveryRequired = true;
  first.newSession = async (name, cwd) => ({ sessionName: name, cwd });
  await first.runCommand("/new 新名");
  assert.equal(first.cwd, a);
  assert.equal(first.sessionName, "新名");
  assert.equal(first.editor.buffer, "原始草稿");
  assert.deepEqual(first.verifyCommands, ["npm test"]);
  assert.equal(first.history.length, 0);
});

test("every byte split across Ctrl+T holds typeahead apart from the destination draft", async (t) => {
  const { tabs, first } = await fixture(t);
  await tabs.open(first, "乙");
  const other = tabs.active;
  const task = "输入🦊中文";
  for (const target of tabs.items) target.submit = () => assert.fail("must not send before display");
  for (const previous of ["", "乙预存草稿"]) {
    const bytes = Buffer.from("\x142" + task + "\r");
    for (let i = 0; i <= bytes.length; i++) {
      tabs.focus(first);
      tabs.awaitingPaint = false;
      other.editor.history = [];
      other.editor.buffer = previous;
      other.editor.cursor = previous.length;
      for (const chunk of [bytes.subarray(0, i), bytes.subarray(i)]) tabs.active.onData(chunk);
      assert.equal(tabs.active, other, "focus after split " + i);
      assert.equal(other.editor.buffer, previous || task, "editor after split " + i);
      assert.deepEqual(other.editor.history, previous ? [task] : [], "recall after split " + i);
      assert.equal(first.editor.buffer, "");
    }
  }
});

test("a second terminal read before painting /open cannot send the target draft", async (t) => {
  const { tabs, first } = await fixture(t);
  await tabs.open(first, "乙");
  const other = tabs.active;
  other.editor.insert("原有输入");
  tabs.focus(first);
  tabs.awaitingPaint = false;
  first.onData(Buffer.from("/open 乙\r"));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(tabs.active, other);
  other.submit = () => assert.fail("unseen draft submitted");
  other.onData(Buffer.from("随后输入\r"));
  assert.equal(other.editor.buffer, "原有输入");
  assert.deepEqual(other.editor.history, ["随后输入"]);
  other.historyUp();
  assert.equal(other.editor.buffer, "随后输入");
  other.historyDown();
  assert.equal(other.editor.buffer, "原有输入");
});

test("split paste after switching stays literal and cannot approve a pending action", async (t) => {
  const { tabs, first } = await fixture(t);
  await tabs.open(first, "乙");
  const other = tabs.active;
  const decision = other.confirm("review the command");
  tabs.focus(first);
  tabs.awaitingPaint = false;
  first.onData(Buffer.from("\x142\x1b[200~"));
  other.onData(Buffer.from("y\r\x1b[201~\r"));
  assert.ok(other.pendingConfirm);
  assert.equal(other.editor.buffer, "");
  assert.deepEqual(other.editor.history, ["y\n"]);
  other.resolveConfirm(false);
  assert.equal(await decision, false);
  assert.equal(first.terminalInput, other.terminalInput);
  assert.equal(tabs.input.pending, false);
});

test("failed switches keep the destination error and quarantine rapid input from Return", async (t) => {
  const { first, tabs } = await fixture(t);
  first.onData(Buffer.from("/open 新项目 ../不存在\r只给新项目\r"));
  while (first.transition) await new Promise((resolve) => setImmediate(resolve));
  assert.equal(tabs.active, first);
  assert.equal(first.editor.buffer, "");
  assert.match(first.tabError, /Switch failed.*甲.*ENOENT/);
  first.onData(Buffer.from("的数据\r"));
  assert.equal(first.editor.history.at(-1), "只给新项目的数据");
  tabs.awaitingPaint = false;
  first.onData(Buffer.from("\r"));
  assert.equal(first.mode, "idle");
  assert.equal(first.history.length, 0);
  assert.equal(await loadSession("甲"), null);
  first.historyUp();
  assert.equal(first.editor.buffer, "只给新项目的数据");
});

test("bracketed paste preserves indentation during both keyboard and command switches", async (t) => {
  const { first, tabs } = await fixture(t);
  await tabs.open(first, "乙");
  const second = tabs.active;
  const text = "\n第一行\n\t第二行🦊\n";
  for (const keys of ["\x14\x14", "/open 乙\r"]) {
    tabs.focus(first);
    tabs.awaitingPaint = false;
    second.editor.buffer = "";
    second.editor.cursor = 0;
    first.onData(Buffer.from(keys + "\x1b[200~" + text + "\x1b[201~\r"));
    while (first.transition) await new Promise((resolve) => setImmediate(resolve));
    assert.equal(tabs.active, second);
    assert.equal(second.editor.buffer, text);
    assert.deepEqual(second.history, []);
  }
});

test("queued checks are visible and block exit or close consistently across tabs", async (t) => {
  const { first, tabs } = await fixture(t);
  await first.runCommand("/verify echo hello");
  await first.runCommand("/check npm test");
  assert.match(tabs.exitBlocker(), /2 queued.*verify clear.*check clear/);
  await tabs.open(first, "乙");
  assert.match(tabs.exitBlocker(), /Ctrl\+T.*甲.*2 queued/);
  tabs.picker();
  assert.match(tabs.frame(80, 24).rows.map(stripAnsi).join("\n"), /甲.*2 checks/);
  tabs.focus(first);
  assert.throws(() => tabs.close(first), /2 queued/);
  await first.runCommand("/verify clear");
  assert.match(tabs.exitBlocker(), /1 queued.*check clear/);
  await first.runCommand("/check clear");
  assert.equal(tabs.exitBlocker(), null);
});

for (const scenario of ["empty", "existing", "failed", "approval"]) {
  test("paste spans async /open and multiple frames into " + scenario, async (t) => {
    const { tabs, first } = await fixture(t);
    await tabs.open(first, "乙");
    const other = tabs.active;
    const command = scenario === "failed" ? "/open 不存在 ../没有" : "/open 乙";
    const target = scenario === "failed" ? first : other;
    if (scenario === "existing") other.editor.insert("已有草稿");
    const approval = scenario === "approval" && other.confirm("review");
    tabs.focus(first);
    tabs.painted();
    first.onData(Buffer.from(command + "\r\x1b[200~粘贴首段"));
    assert.equal(tabs.input.pasting, true);
    while (first.transition) await new Promise((resolve) => setImmediate(resolve));
    assert.equal(tabs.active, target);
    for (const tab of tabs.items) tab.submit = () => assert.fail("unexpected submit");
    tabs.painted();
    target.onData(Buffer.from("第二段\r\t第三段🦊\x1b[20"));
    tabs.painted();
    target.onData(Buffer.from("1~\r"));
    tabs.painted();
    assert.equal(tabs.input.pending, false);
    const text = "粘贴首段第二段\n\t第三段🦊";
    if (scenario === "empty") assert.equal(target.editor.buffer, text);
    else {
      assert.equal(target.editor.buffer, scenario === "existing" ? "已有草稿" : "");
      assert.equal(target.editor.history.at(-1), text);
    }
    if (approval) {
      assert.ok(other.pendingConfirm);
      other.resolveConfirm(false);
      assert.equal(await approval, false);
    }
    if (scenario === "failed") assert.match(first.tabError, /Switch failed/);
    tabs.focus(first);
    tabs.painted();
    first.onData(Buffer.from("继续"));
    assert.equal(first.editor.buffer, "继续");
  });
}

test("one launch opens new project tabs, reuses names and rejects accidental relocation", async (t) => {
  const { a, b } = await fixture(t);
  const config = { model: "offline" };
  const launch = (...args) => createTerminalTabs(config, parseArgs(args));
  const tabs = await launch("--open", "前端=" + a, "--open", "后端=" + b);
  assert.deepEqual(tabs.items.map((tab) => tab.cwd), [a, b]);
  assert.equal(tabs.active.sessionName, "前端");
  assert.equal(await loadSession("前端"), null);
  await tabs.active.runCommand("/verify npm test");
  await tabs.active.runCommand("/new 替代");
  assert.equal(tabs.active.sessionName, "前端");
  assert.match(tabs.active.blocks.at(-1).text, /verify clear/);
  await tabs.active.runCommand("/verify clear");
  await tabs.active.session.setCwd(a);
  await tabs.open(tabs.active, "仅模型", b);
  await tabs.active.runCommand("/model other");
  tabs.close(tabs.active);
  await tabs.open(tabs.active, "仅模型");
  assert.equal(tabs.active.cwd, b);
  assert.equal(tabs.active.config.model, "other");
  tabs.close(tabs.active);
  assert.equal((await launch("--open", "后端=" + b, "--open", "前端")).items[1].cwd, a);
  await assert.rejects(launch("--open", "前端=" + b), (error) => {
    assert.match(error.message, /belongs.*argus --open 前端/);
    assert.doesNotMatch(error.message, /--cwd/);
    return true;
  });
  await assert.rejects(launch("--open", "missing"), /not found/);
  await assert.rejects(createTerminalTabs({ ...config, readOnlyRoot: a },
    parseArgs(["--open", "后端=" + b])), /Read-only/);
  assert.throws(() => parseArgs(["--open", "bad="]), /directory/);
  assert.throws(() => parseArgs(["--open", "same=one", "--open", "same=two"]), /Conflicting/);
  assert.equal(parseArgs(["--open", "name=./a=b"]).open[0].folder, "./a=b");
});

test("inspect has its own read-only root, preserves it on resume and cannot borrow a writable tab", async (t) => {
  const requests = [];
  const server = await createMockServer((index, body) => {
    requests.push(body.tools.map((tool) => tool.function.name));
    return [{ content: "ok" }];
  });
  t.after(() => server.close());
  const { a, b } = await fixture(t);
  const tabs = await createTerminalTabs({ model: "test", baseUrl: server.url, apiKey: "" },
    { sessionName: "工作", cwd: a });
  const first = tabs.active;
  await first.runCommand("/inspect 审查 " + b);
  const review = tabs.active;
  assert.notEqual(review, first);
  assert.equal(review.config.readOnlyRoot, b);
  assert.equal(first.config.readOnlyRoot, undefined);
  review.editor.insert("check");
  await review.submit();
  await review.runCommand("/resume 审查");
  assert.equal(review.config.readOnlyRoot, b);
  await assert.rejects(tabs.open(review, "新", a), /Read-only/);
  await assert.rejects(tabs.open(review, "工作", "", true), /allows changes/);
  await review.runCommand("/resume 工作");
  assert.equal(tabs.active, review);
  assert.match(review.blocks.at(-1).text, /Ctrl\+T/);
  await review.runCommand("/open 工作");
  assert.equal(tabs.active, review);
  tabs.focus(first);
  first.editor.insert("write");
  await first.submit();
  assert.deepEqual(requests, [["read"], ["read", "write", "edit", "bash"]]);
});

test("the attention shortcut reaches the approval first and never accepts it", async (t) => {
  const { first, tabs } = await fixture(t);
  await tabs.open(first, "乙");
  const second = tabs.active;
  await tabs.open(second, "丙");
  first.unread = "completed";
  const decision = second.confirm({ tool: "bash", command: "inspect" });
  assert.match(tabs.badge(), /approval #2/);
  tabs.picker();
  tabs.key("a");
  assert.equal(tabs.active, second);
  assert.ok(second.pendingConfirm);
  second.insertText("n");
  assert.equal(await decision, false);
  assert.equal(tabs.attention(), first);
});

test("an 80-column switch error keeps both the project path and recovery hint locally", async (t) => {
  const { first, tabs, b } = await fixture(t);
  first.width = 80;
  first.height = 18;
  await first.runCommand("/open 甲 " + b);
  assert.equal(tabs.active, first);
  const view = first.buildFrame().map(stripAnsi).join("").replace(/\s/g, "");
  assert.ok(view.includes(first.cwd.replace(/\s/g, "")));
  assert.match(view, /Chooseadifferentname/);
  assert.equal(first.history.length, 0);
  assert.equal(await loadSession("甲"), null);
});

test("a 40-column read-only header keeps the pending tab number and shortcut", async (t) => {
  const { tabs, first } = await fixture(t);
  await tabs.open(first, "审阅");
  const review = tabs.active;
  review.width = 40;
  review.config.readOnlyRoot = review.cwd;
  for (const state of ["completed", "unverified"]) {
    first.unread = state;
    const header = stripAnsi(review.header());
    assert.match(header, /read-only.*!#1 Ctrl\+T/);
    assert.ok(dispWidth(header) <= 40);
  }
});

test("one picker switches tabs or restores a saved project with no prompt or model call", async (t) => {
  const { a, b } = await fixture(t);
  const tabs = await createTerminalTabs({ model: "offline" }, { sessionName: "前端", cwd: a });
  const first = tabs.active;
  await first.session.setCwd(a);
  await tabs.open(first, "历史后端", b);
  await tabs.active.runCommand("/model alternate");
  tabs.close(tabs.active);
  tabs.painted();
  first.editor.insert("保留草稿");
  first.onData(Buffer.from("\x14"));
  await tabs.menu.ready;
  assert.equal(tabs.menu.rows.length, 2);
  first.onData(Buffer.from("\x1b[B"));
  assert.equal(tabs.selected, 1);
  for (const width of [16, 24, 28, 42, 48, 64, 72, 132]) {
    const { rows, inputRow } = tabs.frame(width, 12);
    assert.match(stripAnsi(rows[inputRow]), /▸.*saved/);
    assert.ok(rows.every((row) => dispWidth(stripAnsi(row)) <= width));
    assert.doesNotMatch(rows.join(""), /保留草稿/);
  }
  const pending = tabs.key("enter");
  first.onData(Buffer.from("新的草稿\r"));
  await pending;
  assert.equal(tabs.active.sessionName, "历史后端");
  assert.equal(tabs.active.config.model, "alternate");
  assert.equal(tabs.active.cwd, b);
  assert.equal(tabs.active.editor.buffer, "新的草稿");
  assert.equal(tabs.active.history.length, 0);
  assert.equal(first.editor.buffer, "保留草稿");
  tabs.painted();
  tabs.active.onData(Buffer.from("\x14\x14"));
  assert.equal(tabs.active, first);
});

test("history commands preserve queued work and a vanished selection stays deleted", async (t) => {
  const { a, b } = await fixture(t);
  const tabs = await createTerminalTabs({ model: "offline" }, { sessionName: "项目", cwd: a });
  const source = tabs.active;
  const saved = new Session("参考", {}).restoreMetadata(null);
  await saved.setCwd(b);
  source.verifyCommands.push("npm test");
  for (const cmd of ["/sessions", "/resume"]) {
    await source.runCommand(cmd);
    await tabs.menu.ready;
    assert.equal(tabs.menu.rows[tabs.selected].sessionName, "参考");
    assert.deepEqual(source.verifyCommands, ["npm test"]);
    if (cmd === "/sessions") tabs.key("escape");
  }
  await rm(saved.file);
  await tabs.key("enter");
  assert.equal(tabs.active, source);
  assert.match(source.tabError, /not found/);
  assert.equal(await loadSession("参考"), null);
});

test("read-only history is scoped, and a cancelled scan cannot move a later cursor", async (t) => {
  const { a, b } = await fixture(t);
  for (const [name, cwd] of [["可见", a], ["其他", b]]) {
    await new Session(name, {}).restoreMetadata(null).setCwd(cwd);
  }
  const tabs = await createTerminalTabs({ model: "offline", readOnlyRoot: a }, { sessionName: "检查", cwd: a });
  tabs.picker();
  const prior = tabs.menu;
  tabs.key("escape");
  tabs.picker();
  tabs.key("s");
  await Promise.all([prior.ready, tabs.menu.ready]);
  assert.deepEqual(tabs.menu.rows.map((r) => r.sessionName), ["检查", "可见"]);
  assert.equal(tabs.selected, 1);
  tabs.key("home");
  assert.equal(tabs.selected, 0);
  tabs.key("end");
  await tabs.key("enter");
  assert.equal(tabs.active.config.readOnlyRoot, a);
  assert.equal(tabs.active.sessionName, "可见");
});

test("fast Ctrl+T s Enter claims the rest of the batch before the catalog is ready", async (t) => {
  const { a, b } = await fixture(t);
  const tabs = await createTerminalTabs({ model: "offline" }, { sessionName: "备查单据", cwd: a });
  const source = tabs.active;
  await tabs.open(source, "其他");
  tabs.active.unread = "completed";
  tabs.focus(source);
  source.width = 38;
  assert.match(stripAnsi(source.header()), /备查单据.*!#2/);
  await new Session("历史", {}).restoreMetadata(null).setCwd(b);
  tabs.painted();
  const before = source.changeSession.bind(source);
  let transition;
  source.changeSession = (fn) => transition = before(fn);
  source.onData(Buffer.from("\x14s\rn仅给历史项目\r"));
  await transition;
  assert.equal(tabs.active.sessionName, "历史");
  assert.equal(tabs.active.editor.buffer, "n仅给历史项目");
  assert.equal(tabs.active.history.length, 0);
  assert.equal(tabs.items.length, 3);
});

test("two explicit tab shortcuts in a single read do not leak digits, submit or approve", async (t) => {
  const { tabs, first } = await fixture(t);
  await tabs.open(first, "第二");
  await tabs.open(tabs.active, "第三");
  const decision = first.confirm("check");
  for (const tab of tabs.items) tab.submit = () => assert.fail("unexpected submit");
  tabs.active.onData(Buffer.from("\x142\x141y\r"));
  assert.equal(tabs.active, first);
  assert.ok(first.pendingConfirm);
  assert.deepEqual(first.editor.history, ["y"]);
  assert.equal(tabs.items[1].editor.buffer, "");
  tabs.painted();
  first.onData(Buffer.from("\x14\x14\x14\x14"));
  assert.equal(tabs.active, tabs.items[2]);
  assert.ok(first.pendingConfirm);
  first.resolveConfirm(false);
  assert.equal(await decision, false);
});

test("navigation after s uses the saved rows even when directory discovery is deferred", async (t) => {
  const { tabs, first, a } = await fixture(t);
  const listing = Promise.withResolvers();
  tabs.catalog = { list: () => listing.promise };
  first.onData(Buffer.from("\x14s\x1b[B"));
  const selected = tabs.key("enter");
  listing.resolve(["历史一", "历史二"].map((name) => ({ name, cwd: a, mtime: 1 })));
  await selected;
  assert.equal(tabs.active.sessionName, "历史二");
});

test("an empty history keeps Return aligned with the highlighted open tab", async (t) => {
  const { a } = await fixture(t);
  const tabs = await createTerminalTabs({ model: "offline" }, { sessionName: "备查单据", cwd: a });
  const first = tabs.active;
  await tabs.open(first, "同目录");
  tabs.active.unread = "completed";
  tabs.focus(first);
  for (const width of [24, 28, 32]) {
    first.width = width;
    const header = stripAnsi(first.header());
    assert.match(header, /备查单据.*!#2/);
    assert.ok(dispWidth(header) <= width);
  }
  await first.runCommand("/resume");
  await tabs.menu.ready;
  assert.match(stripAnsi(tabs.frame(24, 8).rows[0]), /no other history/);
  assert.equal(tabs.menu.current, first);
  tabs.key("enter");
  assert.equal(tabs.active, first);
  assert.equal(first.blocks.length, 0);
  tabs.picker();
  tabs.key("s");
  await tabs.menu.ready;
  tabs.key("down");
  tabs.key("enter");
  assert.equal(tabs.active.sessionName, "同目录");
});

test("a narrow read-only picker distinguishes names with the same ends in one folder", async (t) => {
  const { a } = await fixture(t);
  const names = ["支付订单前端修复", "支付订单后端修复"];
  const tabs = await createTerminalTabs({ model: "offline", readOnlyRoot: a }, {
    cwd: a, open: names.map((name) => ({ name, folder: a })),
  });
  for (let i = 0; i < names.length; i++) {
    const tab = tabs.active;
    tab.width = 24;
    assert.match(stripAnsi(tab.header()), new RegExp("read-only.*#" + (i + 1)));
    tabs.picker();
    await tabs.menu.ready;
    const { rows } = tabs.frame(24, 8);
    assert.equal(stripAnsi(rows.at(-3)), names[1 - i]);
    assert.ok(rows.every((line) => dispWidth(stripAnsi(line)) <= 24));
    tabs.key("enter");
  }
});

test("two detail rows preserve the middle of long Chinese names on a 30-column screen", async (t) => {
  const { tabs, first } = await fixture(t);
  const names = ["前端", "后端"].map((area) => "支付管理项目订单平台" + area + "历史交易数据同步修复");
  for (const name of names) await tabs.open(tabs.active, name);
  tabs.focus(first);
  tabs.picker();
  for (const name of names) {
    const { rows } = tabs.frame(30, 8);
    assert.equal(rows.slice(-4, -2).map(stripAnsi).join(""), name);
    const list = rows.slice(1, -4).map(stripAnsi).join("\n");
    assert.match(list, /前端/);
    assert.match(list, /后端/);
    assert.ok(rows.every((row) => dispWidth(stripAnsi(row)) <= 30));
    tabs.key("down");
  }
});

test("narrow headers reveal the first different character, including supplementary Han", async (t) => {
  const { tabs, first } = await fixture(t);
  for (const part of ["前端", "后端", "𠀀组"]) {
    await tabs.open(tabs.active, "支付管理项目订单平台" + part + "历史交易数据同步修复");
  }
  for (const [i, part] of ["前端", "后端", "𠀀组"].entries()) {
    const tab = tabs.items[i + 1];
    tabs.focus(tab);
    tab.width = 30;
    const title = stripAnsi(tab.header());
    assert.ok(title.includes(part), title);
    assert.ok(dispWidth(title) <= tab.width);
  }
  assert.equal(first.editor.buffer, "");
});

test("project filter keeps live tabs, scopes saved history and preserves the source draft", async (t) => {
  const { a, b } = await fixture(t);
  const nested = join(a, "组件");
  await mkdir(nested);
  for (const [name, cwd] of [["保留", nested], ["其他", b]]) {
    await new Session(name, {}).restoreMetadata(null).setCwd(cwd);
  }
  const tabs = await createTerminalTabs({ model: "mock" }, {
    cwd: a, open: [{ name: "开发", folder: a }, { name: "运行", folder: b }],
  });
  const first = tabs.active;
  first.editor.insert("未发送");
  tabs.items[1].mode = "working";
  assert.match(tabs.badge(), /1 running/);
  tabs.picker();
  const prior = tabs.menu;
  tabs.key("p");
  await Promise.all([prior.ready, tabs.menu.ready]);
  assert.equal(tabs.menu.root, a);
  assert.deepEqual(tabs.menu.rows.map((r) => r.sessionName), ["开发", "运行", "保留"]);
  assert.equal(tabs.menu.current.sessionName, "保留");
  tabs.key("p");
  await tabs.menu.ready;
  assert.equal(tabs.menu.rows.length, 4);
  tabs.key("escape");
  assert.equal(first.editor.buffer, "未发送");
  assert.equal(first.history.length, 0);
});

test("picker refreshes another writer without moving the cursor and rechecks before opening", async (t) => {
  const { a } = await fixture(t);
  const saved = new Session("另一个终端", {}).restoreMetadata(null);
  await saved.setCwd(a);
  const tabs = await createTerminalTabs({ model: "mock" }, { sessionName: "当前", cwd: a });
  const first = tabs.active;
  const start = (runId) => saved.beginRun({ runId, cwd: a, prompt: "private", model: "test" });
  const finish = (runId) => saved.endRun(runId, { messages: [], blocks: [] });
  await start("first");
  tabs.picker(true);
  await tabs.menu.ready;
  const row = tabs.menu.current;
  const screen = () => tabs.frame(65, 12).rows.map(stripAnsi).join("\n");
  assert.match(screen(), /running/);
  assert.doesNotMatch(screen(), /private|pid|\.lock/);
  await finish("first");
  await tabs.menu.refreshActivity(13000);
  assert.equal(tabs.menu.current, row);
  assert.equal(row.state, "saved");
  await start("second");
  try {
    await tabs.key("enter");
    assert.equal(tabs.active, first);
    assert.equal(tabs.menu.current, row);
    assert.match(screen(), /Another terminal is writing/);
    first.onData(Buffer.from("\rn暂存\r"));
    assert.equal(tabs.active, first);
    assert.equal(first.editor.history.at(-1), "n暂存");
    assert.equal(tabs.items.length, 1);
  } finally {
    await finish("second");
  }
  await tabs.menu.refreshActivity(17000);
  assert.equal(tabs.menu.current, row);
  assert.doesNotMatch(screen(), /Another terminal is writing/);
  await tabs.key("enter");
  assert.equal(tabs.active.sessionName, "另一个终端");
});

test("the open tab list shows a live external writer alongside a local draft", async (t) => {
  const { a } = await fixture(t);
  const session = new Session("共享", {}).restoreMetadata(null);
  await session.setCwd(a);
  const tabs = await createTerminalTabs({ model: "offline" }, { sessionName: "共享", cwd: a });
  const local = tabs.active;
  local.editor.insert("待确认");
  await session.beginRun({ runId: "remote", cwd: a, prompt: "secret", model: "test" });
  try {
    tabs.picker();
    await tabs.menu.ready;
    const screen = () => tabs.frame(64, 12).rows.map(stripAnsi).join("\n");
    assert.match(screen(), /running · draft/);
    assert.doesNotMatch(screen(), /待确认|secret/);
    await session.endRun("remote", { messages: [], blocks: [] });
    await tabs.menu.refreshActivity(4000);
    assert.doesNotMatch(screen(), /running/);
    assert.match(screen(), /draft/);
    tabs.key("enter");
    assert.equal(local.editor.buffer, "待确认");
  } finally {
    if (session.activeRun) await session.leaveRunUnfinished();
  }
});
