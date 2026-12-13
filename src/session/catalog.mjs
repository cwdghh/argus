/** Saved-session discovery and explicit housekeeping operations. */
import { prefix } from "../graphemes.mjs";
import { readdir, stat, rm, access, rename, open } from "node:fs/promises";
import { join, basename } from "node:path";
import { contextDir, ensureDir, nameError, sanitizeName, sessionFilePath, sessionsDir } from "./paths.mjs";
import { loadSession, scanSessionMeta, sessionStamp } from "./reader.mjs";
import { acquireSessionOwnership, sessionActivity } from "./ownership.mjs";

/** Poll writer activity without loading any transcript or reordering the list. */
export async function activitySnapshot(entries) {
  const names = entries ? entries.map((entry) => entry.name) : await readdir(sessionsDir());
  const locks = new Set(names.filter((name) => name.endsWith(".lock")).map((name) => name.toLowerCase()));
  if (!locks.size) return () => "saved";
  return (name) => sessionActivity(sessionFilePath(name), locks);
}

/** List sessions (name, file, mtime, size, state), newest first. Stats run
 *  concurrently — startup calls this a few times in a row and a directory with
 *  hundreds of sessions used to serialize one stat() at a time. */
export async function listSessions() {
  const dir = sessionsDir();
  let files;
  try { files = await readdir(dir, { withFileTypes: true }); }
  catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
  const activity = await activitySnapshot(files);
  const entries = files.filter((entry) => entry.isFile() && entry.name.endsWith(".jsonl"));
  const sessions = (
    await Promise.all(
      entries.map(async (e) => {
        try {
          const st = await stat(join(dir, e.name));
          const name = sanitizeName(basename(e.name, ".jsonl"));
          return name ? { name, file: join(dir, e.name), mtime: st.mtimeMs, size: st.size, state: await activity(name) } : null;
        } catch {
          return null; // ignore unreadable entries
        }
      })
    )
  ).filter(Boolean);
  sessions.sort((a, b) => b.mtime - a.mtime);
  return sessions;
}

/** List concise session metadata for the TUI. */
export async function sessionSummaries(limit = 20) {
  const listed = (await listSessions()).slice(0, Math.max(0, limit));
  return Promise.all(
    listed.map(async (item) => {
      let loaded;
      try {
        loaded = await loadSession(item.name, {
          projectTurn: (turn) => {
            const message = turn.messages?.find((m) => m.role === "user");
            return prefix(String(message?.content ?? "").replace(/\s+/g, " ").trim(), 200);
          },
        });
      } catch (err) {
        return { name: item.name, mtime: item.mtime, size: item.size, turns: 0, lastPrompt: "", error: err.message };
      }
      const turns = loaded?.turns ?? [];
      const lastPrompt = turns.findLast(Boolean) ?? "";
      return { name: item.name, mtime: item.mtime, size: item.size, turns: turns.length, lastPrompt, cwd: loaded?.meta.cwd };
    })
  );
}

/**
 * Delete all but the newest `keep` sessions (by mtime), never touching
 * `exclude`. `keep <= 0` keeps everything. Returns how many were removed.
 */
export async function pruneSessions(keep, { exclude } = {}) {
  if (!Number.isInteger(keep) || keep <= 0) return 0;
  const listed = await listSessions();
  const doomed = [];
  let kept = 0;
  for (const item of listed) {
    if (item.name === exclude || kept < keep) {
      kept++;
      continue;
    }
    doomed.push(item);
  }
  const removed = await Promise.all(doomed.map(async ({ file, name, size, mtime }) => {
    let release;
    try {
      release = await acquireSessionOwnership(file);
      // Recheck under ownership. Spelling alone cannot protect a picked
      // session on a case-insensitive volume or through a hard link.
      if (exclude && await sameSession(name, exclude)) return false;
      const info = await stat(file);
      if (info.nlink > 1 || info.size !== size || info.mtimeMs !== mtime) return false;
      const metadata = await scanSessionMeta(name);
      await rm(file, { force: true });
      if (metadata.sessionId) await rm(contextDir(metadata.sessionId), { recursive: true, force: true });
      return true;
    } catch {
      return false; // active owner or unreadable/racing file: leave it alone
    } finally {
      if (release) await release();
    }
  }));
  return removed.filter(Boolean).length;
}

/** Case aliases on macOS and hard links can point to one saved file. */
export async function sameSession(left, right) {
  if (left === right) return true;
  try {
    const [a, b] = await Promise.all([left, right].map((name) => stat(sessionFilePath(name), { bigint: true })));
    return a.dev === b.dev && a.ino === b.ino;
  } catch (error) {
    if (error.code === "ENOENT") return false;
    throw error;
  }
}

/** Bind an interactive decision to the actual local file observed beforehand. */
export async function deletionStamp(name) {
  const stamp = await sessionStamp(sessionFilePath(name));
  if (stamp == null) throw new Error("session not found: " + name);
  return stamp;
}

/** Delete one saved session by exact name, never the explicitly excluded one. */
export async function deleteSession(name, { exclude, expected, isOpen } = {}) {
  const safe = sanitizeName(name);
  if (!safe) throw new Error(nameError(name) ?? `invalid session name: ${name}`);
  if (exclude && await sameSession(safe, exclude)) throw new Error(`cannot delete the active session: ${safe}`);
  const release = await acquireSessionOwnership(sessionFilePath(safe));
  try {
    const metadata = await scanSessionMeta(safe);
    if (expected !== undefined && expected !== await deletionStamp(safe)) {
      throw new Error("Session changed since confirmation. Inspect it before deleting.");
    }
    if (await isOpen?.()) throw new Error("Session opened in another tab. Deletion cancelled.");
    await rm(sessionFilePath(safe));
    if (metadata.sessionId) await rm(contextDir(metadata.sessionId), { recursive: true, force: true });
  } catch (err) {
    if (err.code === "ENOENT") throw new Error(`session not found: ${safe}`);
    throw err;
  } finally {
    await release();
  }
  return safe;
}

/**
 * Rename a saved session. The session name lives only in the filename (never
 * inside the JSONL), so this is a validated file move: the new name must be
 * valid and unused, and renaming to the current name is a no-op.
 *
 * A session that hasn't materialized a file yet (e.g. one just created by
 * `/new`, which writes lazily on the first turn) has nothing to move: the
 * rename is then just the handle repoint. Pass the live Session handle to
 * repoint it atomically with the move, after letting any in-flight writes
 * settle, so a queued append can never resolve against the old path and
 * recreate the file we are moving away from.
 *
 * Returns the accepted name.
 */
export async function renameSession(oldName, nextName, handle = null) {
  const safe = sanitizeName(nextName);
  if (!safe) throw new Error(nameError(nextName) ?? `invalid session name: ${nextName}`);
  if (safe === oldName) return safe;
  if (handle?.writeQueue) await handle.writeQueue.catch(() => {});
  if (handle?.activeRun) throw new Error("cannot rename a session while a run is active");

  await ensureDir();
  const oldFile = sessionFilePath(oldName);
  const nextFile = sessionFilePath(safe);
  const release = await acquireSessionOwnership(oldFile);
  try {
    await handle?.assertCurrent?.();
    const releaseTarget = await acquireSessionOwnership(nextFile);
    try { return await moveSession(oldFile, nextFile, safe, handle); }
    finally { await releaseTarget(); }
  } finally {
    await release();
  }
}

async function moveSession(oldFile, nextFile, safe, handle) {
  // Reserve the destination with O_CREAT|O_EXCL so rename() below can never
  // clobber a file another process created between a check and the move
  // (TOCTOU). The empty placeholder is replaced by the moved file, or removed
  // again when there is nothing to move / the move fails.
  let reserved = false;
  try {
    const fh = await open(nextFile, "wx");
    await fh.close();
    reserved = true;
  } catch (err) {
    if (err.code === "EEXIST") throw new Error(`session already exists: ${safe}`);
    throw err;
  }

  try {
    await access(oldFile);
  } catch (err) {
    if (err.code === "ENOENT") {
      if (reserved) await rm(nextFile, { force: true }).catch(() => {});
      handle?.renameTo?.(safe);
      return safe;
    }
    throw err;
  }

  try {
    await rename(oldFile, nextFile);
  } catch (err) {
    if (reserved) await rm(nextFile, { force: true }).catch(() => {});
    throw err;
  }
  handle?.renameTo?.(safe);
  return safe;
}
