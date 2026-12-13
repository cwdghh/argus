import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { once } from "node:events";

process.env.ARGUS_HOME = mkdtempSync(join(tmpdir(), "argus-headless-test-"));

const { runHeadless } = await import("../src/headless.mjs");
const { Session, loadSession } = await import("../src/session/index.mjs");
const { createMockServer } = await import("./helpers/mock-llm.mjs");

for (const [stop, expected] of [["SIGTERM", 143], ["SIGINT", 130]]) {
  test(`headless ${stop} cancels an active shell and exits ${expected} with a saved outcome`, async (t) => {
    const srv = await createMockServer((index) => index === 0
      ? [{ tool_calls: [{ index: 0, id: "c1", function: { name: "bash", arguments: '{"command":"sleep 10"}' } }] }]
      : [{ content: "finished" }]);
    t.after(() => srv.close());
    const child = spawn(process.execPath, ["src/main.mjs", "wait", "--session", stop + "-child"], {
      cwd: new URL("..", import.meta.url).pathname,
      // cwd is the checkout, so the child would also load a developer's .env;
      // pin the protocol/reasoning knobs so a local OpenAI setup cannot reroute
      // this scripted chat-completions mock.
      env: { ...process.env, ARGUS_BASE_URL: srv.url, ARGUS_API_KEY: "", ARGUS_MODEL: "mock",
        ARGUS_MAX_RETRIES: "0", ARGUS_API_STYLE: "chat", ARGUS_REASONING_EFFORT: "" },
      stdio: ["ignore", "pipe", "pipe"],
    });
    t.after(() => { if (child.exitCode == null) child.kill("SIGKILL"); });
    let stderr = "";
    const toolStarted = new Promise((resolve) => child.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
      if (stderr.includes("⚙ bash")) resolve();
    }));
    await Promise.race([toolStarted, new Promise((_, reject) => {
      setTimeout(() => reject(new Error(stderr || "tool did not start")), 5_000).unref();
    })]);
    await new Promise((resolve) => setTimeout(resolve, 100));
    child.kill(stop);
    const [code, signal] = await Promise.race([once(child, "exit"),
      new Promise((_, reject) => {
        setTimeout(() => reject(new Error("headless did not exit after " + stop)), 6_000).unref();
      })]);
    assert.equal(signal, null);
    assert.equal(code, expected);
    const loaded = await loadSession(stop + "-child");
    assert.equal(loaded.turns.at(-1).blocks.find((block) => block.kind === "timing").outcome, "interrupted");
  });
}

test("headless: text -> stdout, tool -> stderr, session + cwd saved", async (t) => {
  const srv = await createMockServer((i) => {
    if (i === 0) {
      return [
        { content: "hello " },
        { tool_calls: [{ index: 0, id: "c1", function: { name: "bash", arguments: '{"command":"cd src"}' } }] },
      ];
    }
    return [{ content: "world" }];
  });
  t.after(() => srv.close());
  const config = { baseUrl: srv.url, apiKey: "", model: "mock", systemPrompt: "s" };

  const out = [];
  const err = [];
  const session = new Session("hs", config);
  await runHeadless(config, "do it", {
    session,
    cwd: process.cwd(),
    stdout: (s) => out.push(s),
    stderr: (s) => err.push(s),
  });

  assert.equal(out.join(""), "hello world\n", "stdout should be assistant text only");
  assert.ok(err.join("").includes("⚙ bash → cd src"), "tool line uses the shared label resolver");

  const loaded = await loadSession("hs");
  assert.equal(loaded.turns.length, 1);
  assert.equal(loaded.meta.cwd, join(process.cwd(), "src"), "headless persists cwd");
  const toolBlock = loaded.turns[0].blocks.find((b) => b.kind === "tool");
  assert.equal(toolBlock.label, "bash → cd src", "the persisted block stores the resolved label, not raw args");
  assert.equal(toolBlock.id, "c1", "the call id is persisted so /show can link the result");
});

test("headless continuation gates uncertain effects and records an explicit disposition", async (t) => {
  const srv = await createMockServer(() => [{ content: "continued" }]);
  t.after(() => srv.close());
  const config = { baseUrl: srv.url, apiKey: "", model: "mock", systemPrompt: "s" };
  const interrupted = new Session("hs-uncertain", config);
  await interrupted.beginRun({ runId: "old", prompt: "make file", cwd: process.cwd(), model: "mock" });
  await interrupted.checkpoint("old", "assistant", { message: {
    role: "assistant", content: "", tool_calls: [{ id: "call", type: "function", function: { name: "bash", arguments: '{"command":"touch x"}' } }],
  } });
  await interrupted.checkpoint("old", "tool_intent", { ordinal: 1, callId: "call", tool: "bash", cwd: process.cwd() });
  await interrupted.ownerRelease(); // simulate process death after the synced intent
  const resumed = new Session("hs-uncertain", config);
  await assert.rejects(runHeadless(config, "", { session: resumed, continueRun: true, stdout: () => {}, stderr: () => {} }), /uncertain tool effects/);
  await runHeadless({ ...config, maxRequestChars: 500 }, "", {
    session: resumed, continueRun: true, resolution: "abandon", stdout() {}, stderr() {},
  });
  assert.equal(srv.calls(), 0);
  assert.equal((await loadSession("hs-uncertain")).meta.unfinishedRuns[0].resolution, "abandon");
  await runHeadless(config, "", { session: resumed, continueRun: true, stdout() {}, stderr() {} });
  const loaded = await loadSession("hs-uncertain");
  assert.equal(loaded.turns.length, 3);
  assert.equal(loaded.turns[0].recovered, true);
  assert.match(loaded.turns[2].messages[0].content, /user chose abandon/);
  assert.equal(loaded.meta.unfinishedRuns[0].resolution, "continued");
  process.exitCode = 0;
});

test("headless check evidence contradicts unsupported model success prose", async (t) => {
  const srv = await createMockServer((index) => index === 0
    ? [{ tool_calls: [{ index: 0, id: "failed-check", function: { name: "bash", arguments: '{"command":"exit 1"}' } }] }]
    : [{ content: "All tests passed." }]);
  t.after(() => srv.close());
  const config = { baseUrl: srv.url, apiKey: "", model: "mock", systemPrompt: "s" };
  const session = new Session("hs-check-honesty", config);
  const err = [];
  await runHeadless(config, "check it", { session, checkCommands: ["exit 1"], stdout: () => {}, stderr: (s) => err.push(s) });
  assert.match(err.join(""), /checks: exit 1: failed/);
  const loaded = await loadSession("hs-check-honesty");
  assert.equal(loaded.turns[0].blocks.at(-1).evidence.checks[0].state, "failed");
  assert.equal(loaded.turns[0].messages.at(-1).content, "All tests passed.");
  process.exitCode = 0;
});

test("headless: error -> exitCode 1 and error block saved", async (t) => {
  const srv = await createMockServer(() => {
    throw new Error("boom");
  });
  t.after(() => srv.close());
  const config = { baseUrl: srv.url, apiKey: "", model: "mock", systemPrompt: "s" };
  const err = [];
  const session = new Session("hs-err", config);
  await runHeadless(config, "hi", { session, stderr: (s) => err.push(s) });
  assert.match(err.join(""), /boom/);
  assert.equal(process.exitCode, 1);
  const loaded = await loadSession("hs-err");
  assert.ok(loaded.turns[0].blocks.some((b) => b.kind === "error"), "error block saved");
  assert.equal(loaded.turns[0].messages[0].content, "hi", "failed request still records its user message");
  process.exitCode = 0;
});

test("headless: truncated and limited runs exit nonzero with saved status", async (t) => {
  const srv = await createMockServer((i) => i === 0
    ? [{ content: "partial" }, { finishReason: "length" }]
    : [{ content: "ok" }]);
  t.after(() => srv.close());
  const config = { baseUrl: srv.url, apiKey: "", model: "mock", systemPrompt: "s" };
  const session = new Session("hs-outcomes", config);
  const out = [];
  const err = [];
  await runHeadless(config, "first", { session, stdout: (s) => out.push(s), stderr: (s) => err.push(s) });
  assert.equal(out.join(""), "partial\n");
  assert.equal(process.exitCode, 1);
  assert.match(err.join(""), /truncated: model output reached its limit/);
  await runHeadless(config, "second", { session, stdout: () => {}, stderr: () => {} });
  assert.equal(process.exitCode, 0);
  await runHeadless({ ...config, maxRequestChars: 10 }, "third", { session, stdout: () => {}, stderr: () => {} });
  assert.equal(process.exitCode, 1);
  const loaded = await loadSession("hs-outcomes");
  assert.equal(loaded.turns[0].blocks.at(-1).outcome, "truncated");
  assert.equal(loaded.turns[0].blocks.at(-1).reason, "model_length");
  assert.ok(loaded.turns[0].blocks.at(-1).requestUsage);
  assert.equal(loaded.turns[2].blocks.at(-1).outcome, "limited");
  assert.equal(loaded.turns[2].blocks.at(-1).reason, "request_size_limit");
  process.exitCode = 0;
});

test("locally rejected prompts stay out of subsequent requests after a limit change", async (t) => {
  const received = [];
  const srv = await createMockServer((i, body) => {
    received.push(JSON.stringify(body));
    return [{ content: "ok" }];
  });
  t.after(() => srv.close());
  const config = { baseUrl: srv.url, apiKey: "", model: "mock", systemPrompt: "s" };
  const session = new Session("local-limit", config);
  const stderr = [];
  const opts = { session, stdout() {}, stderr: (s) => stderr.push(s) };
  await runHeadless({ ...config, maxRequestChars: 18000 }, "前".repeat(20000) + "UNSENT", opts);
  assert.equal(process.exitCode, 1);
  assert.equal(received.length, 0);
  assert.doesNotMatch(stderr.join(""), /--continue/);
  const limited = (await loadSession("local-limit")).turns[0];
  assert.deepEqual(limited.messages, []);
  assert.match(limited.blocks[0].text, /UNSENT/);
  await runHeadless(config, "新问题", opts);
  assert.equal(process.exitCode, 0);
  assert.equal(received.length, 1);
  assert.match(received[0], /新问题/);
  assert.doesNotMatch(received[0], /UNSENT/);
});

test("headless: a session's stored model override is used for the request", async (t) => {
  const session = new Session("hs-model", { model: "base", systemPrompt: "s" });
  await session.setCwd(process.cwd());
  await session.setModel("deepseek-chat");
  let seenModel = null;
  const srv = await createMockServer((i, body) => {
    seenModel = body.model;
    return [{ content: "ok" }];
  });
  t.after(() => srv.close());
  await runHeadless({ baseUrl: srv.url, apiKey: "", model: "base", systemPrompt: "s" }, "hi", {
    session,
    stdout: () => {},
    stderr: () => {},
  });
  assert.equal(seenModel, "deepseek-chat");
  const loaded = await loadSession("hs-model");
  assert.equal(loaded.turns[0].config.model, "deepseek-chat", "the persisted turn records the override");
});

test("headless: resumed session uses its persisted cwd", async (t) => {
  const config = { apiKey: "", model: "mock", systemPrompt: "s" };
  const session = new Session("hs-resume-cwd", config);
  const expected = join(process.cwd(), "src");
  await session.setCwd(expected);
  let observedCwd = null;
  const srv = await createMockServer((i, body) => {
    if (i === 0) {
      return [{ tool_calls: [{ index: 0, id: "c1", function: { name: "bash", arguments: '{"command":"pwd"}' } }] }];
    }
    const tool = JSON.parse(body.messages.at(-1).content);
    observedCwd = tool.stdout.trim();
    return [{ content: "ok" }];
  });
  t.after(() => srv.close());
  config.baseUrl = srv.url;
  await runHeadless(config, "where", { session, stdout: () => {}, stderr: () => {} });
  assert.equal(observedCwd, expected);
});

test("headless: persisted usage drives real-token compaction on a resumed run", async (t) => {
  // Seed a session with 12 turns whose last timing block reports a real
  // context at/over the 400k-token budget (prompt 399900 + completion 150).
  const config = { apiKey: "", model: "mock", systemPrompt: "s" };
  const session = new Session("hs-compact", config);
  const mkTurn = (n) => ({
    config: { baseUrl: "http://mock", model: "mock", systemPrompt: "s" },
    messages: [
      { role: "user", content: `q${n}` },
      { role: "assistant", content: `a${n}`.repeat(800) },
    ],
    blocks: [
      { kind: "user", text: `q${n}` },
      { kind: "assistant", text: "ok" },
      {
        kind: "timing",
        summary: "completed in 100ms",
        durationMs: 100,
        usage: { prompt_tokens: 399_900, completion_tokens: 150, total_tokens: 400_050, reasoning_tokens: 0, cached_tokens: 0 },
      },
    ],
  });
  for (let i = 1; i <= 12; i++) await session.appendTurn(mkTurn(i));

  const err = [];
  let lastBody = null;
  const srv = await createMockServer((i, body) => {
    lastBody = body;
    return [{ content: "fresh" }];
  });
  t.after(() => srv.close());
  config.baseUrl = srv.url;

  await runHeadless(config, "next", { session, stdout: () => {}, stderr: (s) => err.push(s) });

  assert.ok(err.join("").includes("compacted"), "persisted real tokens trigger compaction on resume");
  assert.ok(
    lastBody.messages.some((m) => m.role === "assistant" && /context digest/.test(m.content)),
    "the compacted summary is sent",
  );
  const users = lastBody.messages.filter((m) => m.role === "user").map((m) => m.content);
  assert.deepEqual(users, ["q5", "q6", "q7", "q8", "q9", "q10", "q11", "q12", "next"], "keeps the last 8 turns plus the new prompt");
});

test("headless: later request failure preserves completed tools and cwd", async (t) => {
  const srv = await createMockServer((i) => {
    if (i === 0) {
      return [{ tool_calls: [{ index: 0, id: "c1", function: { name: "bash", arguments: '{"command":"cd src"}' } }] }];
    }
    throw new Error("after tool");
  });
  t.after(() => srv.close());
  const config = { baseUrl: srv.url, apiKey: "", model: "mock", systemPrompt: "s", maxRetries: 0 };
  const session = new Session("hs-partial", config);
  await runHeadless(config, "change directory", { session, stdout: () => {}, stderr: () => {} });
  const loaded = await loadSession("hs-partial");
  assert.ok(loaded.turns[0].messages.some((message) => message.role === "tool"));
  assert.equal(loaded.meta.cwd, join(process.cwd(), "src"));
  process.exitCode = 0;
});

test("provider context refusal remains auditable without contaminating the next request", async (t) => {
  const { restoreConversation } = await import("../src/core/restore.mjs");
  const { readUsage, readTrail } = await import("../src/history.mjs");
  const bodies = [];
  const srv = await createMockServer((i, body) => {
    bodies.push(JSON.stringify(body));
    if (i === 1) return { status: 400, body: { error: { code: "context_length_exceeded" } } };
    return [{ content: "ok" }, { usage: { prompt_tokens: 800, completion_tokens: 2, total_tokens: 802 } }];
  });
  t.after(() => srv.close());
  const config = { baseUrl: srv.url, apiKey: "", model: "mock", systemPrompt: "s", maxRetries: 2 };
  const session = new Session("远端拒绝", config);
  const opts = { session, stdout() {}, stderr() {} };
  await runHeadless(config, "first", opts);
  const rejected = "拒绝".repeat(200);
  const refusal = await runHeadless(config, rejected, opts);
  assert.equal(refusal.reason, "prompt_context_limit");
  assert.equal(srv.calls(), 2);
  const replay = restoreConversation(await loadSession(session.name));
  assert.equal(replay.prompts.at(-1), rejected);
  assert.equal(replay.history.length, 2);
  await runHeadless(config, "z", opts);
  assert.equal(process.exitCode, 0);
  assert.match(bodies[2], /first/);
  assert.doesNotMatch(bodies[2], /拒绝/);
  const summary = (await readUsage(session.name)).report;
  assert.equal(summary.requests, 3);
  assert.equal(summary.reconciled, 2);
  assert.equal(summary.totals.complete, false);
  assert.equal((await readTrail(session.name)).complete, false);
});

test("a rejected continuation leaves the last attempted task resumable", async (t) => {
  const srv = await createMockServer((i) => i === 0
    ? { status: 400, body: { error: { code: "other_error" } } }
    : [{ content: "ok" }, { usage: { prompt_tokens: 900, completion_tokens: 5, total_tokens: 905 } }]);
  t.after(() => srv.close());
  const config = { baseUrl: srv.url, apiKey: "", model: "mock", systemPrompt: "s" };
  const session = new Session("retry-local", config);
  const opts = { session, stdout() {}, stderr() {} };
  await runHeadless(config, "first", opts);
  await runHeadless({ ...config, maxRequestChars: 500 }, "", { ...opts, continueRun: true });
  assert.equal(srv.calls(), 1);
  await runHeadless(config, "", { ...opts, continueRun: true });
  assert.equal(process.exitCode, 0);
  const { turns } = await loadSession(session.name);
  assert.equal(turns[2].parentRunId, turns[0].runId);
});

test("a local size stop adds zero to both trail and usage", async (t) => {
  const { readUsage, readTrail } = await import("../src/history.mjs");
  const srv = await createMockServer(() => [
    { content: "ok" }, { usage: { prompt_tokens: 900, completion_tokens: 5, total_tokens: 905 } },
  ]);
  t.after(() => srv.close());
  const config = { baseUrl: srv.url, apiKey: "", model: "mock", systemPrompt: "s" };
  const session = new Session("account-local", config);
  const opts = { session, stdout() {}, stderr() {} };
  await runHeadless(config, "first", opts);
  await runHeadless({ ...config, maxRequestChars: 500 }, "local", opts);
  assert.equal(process.exitCode, 1);
  process.exitCode = 0;
  const { report } = await readUsage(session.name);
  const trail = await readTrail(session.name);
  assert.equal(trail.complete, true);
  assert.equal(report.totals.complete, true);
  assert.equal(trail.tokens, 905);
  assert.equal(trail.tokens, report.totals.total_tokens);
  assert.equal(trail.turns[1].tokens, 0);
});
