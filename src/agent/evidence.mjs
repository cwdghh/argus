/** Conservative task check evidence; labels come from the user, not shell guesses. */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";

const MAX_GIT_OUTPUT = 8 * 1024 * 1024;
const MAX_UNTRACKED_FILES = 100;
const MAX_UNTRACKED_BYTES = 20 * 1024 * 1024;

function git(cwd, args) {
  return execFileSync("git", ["--no-optional-locks", ...args], { cwd, maxBuffer: MAX_GIT_OUTPUT, timeout: 5_000,
    stdio: ["ignore", "pipe", "pipe"] });
}

/** Hash a bounded Git worktree scope without storing its contents. */
export function workspaceFingerprint(cwd) {
  try {
    const root = git(cwd, ["rev-parse", "--show-toplevel"]).toString().replace(/\n$/, "");
    const status = git(root, ["status", "--porcelain=v1", "-z", "--untracked-files=normal"]);
    const hash = createHash("sha256");
    // Boundaries matter: two clean commits have identical status and diffs.
    // Compare index and worktree separately, also on a new, unborn branch.
    const add = (data) => hash.update(String(Buffer.byteLength(data)) + ":").update(data);
    add(root);
    add(git(root, ["rev-parse", "--revs-only", "HEAD"]));
    add(status);
    for (const diff of [[], ["--cached"]]) {
      add(git(root, ["diff", "--no-ext-diff", "--no-textconv", "--binary", ...diff]));
    }
    const untracked = git(root, ["ls-files", "--others", "--exclude-standard", "-z"])
      .toString("utf8").split("\0").filter(Boolean);
    let complete = untracked.length <= MAX_UNTRACKED_FILES;
    let bytes = 0;
    for (const path of untracked.slice(0, MAX_UNTRACKED_FILES)) {
      try {
        const full = join(root, path);
        const stat = lstatSync(full);
        if (!stat.isFile() || bytes + stat.size > MAX_UNTRACKED_BYTES) { complete = false; continue; }
        bytes += stat.size;
        add(path);
        add(String(stat.mode));
        add(readFileSync(full));
      } catch { complete = false; }
    }
    return { hash: hash.digest("hex"), complete, dirty: status.length > 0 };
  } catch {
    return { hash: null, complete: false, dirty: null };
  }
}

function sameDirectory(left, right) {
  if (!left || left === right) return true;
  try { return realpathSync(left) === realpathSync(right); }
  catch { return false; }
}

export function checksPassed(checks) {
  return checks.length > 0 && checks.every((check) => check.state === "passed" && check.freshness === "fresh");
}

export function verificationPrompt(prompt, checks) {
  const commands = checks.filter((check) => check.required).map((check) => check.command);
  if (!commands.length) return prompt;
  return [prompt, "Requested verification for this turn: after edits, run each of these exact bash commands separately " +
    "from the starting directory. Leave them as the last shell actions. If a check fails, address the cause when in scope " +
    "and rerun the checks. Report missing or failed checks honestly. Commands (JSON): " + JSON.stringify(commands)].join("\n\n");
}

export function createEvidence(checkCommands = [], initial = null, initialCwd = null, requiredCommands = []) {
  const required = new Set(requiredCommands.map((command) => command.trim()).filter(Boolean));
  const requested = new Set([...checkCommands, ...required].map((command) => String(command).trim()).filter(Boolean));
  const checks = [...requested].map((command) => ({
    command, required: required.has(command), state: "not_run", freshness: "unknown", attempts: [],
  }));
  const find = (args, cwd) => checks.find((check) => check.command === args?.command && sameDirectory(initialCwd, cwd));
  const invalidate = () => {
    for (const check of checks) if (check.state !== "not_run") check.freshness = "stale";
  };
  const reconcile = (current) => {
    for (const check of checks) {
      if (check.freshness !== "fresh") continue;
      if (!current?.complete) check.freshness = "unknown";
      else if (check.attempts.at(-1).after.hash !== current.hash) check.freshness = "stale";
    }
  };
  const observations = [];
  const files = [];
  return {
    initial,
    checks,
    observations,
    beforeTool(name, args, cwd) {
      return name === "bash" && find(args, cwd) ? workspaceFingerprint(cwd) : null;
    },
    afterTool({ name, args, result, cwd, attemptId, before, startedAt, endedAt, executed = true }) {
      if (executed && (name === "write" || name === "edit")) invalidate();
      if (executed && (name === "write" || name === "edit") && result?.ok === true) {
        files.push({ tool: name, path: result.path, ...(name === "edit"
          ? { replacements: result.replacements } : { bytes: result.bytes }) });
      }
      if (name !== "bash") return;
      const observation = {
        attemptId, command: args?.command ?? "", cwd,
        exitCode: result?.exitCode ?? null, signal: result?.signal ?? null,
        termination: result?.termination ?? "unknown",
        outputTruncated: result?.outputTruncated === true,
        artifact: result?.artifact ?? result?.fullPath ?? null,
        startedAt: startedAt ?? null,
        endedAt: endedAt ?? null,
      };
      observations.push(observation);
      if (!executed) return;
      const check = find(args, cwd);
      if (!check) return invalidate();
      const after = workspaceFingerprint(cwd);
      // A second designated check can corroborate the first on an identical tree.
      reconcile(before);
      reconcile(after);
      const state = observation.termination !== "completed" ? "unknown"
        : observation.exitCode === 0 ? "passed" : "failed";
      check.state = state;
      check.freshness = before?.complete && after.complete && before.hash === after.hash ? "fresh" : "unknown";
      check.attempts.push({ ...observation, before, after });
    },
    result() {
      const final = initialCwd && initial ? workspaceFingerprint(initialCwd) : null;
      if (final) reconcile(final);
      return { initial, final, checks, observations, files };
    },
  };
}

export function summarizeEvidence(evidence) {
  if (!evidence?.checks?.length) return null;
  return evidence.checks.map((check) => `${check.command}: ${check.state} (${check.freshness})`).join("; ");
}
