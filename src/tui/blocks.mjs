/**
 * Render one transcript display block ({ kind, text, ... }) into styled
 * terminal lines. Block shapes come from the agent frontends: user prompts,
 * streaming thinking/assistant text, tool calls and results, turn timing, and
 * errors. Pure functions: given a block and a width, return lines.
 */
import { lastRequestUsage } from "../agent/usage.mjs";
import { formatDuration, formatTokens, toolLabel } from "../format.mjs";
import { dispWidth, styleText, truncateEnd, wrap } from "./renderers.mjs";
import { markdownLines, renderSimple } from "./markdown.mjs";
import { theme, themeRevision } from "../theme.mjs";


// Only text-carrying blocks (user/thinking/assistant) mutate after creation,
// and they mutate *text* in place — so a per-block cache keyed by object
// identity, width, and the text snapshot re-renders exactly the blocks that
// changed and reuses the rest. Long transcripts stop re-wrapping every block
// on every frame; only the mutated tail re-renders.
const blockLinesCache = new WeakMap();

/**
 * `blockLines` with a per-block cache. The snapshot check is exact: if the
 * block's text is unchanged for this width, its wrapped lines are reused.
 */
export function blockLinesCached(block, width) {
  const entry = blockLinesCache.get(block);
  if (entry && entry.width === width && entry.text === block.text && entry.themeRevision === themeRevision) return entry.lines;
  const lines = blockLines(block, width);
  blockLinesCache.set(block, { width, text: block.text, themeRevision, lines });
  return lines;
}

// User input, runtime diagnostics and tool output must preserve literal
// identifiers, backslashes and wildcards when reflowing or reopening a session.
function literal(text, style, width) {
  return text.split("\n").flatMap((line) => wrap(line.replaceAll("\t", "    "), width))
    .map((line) => styleText(line, style));
}

export function blockLines(block, width) {
  switch (block.kind) {
    case "user": {
      const out = [];
      block.text.split("\n").forEach((l, idx) => {
        out.push(...literal(`${idx === 0 ? "❯ " : "  "}${l}`, { fg: theme.user, bold: true }, width));
      });
      return out;
    }
    case "thinking": {
      const out = [];
      const contentWidth = Math.max(1, width - 2);
      for (const l of block.text.split("\n")) {
        const t = l.trim();
        if (!t) continue;
        const pieces = renderSimple(t, { fg: theme.think, italic: true }, contentWidth);
        pieces.forEach((ln, idx) => {
          out.push(styleText("│", { fg: theme.think }) + " " + ln);
        });
      }
      return out;
    }
    case "assistant":
      return markdownLines(block.text, width);
    case "local":
      return block.text.split("\n").flatMap((line) => {
        const fg = /(?:verify |verification now: )(?:unmet|stale|unknown|unverified)|^Workspace now: changed/.test(line)
          ? theme.bad : /^Required verification now: current/.test(line) ? theme.good
            : /^#\d|^Turn|^\/review/.test(line) ? theme.accent : theme.text;
        return wrap(line, width).map((piece) => styleText(piece, { fg }));
      });
    case "diff":
      return block.text.split("\n").flatMap((line) => {
        const fg = line.startsWith("+") ? theme.good : line.startsWith("-") ? theme.bad
          : /^(?:@@|diff --git|Staged|Unstaged)/.test(line) ? theme.accent : theme.dim;
        return wrap(line.replaceAll("\t", "    "), width).map((piece) => styleText(piece, { fg }));
      });
    case "tool": {
      const contentWidth = Math.max(1, width - 4);
      // `label` is what new blocks persist (built from the shared toolLabel
      // resolver); blocks written by older sessions still carry raw `args`.
      const label = block.label ?? toolLabel(block.name ?? "", block.args ?? {});
      const pieces = literal(`⚙ ${label}`, { fg: theme.tool, bold: true }, contentWidth);
      return pieces.map((ln, idx) => styleText("│", { fg: theme.tool, bold: true }) + " " + ln);
    }
    case "result": {
      const timing = block.durationMs == null ? "" : `${formatDuration(block.durationMs)} · `;
      // Both the bare "interrupted" and the TUI's "⏹ interrupted" summary must
      // suppress the ✗ so an interrupt never renders "✗ ⏹ interrupted".
      const prefix = block.summary?.includes("interrupted") ? "" : `${block.ok ? "✓" : "✗"} `;
      const contentWidth = Math.max(1, width - 4);
      const accent = block.ok ? theme.good : theme.bad;
      const out = literal(`${prefix}${timing}${block.summary}`, {
        fg: accent,
        bold: true,
      }, contentWidth).map((ln, idx) => styleText("│", { fg: accent, bold: true }) + " " + ln);
      // A dimmed, multi-line preview of a large result (read snapshots, build
      // output) rides under the summary inside the same rail.
      if (block.detail) {
        for (const raw of block.detail.split("\n")) {
          const line = raw.trim();
          if (!line) continue;
          out.push(...literal(line, { fg: theme.dim }, contentWidth)
            .map((ln) => styleText("│", { fg: theme.dim, bold: true }) + " " + ln));
        }
      }
      return out;
    }
    case "confirm": {
      // A structured, distinct confirmation block for high-risk actions (e.g. a
      // dangerous bash command). Rendered as a warning box in the transcript so
      // decisions stay auditable, without repeating the live y/n hint (which
      // the layout's confirm row shows while the decision is pending).
      const contentWidth = Math.max(1, width - 4);
      const box = block.text.split("\n").flatMap((line) =>
        wrap(line, contentWidth).map((piece) => styleText(piece, { fg: theme.bad, bold: true })));
      return box.map((ln) => styleText("⚠", { fg: theme.bad, bold: true }) + " " + ln);
    }
    case "timing": {
      const label = "  ◷ " + block.summary;
      const usage = formatTokens(lastRequestUsage(block));
      const short = usage?.split(" ").slice(0, 2).join(" ");
      const suffix = [usage, short].find((text) => text && dispWidth(label + " · " + text) <= width);
      return [styleText(truncateEnd(label + (suffix ? " · " + suffix : ""), width), { fg: theme.dim })];
    }
    case "error":
      return literal(`error: ${block.text}`, { fg: theme.bad }, width);
    default:
      return [];
  }
}
