import assert from "node:assert/strict";
import { test } from "node:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runTurn } from "../src/agent.mjs";
import { runHeadless } from "../src/headless.mjs";
import { MinimalTui } from "../src/tui.mjs";
import { Session, loadSession } from "../src/session/index.mjs";
import { createMockServer } from "./helpers/mock-llm.mjs";

const call = { index: 0, id: "c1", function: {
  name: "write", arguments: '{"path":"effect.txt","content":"done","ensureFinalNewline":true}',
} };

test("a run-start write failure rejects before the run begins", async (t) => {
  const home = mkdtempSync(join(tmpdir(), "argus-run-start-perm-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const previous = process.env.ARGUS_HOME;
  process.env.ARGUS_HOME = home;
  t.after(() => {
    if (previous === undefined) delete process.env.ARGUS_HOME;
    else process.env.ARGUS_HOME = previous;
  });
  mkdirSync(join(home, "sessions"), { recursive: true, mode: 0o700 });
  const file = join(home, "sessions", "start-perm.jsonl");
  // A directory at the session path makes the run-start append fail for real
  // (the writer also normalizes plain file permissions to 0600 first).
  mkdirSync(file);
  const session = new Session("start-perm", { model: "mock" });
  try {
    await assert.rejects(
      session.beginRun({ runId: "r1", prompt: "go", cwd: home, model: "mock" }),
      (error) => ["EISDIR", "EACCES", "EPERM"].includes(error.code)
    );
  } finally {
    chmodSync(file, 0o700);
  }
});

test("a permission failure at a checkpoint stops the turn before the effect", async (t) => {
  const home = mkdtempSync(join(tmpdir(), "argus-checkpoint-perm-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const cwd = mkdtempSync(join(tmpdir(), "argus-checkpoint-perm-cwd-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const previous = process.env.ARGUS_HOME;
  process.env.ARGUS_HOME = home;
  t.after(() => {
    if (previous === undefined) delete process.env.ARGUS_HOME;
    else process.env.ARGUS_HOME = previous;
  });
  const srv = await createMockServer(() => [{ tool_calls: [call] }]);
  t.after(() => srv.close());
  const session = new Session("checkpoint-perm", { model: "mock" });
  await assert.rejects(runTurn({ baseUrl: srv.url, apiKey: "", model: "mock", systemPrompt: "s" },
    [], "write it", () => {}, {
      cwd,
      onRunStart: async (data) => {
        await session.beginRun(data);
        chmodSync(session.file, 0o400);
      },
      onCheckpoint: ({ runId, kind, ...payload }) => session.checkpoint(runId, kind, payload),
    }), (error) => error.code === "EACCES");
  chmodSync(session.file, 0o600);
  assert.equal(existsSync(join(cwd, "effect.txt")), false, "no effect without a saved checkpoint");
  assert.equal(srv.calls(), 1);
  const loaded = await loadSession("checkpoint-perm");
  assert.equal(loaded.meta.unfinishedRuns.length, 1);
  assert.equal(loaded.meta.unfinishedRuns[0].uncertainCalls.length, 0);
  assert.equal(loaded.turns.some((turn) => (turn.blocks ?? []).some((block) => block.kind === "timing")), false,
    "the run is not sealed as complete");
});

test("a run-end write failure leaves the run unfinished and recoverable", async (t) => {
  const home = mkdtempSync(join(tmpdir(), "argus-run-end-perm-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const previous = process.env.ARGUS_HOME;
  process.env.ARGUS_HOME = home;
  t.after(() => {
    if (previous === undefined) delete process.env.ARGUS_HOME;
    else process.env.ARGUS_HOME = previous;
  });
  const srv = await createMockServer(() => [{ content: "ok" }]);
  t.after(() => srv.close());
  const session = new Session("end-perm", { model: "mock" });
  let runId;
  const result = await runTurn({ baseUrl: srv.url, apiKey: "", model: "mock", systemPrompt: "s" },
    [], "say ok", () => {}, {
      cwd: home,
      onRunStart: async (data) => { runId = data.runId; await session.beginRun(data); },
      onCheckpoint: ({ runId: id, kind, ...payload }) => session.checkpoint(id, kind, payload),
    });
  chmodSync(session.file, 0o400);
  try {
    await assert.rejects(
      session.endRun(runId, { messages: result.messages, blocks: [] }),
      (error) => error.code === "EACCES"
    );
  } finally {
    chmodSync(session.file, 0o600);
  }
  const loaded = await loadSession("end-perm");
  assert.equal(loaded.meta.unfinishedRuns.length, 1, "the unsealed run remains recoverable");
  assert.equal(loaded.meta.unfinishedRuns[0].uncertainCalls.length, 0);
  assert.equal(loaded.turns.some((turn) => (turn.blocks ?? []).some((block) => block.kind === "timing")), false,
    "the run is not sealed as complete");
});

test("an assistant sync failure aborts before any tool effect", async (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "argus-assistant-fail-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const srv = await createMockServer(() => [{ tool_calls: [call] }]);
  t.after(() => srv.close());
  await assert.rejects(runTurn({ baseUrl: srv.url, apiKey: "", model: "mock", systemPrompt: "s" },
    [], "write it", () => {}, { cwd, onCheckpoint: async ({ kind }) => {
      if (kind === "assistant") throw new Error("simulated assistant sync failure");
    } }), /simulated assistant sync failure/);
  assert.equal(existsSync(join(cwd, "effect.txt")), false, "no effect without a saved assistant call");
  assert.equal(srv.calls(), 1, "the turn stops instead of asking the model again");
});

test("an intent sync failure prevents the filesystem effect", async (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "argus-intent-fail-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const srv = await createMockServer(() => [{ tool_calls: [call] }]);
  t.after(() => srv.close());
  await assert.rejects(runTurn({ baseUrl: srv.url, apiKey: "", model: "mock", systemPrompt: "s" },
    [], "write it", () => {}, { cwd, onCheckpoint: async ({ kind }) => {
      if (kind === "tool_intent") throw new Error("simulated disk full");
    } }), /simulated disk full/);
  assert.equal(existsSync(join(cwd, "effect.txt")), false);
});

test("a result sync failure leaves an intent-only recovery state after the effect", async (t) => {
  const home = mkdtempSync(join(tmpdir(), "argus-result-fail-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const oldHome = process.env.ARGUS_HOME;
  process.env.ARGUS_HOME = home;
  t.after(() => {
    if (oldHome === undefined) delete process.env.ARGUS_HOME;
    else process.env.ARGUS_HOME = oldHome;
  });
  const srv = await createMockServer(() => [{ tool_calls: [call] }]);
  t.after(() => srv.close());
  const session = new Session("result-fail", { model: "mock" });
  await assert.rejects(runTurn({ baseUrl: srv.url, apiKey: "", model: "mock", systemPrompt: "s" },
    [], "write it", () => {}, { cwd: home,
      onRunStart: (data) => session.beginRun(data),
      onCheckpoint: ({ runId, kind, ...payload }) => kind === "tool_result"
        ? Promise.reject(new Error("simulated result sync failure"))
        : session.checkpoint(runId, kind, payload),
    }), /simulated result sync failure/);
  assert.equal(existsSync(join(home, "effect.txt")), true);
  await session.ownerRelease(); // simulate the process ending before run_end
  const loaded = await loadSession("result-fail");
  assert.deepEqual(loaded.meta.unfinishedRuns[0].uncertainCalls, [1]);
});

test("frontends do not seal a run after a result checkpoint failure", async (t) => {
  const home = mkdtempSync(join(tmpdir(), "argus-frontend-result-fail-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const oldHome = process.env.ARGUS_HOME;
  const oldExitCode = process.exitCode;
  process.env.ARGUS_HOME = home;
  t.after(() => {
    if (oldHome === undefined) delete process.env.ARGUS_HOME;
    else process.env.ARGUS_HOME = oldHome;
    process.exitCode = oldExitCode;
  });
  const srv = await createMockServer(() => [{ tool_calls: [call] }]);
  t.after(() => srv.close());
  const config = { baseUrl: srv.url, apiKey: "", model: "mock", systemPrompt: "s" };
  for (const frontend of ["headless", "tui"]) {
    const session = new Session(frontend, config);
    const realCheckpoint = session.checkpoint.bind(session);
    session.checkpoint = (runId, kind, payload) => kind === "tool_result"
      ? Promise.reject(new Error("simulated result sync failure"))
      : realCheckpoint(runId, kind, payload);
    if (frontend === "headless") {
      const errors = [];
      await runHeadless(config, "write it", { session, cwd: home,
        stdout: () => {}, stderr: (value) => errors.push(value) });
      assert.match(errors.join(""), /simulated result sync failure/);
    } else {
      const tui = new MinimalTui(config, { session, sessionName: frontend, initialCwd: home });
      tui.editor.buffer = "write it";
      await tui.submit();
      assert.ok(tui.blocks.some((block) => /simulated result sync failure/.test(block.text ?? "")));
      assert.equal(tui.recoveryRequired, true);
      tui.editor.buffer = "try again";
      await tui.submit();
      assert.ok(tui.blocks.some((block) => /use \/resume tui/.test(block.text ?? "")));
    }
    assert.equal(session.ownerRelease, null);
    const loaded = await loadSession(frontend);
    assert.deepEqual(loaded.meta.unfinishedRuns[0].uncertainCalls, [1]);
    assert.equal(loaded.turns[0].recovered, true);
  }
});

test("metadata failures release ownership and keep both frontends on a recoverable prefix", async (t) => {
  const home = mkdtempSync(join(tmpdir(), "argus-metadata-failure-"));
  const previousHome = process.env.ARGUS_HOME;
  const previousExit = process.exitCode;
  process.env.ARGUS_HOME = home;
  t.after(() => {
    rmSync(home, { recursive: true, force: true });
    if (previousHome === undefined) delete process.env.ARGUS_HOME;
    else process.env.ARGUS_HOME = previousHome;
    process.exitCode = previousExit;
  });
  const srv = await createMockServer(() => [{ content: "ready" }]);
  t.after(() => srv.close());
  const config = { baseUrl: srv.url, apiKey: "", model: "mock", systemPrompt: "s" };
  for (const method of ["setCwd", "setConfig", "endRun"]) {
    for (const frontend of ["headless", "tui"]) {
      const session = new Session(frontend + method, config);
      session[method] = async () => { throw new Error("injected write error"); };
      if (frontend === "headless") {
        const output = [];
        await runHeadless(config, "do work", { session, json: true, stdout: (s) => output.push(s), stderr: () => {} });
        assert.equal(process.exitCode, 1);
        assert.deepEqual(output, []);
      } else {
        const tui = new MinimalTui(config, { session, sessionName: session.name });
        tui.editor.buffer = "do work";
        await tui.submit();
        assert.equal(tui.recoveryRequired, true);
        assert.equal(tui.mode, "idle");
        assert.equal(tui.blocks.some((block) => block.kind === "timing"), false);
        assert.match(tui.blocks.at(-1).text, /injected write error/);
        const before = srv.calls();
        tui.editor.buffer = "again";
        await tui.submit();
        assert.equal(srv.calls(), before);
      }
      assert.equal(existsSync(session.file + ".lock"), false);
      const saved = await loadSession(session.name);
      assert.equal(saved.turns.length, 1);
      assert.equal(saved.turns[0].unfinished, true);
      assert.equal(saved.turns[0].messages.at(-1).content, "ready");
      await new Session(session.name, config).setCwd(home);
    }
  }
});
