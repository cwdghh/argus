/** Local accident prevention. These recognizers do not isolate shell code. */
import { realpath } from "node:fs/promises";
import { dirname, resolve, sep } from "node:path";

export function credentialName(name) {
  return name !== ".env.example" &&
    /^(?:\.ssh|\.aws|\.npmrc|\.netrc|\.git-credentials|\.env(?:\..*)?|.*\.(?:key|pem))$/i.test(name);
}

function protectedPath(path) {
  return path.split(sep).some(credentialName) || /(?:^|\/)\.git\/config$/i.test(path);
}

async function existingTarget(file) {
  try { return await realpath(file); }
  catch (err) {
    if (err.code !== "ENOENT") throw err;
    // A new file can be created under a directory symlink.
    return realpath(dirname(file)).catch((error) => {
      if (error.code !== "ENOENT") throw error;
      return null;
    });
  }
}

export async function fileApproval({ path }, { cwd, readOnlyRoot } = {}) {
  // Inspection mode has its own non-overridable path checks.
  if (readOnlyRoot) return null;
  const file = resolve(cwd ?? process.cwd(), path);
  const reason = "possible credentials, file data may reach the provider and local session";
  if (protectedPath(file)) return reason;
  const target = await existingTarget(file);
  return target && protectedPath(target) ? reason + " (target " + target + ")" : null;
}

const DESTRUCTIVE_PATTERNS = [
  /(?:^|[\s;|&(/])(?:rm|rmdir|unlink|shred|chmod|chown|chgrp)(?=\s|$)/i,
  /\bfind\b[^\n;&|]*\s-delete\b/i,
  /\bdd\b/,
  /\bmkfs(\.\w+)?\b/,
  /\bmke2fs\b/,
  /\bfdisk\b/,
  /\bparted\b/,
  /\bshutdown\b/,
  /\breboot\b/,
  /\bhalt\b/,
  /\bpoweroff\b/,
  /:\(\)\s*\{\s*:\|\s*:\s*&\s*\}\s*:\s*;/,
];

const PUBLISH_PATTERNS = [
  /\bgh\s+(?:pr|release|issue)\s+(?:create|publish|merge|comment)\b/i,
  /\b(?:npm|pnpm|yarn|cargo)\s+(?:publish|unpublish)\b/i,
];

export function shellApproval({ command }) {
  const joined = String(command).replace(/\\\r?\n/g, "");
  // Match the Git subcommand, not e.g. a file called "push" in a diff.
  const git = /\bgit\s+(?:(?:-[Cc]\s+(?:"[^"]*"|'[^']*'|[^\s'"]+)|--\S+)\s+)*(\w[\w-]*)([^\n;&|]*)/g;
  for (const [, action, args] of joined.matchAll(git)) {
    if (["push", "send-email"].includes(action)) return "possible external publication or remote change";
    if (["clean", "restore"].includes(action) ||
        (action === "reset" && /\s--hard\b/.test(args)) ||
        (action === "checkout" && /\s(?:--force|-f|--)(?=\s|$)/.test(args))) {
      return "possible loss of local Git changes";
    }
  }
  if (DESTRUCTIVE_PATTERNS.some((re) => re.test(joined))) return "potential data loss or permission change";
  if (PUBLISH_PATTERNS.some((re) => re.test(joined))) return "possible external publication or remote change";
  // Recognize common literal file operands, including --flag=path. No shell
  // parsing or evaluation. Scripts and computed names can bypass this check.
  const words = joined.split(/[\s'"=;&|()<>]+/);
  if (words.some(protectedPath)) return "possible credential access";
  return null;
}
