/** Layout only. A view change never mutates the transcript or the model history. */
import { theme, themeRevision } from "../theme.mjs";
import { formatDuration, toolLabel } from "../format.mjs";
import { blockLinesCached } from "./blocks.mjs";
import { checksPassed, summarizeEvidence } from "../agent/evidence.mjs";
import { dispWidth, stripAnsi, styleText, truncateMiddle } from "./renderers.mjs";

const compactCache = new WeakMap();

function pairedSuccess(tool, result) {
  if (tool.kind !== "tool" || result?.kind !== "result" || !result.ok) return false;
  if (result.attemptId || tool.attemptId) return !!tool.attemptId && tool.attemptId === result.attemptId;
  return !!tool.id && tool.id === result.id;
}

function compactLine(tool, result, width) {
  const cached = compactCache.get(result);
  if (cached?.tool === tool && cached.width === width && cached.revision === themeRevision) return cached.line;
  const name = tool.name || "tool";
  const label = tool.label ?? toolLabel(name, tool.args);
  const target = label.replace(/^\S+ → /, "").replace(/[\r\n\t]+/g, " ");
  const partial = result.partial || / · … (?:\d+ more lines?|\(truncated\))$| · more at offset \d+$/.test(result.summary);
  const time = result.durationMs == null ? "" : formatDuration(result.durationMs);
  const meta = [partial && "partial", time].filter(Boolean).join(" · ");
  const hint = meta && width >= 26 + dispWidth(meta) ? meta : "";
  const verb = truncateMiddle(name, 5);
  const action = verb + " ".repeat(6 - dispWidth(verb));
  const budget = width - 4 - dispWidth(action) - (hint ? dispWidth(hint) + 2 : 0);
  const what = truncateMiddle(target, budget);
  const gap = hint ? " ".repeat(budget - dispWidth(what) + 2) : "";
  const line = styleText(partial ? "  ◐ " : "  ✓ ", { fg: partial ? theme.warning : theme.good }) +
    styleText(action, { fg: theme.tool, bold: true }) + styleText(what, { fg: theme.text }) +
    (hint ? gap + styleText(hint, { fg: partial ? theme.warning : theme.dim }) : "");
  compactCache.set(result, { tool, width, revision: themeRevision, line });
  return line;
}

function trimBlankTail(lines) {
  while (lines.length && !stripAnsi(lines.at(-1)).trim()) lines.pop();
}

export function layoutTranscript(blocks, width, fullView) {
  const lines = [];
  const starts = [];
  const lastTiming = blocks.findLast((block) => block.kind === "timing");
  let previous = null;
  let hasToolPairs = false;
  for (let i = 0; i < blocks.length; i++) {
    const block = blocks[i];
    const next = blocks[i + 1];
    const checks = next?.kind === "timing" && next.outcome === "completed" && next.evidence?.checks;
    const verified = block.kind === "result" && block.ok && checks?.length &&
      checksPassed(checks) && block.summary === "checks: " + summarizeEvidence(next.evidence);
    const paired = verified || pairedSuccess(block, next);
    const compact = paired && !fullView && width >= 20;
    if (paired) hasToolPairs = true;
    const kind = compact ? "compact" : block.kind;
    if (kind === "user" && previous) {
      trimBlankTail(lines);
      if (lines.length) {
        const tag = block.turnNumber ? "── #" + block.turnNumber + " " : "";
        const rule = "─".repeat(Math.max(0, width - tag.length));
        lines.push(styleText(truncateMiddle(tag + rule, width), { fg: theme.rail }));
      }
    } else if (previous && previous !== kind && !(previous === "tool" && kind === "result")) {
      trimBlankTail(lines);
      if (lines.length && kind !== "timing") lines.push("");
    }
    starts.push(lines.length);
    if (compact) {
      starts.push(lines.length);
      if (verified) {
        const text = "  ✓ " + checks.length + (checks.length === 1 ? " check passed" : " checks passed");
        const hint = next === lastTiming ? "  ·  /review" : "  ·  /trail";
        lines.push(styleText(truncateMiddle(text, width), { fg: theme.good, bold: true }) +
          (dispWidth(text + hint) <= width ? styleText(hint, { fg: theme.dim }) : ""));
      } else {
        lines.push(compactLine(block, next, width));
      }
      i++;
    } else {
      lines.push(...blockLinesCached(block, width));
    }
    previous = kind;
  }
  return { lines, starts, hasToolPairs };
}
