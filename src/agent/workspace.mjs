/** Bounded, asynchronous Git observations. Never save the file contents. */
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { open } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";

const exec = promisify(execFile);
const MAX_GIT_OUTPUT = 8 * 1024 * 1024;
const MAX_UNTRACKED_FILES = 100;
const MAX_UNTRACKED_BYTES = 20 * 1024 * 1024;

async function git(cwd, ...args) {
  const { stdout } = await exec("git", ["--no-optional-locks", ...args], {
    cwd, maxBuffer: MAX_GIT_OUTPUT, timeout: 5000, encoding: "buffer",
  });
  return stdout;
}

function add(hash, data) {
  hash.update(String(Buffer.byteLength(data)) + ":").update(data);
}

// Check type and size on the same descriptor we read. Bound growth after
// stat and refuse links and FIFOs instead of following or waiting on them.
async function hashUntracked(root, hash) {
  const names = await git(root, "ls-files", "--others", "--exclude-standard", "-z");
  const paths = names.toString().split("\0").filter(Boolean);
  if (paths.length > MAX_UNTRACKED_FILES || !Buffer.from(names.toString()).equals(names)) return null;
  const group = createHash("sha256");
  let remaining = MAX_UNTRACKED_BYTES;
  for (const path of paths) {
    const file = await open(join(root, path), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const before = await file.stat();
      if (!before.isFile() || before.size > remaining) return null;
      remaining -= before.size;
      const content = Buffer.allocUnsafe(before.size);
      for (let pos = 0; pos < content.length;) {
        const { bytesRead } = await file.read(content, pos, content.length - pos, pos);
        if (!bytesRead) return null;
        pos += bytesRead;
      }
      const after = await file.stat();
      if (before.size !== after.size || before.ctimeMs !== after.ctimeMs) return null;
      for (const value of [path, String(before.mode), content]) {
        add(hash, value);
        add(group, value);
      }
    } finally { await file.close(); }
  }
  return group.digest("hex");
}

export async function workspaceFingerprint(cwd) {
  let dirty = null;
  try {
    const root = (await git(cwd, "rev-parse", "--show-toplevel")).toString().replace(/\n$/, "");
    const diff = ["diff", "--no-ext-diff", "--no-textconv", "--binary"];
    const [head, status, worktree, index] = await Promise.all([
      git(root, "rev-parse", "--revs-only", "HEAD"),
      git(root, "status", "--porcelain=v1", "-z", "--untracked-files=normal"),
      git(root, ...diff),
      git(root, ...diff, "--cached"),
    ]);
    dirty = status.length > 0;
    const hash = createHash("sha256");
    const parts = {};
    // Preserve the aggregate digest order of older sessions. Per-part hashes
    // let a later comparison explain a mismatch without storing the patch.
    for (const [key, value] of Object.entries({ root, head, status, worktree, index })) {
      add(hash, value);
      parts[key] = createHash("sha256").update(value).digest("hex");
    }
    parts.untracked = await hashUntracked(root, hash);
    if (!parts.untracked) return { hash: null, complete: false, dirty, reason: "untracked_limit_or_type" };
    return { hash: hash.digest("hex"), complete: true, dirty, parts };
  } catch {
    return { hash: null, complete: false, dirty, reason: "scope_unavailable" };
  }
}

export function compareWorkspace(saved, current) {
  if (!saved?.complete || !saved.hash) return { state: "unknown", reason: saved?.reason ?? "no_complete_snapshot" };
  if (!current?.complete || !current.hash) return { state: "unknown", reason: current?.reason ?? "scope_unavailable" };
  if (saved.hash === current.hash) return { state: "same", changes: [] };
  const changes = Object.keys(current.parts ?? {}).filter((key) => saved.parts?.[key] && saved.parts[key] !== current.parts[key]);
  if (changes.includes("root")) return { state: "unknown", reason: "different_worktree" };
  return { state: "changed", changes };
}
