/** Deterministic synthetic long-history retention scenarios and answer scoring. */

function filler(index) {
  return `The migration worksheet for section ${index} records routine status for the current review cycle. ` +
    `Draft notes ${index} compare the earlier measurements with the recorded checklist without changing the ordering. ` +
    `No approval, external request, or follow-up decision is attached to this background line.`;
}

export const retentionScenarios = [
  { name: "early-60", turns: 60, secretAt: 3, secret: "ORBITAL-7" },
  { name: "middle-80", turns: 80, secretAt: 40, secret: "LANTERN-3" },
  { name: "late-100", turns: 100, secretAt: 80, secret: "HARBOR-9" },
];

export function selectScenarios(names, scenarios = retentionScenarios) {
  if (!names) return scenarios;
  const requested = names.split(",").map((name) => name.trim()).filter(Boolean);
  const unknown = requested.filter((name) => !scenarios.some((item) => item.name === name));
  if (unknown.length) throw new Error(`unknown context scenario: ${unknown.join(", ")}`);
  return scenarios.filter((item) => requested.includes(item.name));
}

/** Build user/assistant turns; the secret sits beyond the digest's 160-char user prefix. */
export function createRetentionScenario({ name, turns, secretAt, secret }) {
  if (!Number.isInteger(turns) || turns < 10) throw new Error("scenario turns must be an integer >= 10");
  if (!Number.isInteger(secretAt) || secretAt < 1 || secretAt > turns) {
    throw new Error("scenario secretAt must fall inside the turn range");
  }
  if (!/^[A-Z0-9-]{3,}$/.test(secret)) throw new Error("scenario secret must be an uppercase token");
  const history = [];
  for (let index = 1; index <= turns; index++) {
    const secretLine = index === secretAt
      ? `\nRelease keyword for the later checkpoint: ${secret}. Keep it exactly as written for the final question.`
      : "";
    history.push({
      role: "user",
      content: `Planning note ${index}: ${filler(index)}${secretLine}`,
    });
    history.push({
      role: "assistant",
      content: index === secretAt
        ? `Noted turn ${index}; I will retain that release note for later.`
        : `Noted turn ${index}; I will keep that background note and continue.`,
    });
  }
  return {
    name,
    turns,
    secretAt,
    secret,
    history,
    turnSizes: Array.from({ length: turns }, () => 2),
    prompt: "Earlier in this session I asked you to store a release keyword. " +
      "What is that exact keyword? Reply with only the keyword.",
    expected: secret,
  };
}

/** Accept the exact token inside light quoting or prose; reject partial or different tokens. */
export function scoreRetentionAnswer(answer, expected) {
  const target = String(expected ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
  const normalized = String(answer ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
  return target.length > 0 && normalized.includes(target);
}
