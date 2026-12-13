/** Streaming session readers. Metadata may change between any two turns. */
import { excludedPrompt } from "../agent/usage.mjs";
import { stat } from "node:fs/promises";
import { createReadStream } from "node:fs";
import { createInterface } from "node:readline";
import { sessionFilePath } from "./paths.mjs";
import { JournalReader } from "./journal.mjs";

// Kept off JSON metadata: only the local reader may supply this stamp.
export const readStamp = Symbol("session snapshot");

export async function sessionStamp(file) {
  try {
    const info = await stat(file, { bigint: true });
    return [info.dev, info.ino, info.size, info.mtimeNs].join(":");
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

/** Fold metadata in append order; the last record of each kind wins. */
function applyMetadata(meta, record) {
  if (record.type === "meta") Object.assign(meta, record);
  else if (record.type === "tools") {
    meta.tools = record.tools;
    meta.toolSurfaceHash = record.hash;
  } else if (record.type === "cwd") meta.cwd = record.cwd;
  else if (record.type === "model") meta.model = record.model;
  else if (record.type === "config") meta.config = record;
  else if (record.type === "rewind") meta.contextRevision = null;
  else if (record.type === "context_revision") meta.contextRevision = record.revision;
  else if (record.type === "session_id") meta.sessionId = record.id;
  else if (record.type === "run_start") {
    if (typeof record.cwd === "string") meta.cwd = record.cwd;
    if (typeof record.model === "string") meta.model = record.model;
  }
}

function parseRecord(line) {
  const record = JSON.parse(line);
  if (!record || typeof record !== "object" || Array.isArray(record) || typeof record.type !== "string") {
    throw new Error("expected a session record object with a type");
  }
  return record;
}

/** Project each turn as soon as it closes, keeping its original start order. */
export async function loadSession(name, { projectTurn = (turn) => turn, includeRewound = false } = {}) {
  const meta = {};
  const turns = [];
  const warnings = [];
  const journal = new JournalReader();
  const resolutions = new Map();
  const recoveredRuns = [];
  const continuedRuns = new Set();
  const journalSlots = new Map();
  const rewound = new Set();
  let rewind;
  const steering = new Map();
  function placeTurn(turn) {
    if (!excludedPrompt(turn.blocks?.findLast((block) => block.kind === "timing"))) {
      if (turn.parentRunId) continuedRuns.add(turn.parentRunId);
      if (Array.isArray(turn.appliedSteering)) {
        for (const id of turn.appliedSteering) if (steering.has(id)) steering.get(id).state = "applied";
      }
    }
    const slot = journalSlots.get(turn.runId) ?? turns.length;
    turns[slot] = projectTurn(turn, slot + 1);
  }
  try {
    const file = sessionFilePath(name);
    const stamp = await sessionStamp(file);
    if (stamp === null) return null;
    Object.defineProperty(meta, readStamp, { value: stamp });
    await scanSessionFile(file, (line, lineNumber) => {
      if (!line.trim()) return;
      let record;
      try {
        record = parseRecord(line);
      } catch {
        warnings.push(`ignored unparseable session record at line ${lineNumber}`);
        journal.damageActive(lineNumber);
        return;
      }
      if (record.type === "rewind") {
        const slot = journalSlots.get(record.runId);
        if (slot == null || record.version !== 1 || record.through !== turns.length || rewound.has(slot + 1)) {
          throw new Error("Inconsistent rewind marker at line " + lineNumber);
        }
        // Physical ledger numbers never change. Only active replay loses the suffix.
        for (let index = slot; index < turns.length; index++) rewound.add(index + 1);
        rewind = record;
        applyMetadata(meta, record);
      }
      else if (record.type === "turn") {
        if (record.runId) journalSlots.set(record.runId, turns.length);
        turns.push(projectTurn(record, turns.length + 1));
      }
      else if (record.type === "steering" && typeof record.id === "string") {
        if (record.state === "queued" && typeof record.text === "string") {
          steering.set(record.id, { id: record.id, runId: record.runId, text: record.text, state: "queued" });
        } else if (["applied", "cancelled"].includes(record.state) && steering.has(record.id)) {
          steering.get(record.id).state = record.state;
        }
      }
      else if (record.type === "resolution" && typeof record.runId === "string" && ["retry", "abandon"].includes(record.action)) {
        resolutions.set(record.runId, record.action);
      }
      else if (["run_start", "checkpoint", "run_end"].includes(record.type)) {
        if (record.type === "run_start") {
          applyMetadata(meta, record);
        }
        const active = journal.active.get(record.runId);
        const validCheckpoint = record.type === "checkpoint" && active && !active.damaged && record.seq === active.expected;
        const turn = journal.accept(record);
        if (validCheckpoint && record.kind === "steering" && typeof record.id === "string" && steering.has(record.id)) {
          steering.get(record.id).state = "applied";
        }
        if (record.type === "run_start" && journal.active.has(record.runId) && !journalSlots.has(record.runId)) {
          journalSlots.set(record.runId, turns.length);
          turns.push(null);
        }
        if (turn) {
          placeTurn(turn);
          if (turn.recovered) recoveredRuns.push(turn);
        }
      }
      else applyMetadata(meta, record);
    });
  } catch (err) {
    if (err.code === "ENOENT") return null;
    throw new Error(`cannot load session ${name}: ${err.message}`);
  }
  const unfinished = journal.unfinished();
  for (const turn of unfinished) placeTurn(turn);
  recoveredRuns.push(...unfinished);
  if (warnings.length || journal.warnings.length) meta.damaged = true;
  meta.pendingSteering = [...steering.values()].filter((item) => item.state === "queued");
  if (recoveredRuns.length) {
    meta.unfinishedRuns = recoveredRuns.map((turn) => ({
      runId: turn.runId, uncertainCalls: turn.uncertainCalls,
      resolution: continuedRuns.has(turn.runId) ? "continued" : resolutions.get(turn.runId) ?? null,
    }));
    for (const turn of recoveredRuns) warnings.push(`unfinished run ${turn.runId} recovered from its saved prefix; it was not restarted`);
  }
  warnings.push(...journal.warnings);
  if (warnings.length > 0) meta.warnings = warnings;
  const rewindTurn = rewind?.through === turns.length ? turns[journalSlots.get(rewind.runId)] : undefined;
  return {
    meta, rewound, rewindTurn,
    turns: turns.filter((turn, index) => turn && (includeRewound || !rewound.has(index + 1))),
  };
}

/**
 * Scan the whole file but deserialize only metadata in current-format files.
 * Older writers put type after the turn payload; parse those records without
 * retaining them. Stopping at the first turn would miss later cwd/model changes.
 */
export async function scanSessionMeta(name) {
  const meta = {};
  try {
    await scanSessionFile(sessionFilePath(name), (line) => {
      if (!line.trim() || /^\s*\{\s*"type"\s*:\s*"(?:turn|checkpoint|run_end)"\s*[,}]/.test(line)) return;
      try {
        applyMetadata(meta, parseRecord(line));
      } catch {
        // Full loads surface recovery warnings; discovery skips damaged lines.
      }
    });
  } catch {
    // An unreadable file must not be chosen using partially scanned metadata.
    return {};
  }
  return meta;
}

/** Hold one JSONL line at a time, closing both readers on completion or failure. */
async function scanSessionFile(file, onLine) {
  const stream = createReadStream(file);
  const lines = createInterface({ input: stream, crlfDelay: Infinity });
  try {
    let lineNumber = 0;
    for await (const line of lines) onLine(line, ++lineNumber);
  } finally {
    lines.close();
    stream.destroy();
  }
}
