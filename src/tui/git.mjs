/** User-facing Git views. Never send the local diff to the model. */
import { prefix } from "../graphemes.mjs";
import { execFile } from "node:child_process";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { promisify } from "node:util";

const exec = promisify(execFile);

async function git(cwd, ...args) {
  const { stdout } = await exec("git", [
    "--no-optional-locks", "--literal-pathspecs", "-c", "core.quotePath=false", ...args,
  ], { cwd, timeout: 5000, maxBuffer: 1024 * 1024 });
  return stdout.replace(/\n$/, "");
}

export async function gitBadge(cwd) {
  const output = await git(cwd, "status", "--porcelain=v1", "--branch");
  const [head, ...changes] = output.split("\n");
  const branch = head.replace(/^## (?:No commits yet on |Initial commit on )?/, "").split("...")[0];
  return { branch: branch || "?", dirty: changes.length > 0, dirtyCount: changes.length };
}

function preview(text) {
  const lines = prefix(text, 16000).split("\n");
  if (text.length <= 16000 && lines.length <= 160) return text;
  return lines.slice(0, 160).join("\n") + "\n… Partial preview. Narrow with /diff <path> or inspect with git diff.";
}

export async function workspaceDiff(cwd, path = "") {
  const scope = relative(cwd, resolve(cwd, path)) || ".";
  if (isAbsolute(scope) || scope.split(sep)[0] === "..") {
    throw new Error("Use a path inside the current directory.");
  }
  try {
    const status = await git(cwd, "status", "--porcelain=v1", "--untracked-files=normal", "--", scope);
    if (!status) return "No changes in this scope.";
    const diff = (...args) => git(cwd, "diff", "--no-color", "--no-ext-diff", "--no-textconv", ...args, "--", scope);
    const staged = await diff("--cached");
    const unstaged = await diff();
    return preview([
      "Local Git changes, including prior edits. Untracked paths only.",
      status,
      staged && "\nStaged\n" + staged,
      unstaged && "\nUnstaged\n" + unstaged,
    ].filter(Boolean).join("\n"));
  } catch (err) {
    if (err.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER") {
      throw new Error("Git output exceeds 1 MiB. Narrow with /diff <path>.");
    }
    if (err.code === "ENOENT") throw new Error("Git or the current directory is unavailable.");
    throw new Error(prefix(err.stderr?.trim() ?? "", 320) || "Cannot inspect changes. Check git status in this folder.");
  }
}
