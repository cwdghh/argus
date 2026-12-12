/** Small, non-recursive directory pages and the optional read-only boundary. */
import { opendir, realpath, stat } from "node:fs/promises";
import { isAbsolute, relative, sep } from "node:path";
import { credentialName } from "./approval.mjs";

function sensitive(name) {
  return name.toLowerCase() === ".git" || credentialName(name);
}

function checkPath(root, file) {
  const path = relative(root, file);
  if (isAbsolute(path) || root.split(sep).some(sensitive) || path.split(sep).some((part) => part === ".." || sensitive(part))) {
    throw new Error("read-only mode excludes paths outside the project directory and common credential paths");
  }
}

export async function inspectPath(file, root) {
  if (root) {
    // Check both spellings, including a benign-looking symlink to a private file.
    checkPath(root, file);
    file = await realpath(file);
    checkPath(await realpath(root), file);
  }
  const info = await stat(file);
  if (!info.isDirectory() && !info.isFile()) throw new Error("expected a regular file or directory");
  return { file, directory: info.isDirectory() };
}

export async function directoryPage(file, { offset = 1, limit = 100, maxChars = 50_000, readOnly = false }) {
  const entries = [];
  const pageSize = Math.min(limit, 200);
  let index = 0;
  let bytes = 0;
  // Stream one extra name to detect continuation, even for huge generated folders.
  for await (const entry of await opendir(file)) {
    if (readOnly && sensitive(entry.name)) continue;
    if (++index < offset) continue;
    const name = entry.name + (entry.isDirectory() ? "/" : entry.isSymbolicLink() ? "@" : "");
    const size = JSON.stringify(name).length + 1;
    if (entries.length >= pageSize || bytes + size + JSON.stringify(file).length + 128 > maxChars) {
      if (!entries.length) return { error: true, message: "directory entry exceeds the tool-result limit" };
      return { path: file, directory: true, entries, truncated: true, nextOffset: index };
    }
    entries.push(name);
    bytes += size;
  }
  return { path: file, directory: true, entries };
}
