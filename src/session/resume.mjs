/**
 * Folder-scoped default session resolution: prefer an available session
 * whose working directory sits inside the current folder, so re-running in
 * a repo picks the session that worked there — without ever auto-resuming
 * a session from an unrelated folder.
 */
import { resolve } from "node:path";
import { realpathSync } from "node:fs";
import { listSessions } from "./catalog.mjs";
import { newSessionName } from "./paths.mjs";
import { scanSessionMeta } from "./reader.mjs";

// How many of the newest sessions the folder-matched default resume considers.
// A recency-prioritized search stays fast on startup; older sessions remain
// reachable via `/resume <tab>` or `--session`.
const RESUME_SCAN_LIMIT = 20;

/** Does `candidate` live inside (or equal) `folder`? Boundary-aware, so
 *  `/repo/src` matches `/repo` but `/repo-x` does not. */
function withinFolder(candidate, folder) {
  const norm = (p) => (p === "/" ? p : p.replace(/\/+$/, "").replace(/\\+$/, ""));
  const c = norm(candidate);
  const f = norm(folder);
  if (f === "/") return true; // the filesystem root contains everything
  return c === f || c.startsWith(f + "/") || (process.platform === "win32" && c.startsWith(f + "\\"));
}

/** An explicit target must not silently relocate an unrelated conversation. */
export function checkProject(target, saved, tabName) {
  if (!target || !saved || target === saved) return;
  let canonical = saved;
  try { canonical = realpathSync(saved); } catch { /* report the saved path */ }
  if (!withinFolder(canonical, realpathSync(target))) {
    const hint = tabName ? "Reopen the saved tab with argus --open " + tabName + "."
      : "Use --cwd with the saved folder.";
    throw new Error(`This session belongs to ${saved}. Choose a different session for ${target}. ${hint}`);
  }
}

/**
 * Prefer the newest available exact directory match, then the newest in one of
 * its subfolders (e.g. running in the repo root also matches sessions that
 * ended inside it), scanning the newest `limit` sessions. Returns null when
 * nothing recent relates to this folder.
 */
export async function latestSessionForCwd(cwd, { limit = RESUME_SCAN_LIMIT } = {}) {
  const listed = await listSessions();
  const bounded = limit > 0 ? listed.slice(0, limit) : listed;
  let nested = null;
  for (const item of bounded) {
    if (item.state !== "saved") continue;
    let meta;
    try {
      // Scan metadata through the entire file to honor later cwd changes,
      // without retaining or reconstructing turns. A torn session must not block startup
      // — skip it and keep looking (loadSession will warn if it is resumed).
      meta = await scanSessionMeta(item.name);
    } catch {
      continue;
    }
    const sessionCwd = meta.cwd;
    if (typeof sessionCwd !== "string" || !withinFolder(sessionCwd, cwd)) continue;
    if (resolve(sessionCwd) === resolve(cwd)) return item.name;
    nested ??= item.name;
  }
  return nested;
}

/** Discovery uses only metadata and never includes prompts, config or credentials. */
export async function savedProjects(folder = null) {
  const roots = folder ? [resolve(folder), realpathSync(folder)] : [];
  const results = [];
  for (const { name, mtime, state } of await listSessions()) {
    const meta = await scanSessionMeta(name);
    const cwd = typeof meta.cwd === "string" ? meta.cwd : null;
    if (!folder || (cwd && roots.some((root) => withinFolder(cwd, root)))) results.push({ name, cwd, mtime, state });
  }
  return results;
}

/** A fresh session is safer than silently borrowing a busy or unrelated one. */
export async function defaultSessionName(cwd) {
  return (await latestSessionForCwd(cwd)) ?? newSessionName();
}
