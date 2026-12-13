/** Conservative task check evidence; labels come from the user, not shell guesses. */
import { realpathSync } from "node:fs";
import { workspaceFingerprint } from "./workspace.mjs";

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
    async afterTool({ name, args, result, cwd, attemptId, before, startedAt, endedAt, executed = true }) {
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
      const after = await workspaceFingerprint(cwd);
      // A second designated check can corroborate the first on an identical tree.
      reconcile(before);
      reconcile(after);
      const state = observation.termination !== "completed" ? "unknown"
        : observation.exitCode === 0 ? "passed" : "failed";
      check.state = state;
      check.freshness = before?.complete && after.complete && before.hash === after.hash ? "fresh" : "unknown";
      check.attempts.push({ ...observation, before, after });
    },
    async result() {
      const final = initialCwd && initial ? await workspaceFingerprint(initialCwd) : null;
      if (final) reconcile(final);
      return { initial, final, checks, observations, files, ...(required.size ? { verificationCwd: initialCwd } : {}) };
    },
  };
}

export function summarizeEvidence(evidence) {
  if (!evidence?.checks?.length) return null;
  return evidence.checks.map((check) => `${check.command}: ${check.state} (${check.freshness})`).join("; ");
}
