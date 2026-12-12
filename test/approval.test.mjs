import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { executeToolCall } from "../src/agent/tool-call.mjs";
import { shellApproval } from "../src/tools/approval.mjs";
import { MinimalTui } from "../src/tui.mjs";

function fixture(t) {
  const cwd = mkdtempSync(join(tmpdir(), "argus-approval-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  writeFileSync(join(cwd, ".env"), "fixture-secret");
  writeFileSync(join(cwd, ".env.example"), "template");
  mkdirSync(join(cwd, ".ssh"));
  symlinkSync(".env", join(cwd, "link"));
  symlinkSync(".ssh", join(cwd, "directory"));
  const run = (name, args, opts = {}) => executeToolCall(
    { id: "id", function: { name, arguments: JSON.stringify(args) } },
    { cwd, maxToolResultChars: 50000, ...opts },
  );
  return { cwd, run };
}

test("credential file calls are blocked before intent and cannot leak the existing file", async (t) => {
  const { cwd, run } = fixture(t);
  const beforeExecute = () => assert.fail("no approved intent");
  for (const [name, args] of [
    ["read", { path: ".env" }],
    ["read", { path: "link" }],
    ["edit", { path: "link", edits: [{ old: "fixture", new: "changed" }] }],
    ["write", { path: "directory/config", content: "new", ensureFinalNewline: false }],
    ["write", { path: ".env", content: "new", ensureFinalNewline: false, overwrite: true }],
  ]) {
    const result = await run(name, args, { beforeExecute });
    assert.equal(result.executed, false);
    assert.match(result.result.message, /requires approval/);
    assert.doesNotMatch(JSON.stringify(result), /fixture-secret/);
  }
  assert.equal(readFileSync(join(cwd, ".env"), "utf8"), "fixture-secret");
  assert.match((await run("read", { path: ".env.example" })).result.numberedText, /template/);
});

test("approval covers one call and cannot override read-only or cancellation", async (t) => {
  const { cwd, run } = fixture(t);
  const path = ".env";
  let decisions = 0;
  const authorize = async (request) => {
    assert.equal(request.args.path, path);
    assert.match(request.reason, /provider/);
    return ++decisions === 1;
  };
  assert.equal((await run("read", { path }, { authorize })).executed, true);
  assert.equal((await run("read", { path }, { authorize })).executed, false);
  const denied = await run("read", { path }, { authorize, readOnlyRoot: cwd });
  assert.equal(denied.result.error, true);
  assert.equal(decisions, 2);
  const stop = new AbortController();
  const cancelled = await run("read", { path }, { signal: stop.signal, authorize: () => {
    stop.abort();
    return true;
  } });
  assert.equal(cancelled.executed, false);
  assert.equal(cancelled.result.aborted, true);
});

test("literal credential, publication and loss risks use the approval path", () => {
  for (const command of ["rm file", "/bin/rm -f file", "find . -delete", "chmod 600 file",
    "git reset --hard", "git clean -fd", "git restore -- file", "git checkout -- file",
    "git push origin topic", "git -C repo push", "git -C 'my repo' push", "gh pr create", "npm publish",
    "cat '.env.local'", "cat ~/.ssh/config", "cat .git/config", "cat .netrc"]) {
    assert.ok(shellApproval({ command }), command);
  }
  for (const command of ["git diff -- src", "git status --short", "npm test", "node --check a.mjs",
    "git diff -- push clean", "rg model .env.example", "npm run verify"]) {
    assert.equal(shellApproval({ command }), null, command);
  }
});

test("a file approval shows the path and reason, and pasted text never decides", async () => {
  const tui = new MinimalTui({ model: "mock" });
  const answer = tui.confirm({ tool: "write", args: { path: ".env", content: "private" }, reason: "credential file" });
  assert.match(tui.blocks.at(-1).text, /\.env\ncredential file/);
  assert.doesNotMatch(tui.blocks.at(-1).text, /private/);
  tui.pasteLiteral("y");
  tui.insertText("your next task");
  assert.ok(tui.pendingConfirm);
  tui.insertText("n");
  assert.equal(await answer, false);
});
