import test from "node:test";
import assert from "node:assert/strict";
import { consumeAgentEvent } from "../src/transcript.mjs";
import { MinimalTui } from "../src/tui.mjs";
import { detectedTheme, setTheme, themePreference } from "../src/theme.mjs";
import { summarizeEvidence, verificationPrompt } from "../src/agent/evidence.mjs";
import { buildFrame } from "../src/tui/layout.mjs";
import { restoreConversation } from "../src/core/restore.mjs";
import { layoutTranscript } from "../src/tui/transcript.mjs";
import { dispWidth, stripAnsi } from "../src/tui/renderers.mjs";
import { markdownLines } from "../src/tui/markdown.mjs";

function terminal(width = 80, height = 24, config = {}) {
  const t = new MinimalTui({ model: "demo", ...config }, {
    sessionName: "订单详情".repeat(8), initialCwd: "/workspace/projects/argus",
  });
  t.width = width;
  t.height = height;
  t.git = { branch: "feature/单据".repeat(4), dirty: true, dirtyCount: 2 };
  t.setFullView(false);
  return t;
}

function inspect(t) {
  const { rows, inputRow, inputCol } = buildFrame(t);
  assert.equal(rows.length, t.height);
  assert.ok(inputRow >= 0 && inputRow < t.height);
  assert.ok(inputCol >= 0 && inputCol < t.width);
  const plain = rows.map(stripAnsi);
  for (const row of plain) {
    assert.ok(dispWidth(row) <= t.width, `overflow in ${t.width}x${t.height}: ${row}`);
    assert.doesNotMatch(row, /[\x00-\x1f\x7f-\x9f]/);
  }
  return plain.join("\n");
}

function pair(id = "r") {
  return [
    { kind: "tool", id, name: "read", label: "read → src/发票.mjs" },
    { kind: "result", id, ok: true, summary: "text · … 2 more lines", detail: "first line", durationMs: 450 },
  ];
}

test("read-only, completion, drafts, checks and approval fit small or wide terminals", () => {
  for (const width of [16, 19, 22, 28, 34, 40, 44, 45, 60, 80, 112]) {
    for (const height of [5, 8, 12, 20, 30]) {
      const t = terminal(width, height, { readOnlyRoot: "/tmp" });
      assert.match(inspect(t), /read-only/);
      t.insertText("/");
      assert.ok(!t.suggestion.items.some(({ label }) => label === "/verify" || label === "/check"));
      t.suggestionMove(12);
      assert.match(inspect(t), /▸/);
      t.suggestion = null;
      t.config.readOnlyRoot = null;
      t.verifyCommands = ["node --test test/订单.test.mjs"];
      t.pasteLiteral("中文🦊abc".repeat(14) + "\n\t\x1b[2J");
      assert.match(inspect(t), /⇥�\[2J/);
      assert.ok(t.editor.buffer.endsWith("\t\x1b[2J"));
      for (const block of pair()) t.pushBlock(block);
      t.confirm({ tool: "bash", command: "npm test -- " + "订单".repeat(30), cwd: t.cwd });
      assert.match(inspect(t), /Esc/);
      t.pasteLiteral("y");
      assert.ok(t.pendingConfirm);
      t.resolveConfirm(false);
    }
  }
});

test("the mark yields to completion, transcript content and short windows", () => {
  const t = terminal();
  assert.match(inspect(t), /▄█████▄/);
  t.insertText("/");
  assert.doesNotMatch(inspect(t), /▄█████▄|What would/);
  t.runAction({ type: "escape" });
  t.height = 12;
  assert.doesNotMatch(inspect(t), /▄█████▄/);
  t.height = 24;
  t.pushBlock({ kind: "assistant", text: "Ready." });
  assert.doesNotMatch(inspect(t), /What would/);
  t.width = 36;
  assert.match(inspect(t), /argus$/);
});

test("palette detection has a native fallback and respects NO_COLOR at startup", () => {
  assert.equal(detectedTheme(true, "0"), "light");
  assert.equal(detectedTheme(false, "7"), "dark");
  assert.equal(detectedTheme(null, "0;15"), "light");
  assert.equal(detectedTheme(null, "15;0"), "dark");
  assert.equal(detectedTheme(null), "terminal");
  assert.equal(themePreference({ ARGUS_THEME: "light", NO_COLOR: "1" }), "mono");
  assert.equal(themePreference({ ARGUS_THEME: "other" }), "auto");
});

test("theme changes recolor cached pairs and text, mono keeps the selection marker", async () => {
  const t = terminal();
  t.pushBlock({ kind: "assistant", text: "Hello" });
  for (const block of pair()) t.pushBlock(block);
  try {
    await t.runCommand("/theme light");
    const light = t.transcriptLines();
    await t.runCommand("/theme dark");
    const dark = t.transcriptLines();
    assert.notEqual(light[0], dark[0]);
    assert.notEqual(light.at(-1), dark.at(-1));
    assert.deepEqual(light.map(stripAnsi), dark.map(stripAnsi));
    await t.runCommand("/theme mono");
    t.insertText("/");
    const screen = buildFrame(t).rows.join("\n");
    assert.doesNotMatch(screen, /\x1b/);
    assert.match(screen, /▸/);
    assert.deepEqual(t.history, []);
  } finally {
    setTheme("light");
  }
});

test("only a matching adjacent success folds, partial data stays marked", () => {
  const [call, result] = pair();
  const view = (blocks) => layoutTranscript(blocks, 64, false).lines.map(stripAnsi);
  const compact = view([call, result]);
  assert.equal(compact.length, 1);
  assert.match(compact[0], /◐ read +src\/发票.mjs +partial · 0.5s/);
  for (const other of [{ ok: false }, { id: "foreign" }, { attemptId: "other" }]) {
    assert.match(view([call, { ...result, ...other }]).join("\n"), /first line/);
  }
  assert.match(view([call, { kind: "confirm", text: "decision" }, result]).join("\n"), /decision[\s\S]+first line/);
});

test("Ctrl-O and /view preserve the draft, block anchor and recorded events", async () => {
  const t = terminal(60, 10);
  for (let i = 0; i < 12; i++) for (const block of pair(String(i))) t.pushBlock(block);
  const before = structuredClone(t.blocks);
  t.insertText("先保留这行");
  t.scrollOffset = 2;
  t.insertText("\x0f");
  assert.ok(t.fullView);
  assert.equal(t.scrollOffset, t.blockStarts[4]);
  assert.match(inspect(t), /first line/);
  await t.runCommand("/view compact");
  assert.equal(t.scrollOffset, 2);
  assert.doesNotMatch(inspect(t), /first line/);
  assert.equal(t.editor.buffer, "先保留这行");
  assert.deepEqual(t.blocks, before);
  assert.deepEqual(t.history, []);
});

test("switching views keeps the top line inside a long answer", () => {
  const t = terminal(60, 10);
  for (const block of pair()) t.pushBlock(block);
  t.pushBlock({ kind: "assistant", text: Array.from({ length: 50 }, (_, i) => "line " + i).join("\n") });
  t.scrollOffset = 25;
  const top = () => stripAnsi(buildFrame(t).rows[1]);
  const anchor = top();
  assert.match(anchor, /line 23/);
  t.setFullView(true);
  assert.equal(top(), anchor);
  t.setFullView(false);
  assert.equal(top(), anchor);
});

test("the passing summary belongs only to completed turns with matching fresh evidence", () => {
  const check = { command: "npm test", state: "passed", freshness: "fresh", required: true };
  function lines(overrides = {}, outcome = "completed", extra = "") {
    const evidence = { checks: [{ ...check, ...overrides }] };
    const events = [
      { kind: "result", ok: true, summary: "checks: " + summarizeEvidence(evidence) + extra },
      { kind: "timing", evidence, outcome, summary: outcome + " in 2s" },
    ];
    return layoutTranscript(events, 70, false).lines.map(stripAnsi).join("\n");
  }
  assert.match(lines(), /^  ✓ 1 check passed +· +\/review$/);
  assert.match(lines({ freshness: "stale" }), /stale/);
  assert.match(lines({ state: "failed" }), /failed/);
  assert.match(lines({}, "interrupted"), /interrupted/);
  assert.match(lines({}, "completed", " more"), / more/);
});

test("recall removes only a generated verification note and preserves exact replay", () => {
  const checks = [{ command: "npm test", required: true }];
  const content = verificationPrompt("修复折扣", checks);
  const messages = [{ role: "user", content }, { role: "user", content: "redirect" }];
  const blocks = [{ kind: "user", text: content }, { kind: "timing", evidence: { checks } }];
  const data = { turns: [{ messages, blocks }] };
  const initial = structuredClone(data);
  const session = restoreConversation(data);
  assert.deepEqual(session.prompts, ["修复折扣", "redirect"]);
  assert.equal(session.blocks[0].text, "修复折扣");
  assert.equal(session.history[0].content, content);
  assert.deepEqual(data, initial);
  checks[0].command = "npm run check";
  assert.equal(restoreConversation(data).prompts[0], content);
});

test("soft wraps support vertical movement, hard breaks and resize without changing text", () => {
  const t = terminal(12);
  t.insertText("1234567中文🦊");
  const rows = t.editorRows();
  assert.deepEqual(rows, ["1234567", "中文🦊"]);
  t.runAction({ type: "up" });
  assert.equal(t.editor.cursor, 6);
  assert.equal(rows, t.editorRows());
  t.runAction({ type: "down" });
  assert.equal(t.editor.cursor, t.editor.buffer.length);
  t.insertNewline();
  t.insertNewline();
  t.width = 20;
  assert.deepEqual(t.editorRows(), ["1234567中文🦊", "", ""]);
  assert.equal(t.inputView().caretRow, 2);
  t.runAction({ type: "up" });
  assert.equal(t.editor.cursor, t.editor.buffer.length - 1);
});

test("styled CJK and emoji move together to the next line when only one cell is free", () => {
  for (const char of ["中", "🦊"]) {
    const lines = markdownLines("12345**" + char + "**", 6).map(stripAnsi);
    assert.deepEqual(lines, ["12345", char]);
  }
  for (const line of markdownLines("```long-language-name\n123\n```\n1234567890. 条目", 8)) {
    assert.ok(dispWidth(stripAnsi(line)) <= 8);
  }
});

test("user input, errors and tool messages keep literal paths and configuration keys", async () => {
  const { blockLines } = await import("../src/tui/blocks.mjs");
  const text = "中文 ARGUS_COMPACT_TOKENS **read** foo\\bar_*_test";
  for (const block of [{ kind: "user", text }, { kind: "error", text }, { kind: "tool", label: text },
    { kind: "result", summary: text, ok: false }]) {
    assert.ok(blockLines(block, 84).map(stripAnsi).join("").includes(text));
    for (const line of blockLines(block, 26)) assert.ok(dispWidth(stripAnsi(line)) <= 26);
  }
});

test("compact and expanded batch reads show partial coverage and per-file ranges", () => {
  const blocks = [];
  consumeAgentEvent(blocks, { type: "tool_call", id: "one", name: "read", args: { path: "甲", also: ["乙"] } });
  consumeAgentEvent(blocks, { type: "tool_result", id: "one", ok: true, result: { files: [
    { path: "/src/甲", startLine: 1, endLine: 3, nextOffset: 4, totalLines: 8 },
    { path: "/src/乙", startLine: 1, endLine: 2, totalLines: 2 },
  ] } });
  const view = (full) => layoutTranscript(blocks, 44, full).lines.map(stripAnsi).join("\n");
  assert.match(view(false), /◐ read.*甲 \+1.*partial/);
  assert.match(view(true), /甲.*next 4/);
  assert.match(view(true), /乙.*2 of 2/);
});

test("roomy composers have two rules, short windows and long drafts keep transcript space", () => {
  const t = terminal(32, 12);
  const rules = () => inspect(t).split("\n").filter((s) => /^─+$/.test(s)).length;
  assert.equal(rules(), 2);
  assert.equal(t.transcriptHeight(), 7);
  t.height = 11;
  assert.equal(rules(), 1);
  assert.equal(t.transcriptHeight(), 7);
  t.height = 12;
  t.editor.insert("第一行\n第二行");
  assert.equal(rules(), 1);
  assert.equal(buildFrame(t).inputRow, 10);
  assert.equal(buildFrame(t).inputCol, 8);
});

test("numbered turn rules follow the original log after rewind and prompts hang by two cells", () => {
  const turns = ["前文", "中文👩‍💻订单表格测试"].map((text) => ({
    blocks: [{ kind: "user", text }, { kind: "assistant", text: "OK" }],
    messages: [{ role: "user", content: text }],
  }));
  const { blocks, history } = restoreConversation({ turns, rewound: new Set([2]) });
  const lines = layoutTranscript(blocks, 12, false).lines.map(stripAnsi);
  assert.ok(lines.includes("── #3 ──────"));
  assert.ok(lines.includes("  表格测试"));
  assert.deepEqual(history, turns.flatMap((t) => t.messages));
  assert.equal(turns[1].blocks[0].turnNumber, undefined);
});
