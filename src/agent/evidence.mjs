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
  const invalidate = (reason) => {
    for (const check of checks) {
      if (check.state === "not_run") continue;
      check.freshness = "stale";
      check.reason = reason;
    }
  };
  const reconcile = (current) => {
    for (const check of checks) {
      if (check.freshness !== "fresh") continue;
      if (!current?.complete) {
        check.freshness = "unknown";
        check.reason = current?.reason;
      } else if (check.attempts.at(-1).after.hash !== current.hash) {
        check.freshness = "stale";
        check.reason = "tree_changed";
      }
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
      if (executed && (name === "write" || name === "edit")) invalidate("later_edit");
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
      if (!check) return invalidate("later_shell");
      const after = await workspaceFingerprint(cwd);
      // A second designated check can corroborate the first on an identical tree.
      reconcile(before);
      reconcile(after);
      const state = observation.termination !== "completed" ? "unknown"
        : observation.exitCode === 0 ? "passed" : "failed";
      check.state = state;
      check.freshness = before?.complete && after.complete && before.hash === after.hash ? "fresh" : "unknown";
      delete check.reason;
      if (check.freshness !== "fresh") check.reason = before?.reason ?? after.reason ?? "check_changed_tree";
      check.attempts.push({ ...observation, before, after });
    },
    async result() {
      const final = initialCwd && initial ? await workspaceFingerprint(initialCwd) : null;
      if (final) reconcile(final);
      return { initial, final, checks, observations, files, ...(required.size ? { verificationCwd: initialCwd } : {}) };
    },
  };
}

const checkHints = {
  scope_unavailable: "Cannot snapshot this Git worktree. Check Git and the project folder before retrying.",
  untracked_limit_or_type: "Inspect untracked files first. Only stable regular files within 100 files and 20 MiB can be verified.",
  later_shell: "Another shell command ran after the check. Leave required checks last.",
  later_edit: "An edit followed the check. Run required checks after edits.",
  tree_changed: "The worktree changed after this check. Check the final tree again.",
  check_changed_tree: "The worktree changed during this check. Inspect generated changes before retrying.",
};

export function checkHint(reason) {
  return Object.hasOwn(checkHints, reason) ? checkHints[reason] : "";
}

export function suggestContinuation(report) {
  if (["limited", "interrupted"].includes(report.outcome)) return true;
  return report.verification === "unmet" && !report.checks.some((check) =>
    check.required && check.freshness === "unknown" && check.reason);
}

export function summarizeEvidence(evidence) {
  if (!evidence?.checks?.length) return null;
  const statuses = evidence.checks.map((check) => `${check.command}: ${check.state} (${check.freshness})`);
  const hints = new Set(evidence.checks.map((check) => checkHint(check.reason)).filter(Boolean));
  return [...statuses, ...hints].join(" · ");
}
