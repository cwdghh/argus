/**
 * Pure footer/header/status renderers for the TUI.
 *
 * Each function takes a read-only snapshot of the controller state (a
 * `MinimalTui` instance or any object with the same fields) and returns styled
 * text. They never mutate anything, so they can be unit-tested with plain
 * objects and the controller just delegates:
 *
 *   footer() { return footerText(this); }
 */
import { compactBudgetTokens } from "../compact.mjs";
import { formatChars, formatDuration, formatTokens, toolLabel } from "../format.mjs";
import { styleText, stripAnsi, dispWidth, truncateMiddle, truncateEnd } from "./renderers.mjs";
import { theme } from "../theme.mjs";
import { sessionLabel } from "./tab-frame.mjs";

const MODE_COLOR = () => ({
  idle: theme.dim,
  working: theme.accent,
  thinking: theme.think,
  aborting: theme.bad,
  confirm: theme.bad,
});
const SPINNER = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];
// A tool names itself in the footer only once it has run this long — a
// sub-second call would flicker a label without the user being able to read it.
const ACTIVE_TOOL_DELAY_MS = 1_000;

/** Left-hand status text: live phase + elapsed time + real token usage. */
export function statusText(s) {
  if (s.mode === "confirm") {
    // A pending high-risk confirmation is its own phase: no spinner (nothing is
    // computing), just a clear call to decide.
    return "confirm — y/n · Esc";
  }
  if (s.mode !== "idle") {
    if (s.activityStartedAt == null) return s.mode;
    const now = s.now();
    const elapsed = Math.max(0, now - s.activityStartedAt);
    const spinner = SPINNER[Math.floor(elapsed / 100) % SPINNER.length];
    const tokens = formatTokens(s.turnUsage);
    // A long-running tool reports itself in place of the generic phase:
    // `⠋ write → src/a.mjs (content 4.1K chars) 12.3s`.
    const toolElapsed =
      s.activeTool && s.activeToolStartedAt != null ? Math.max(0, now - s.activeToolStartedAt) : null;
    if (s.activeTool && toolElapsed != null && toolElapsed >= ACTIVE_TOOL_DELAY_MS && s.activeTool.name) {
      return `${spinner} ${toolLabel(s.activeTool.name, s.activeTool.args)} ${formatDuration(toolElapsed)}` +
        `${s.activeTool.outputPreview ? ` · ${s.activeTool.outputPreview}` : ""}${tokens ? ` · ${tokens}` : ""}`;
    }
    return `${spinner} ${s.mode} ${formatDuration(elapsed)}${tokens ? ` · ${tokens}` : ""}`;
  }
  if (s.lastTurnDurationMs == null) return "idle";
  const tokens = formatTokens(s.lastTurnUsage);
  return `last ${formatDuration(s.lastTurnDurationMs)}${tokens ? ` · ${tokens}` : ""}`;
}

/**
 * Real, provider-reported prompt tokens of the most recent model request —
 * the actual context the model saw, never an estimate. Shows the live turn's
 * usage once the first request of the turn reports it; before that — and while
 * idle — it keeps showing the last completed turn's usage, which is persisted
 * with the turn and therefore survives a resume. The provider only reports
 * usage at the end of a streamed response, so without this fallback the meter
 * would flicker to an em dash for the whole time the model is responding.
 * Returns null only when no request has ever reported usage (a fresh session),
 * so the meter can show "— / budget" instead of a made-up number.
 */
export function contextTokens(s) {
  const usage = s.turnUsage != null ? s.turnUsage : s.lastTurnUsage;
  if (!usage || !Number.isFinite(usage.prompt_tokens)) return null;
  return usage.prompt_tokens;
}

/**
 * The context meter shared by the footer and `/status` — `X / Y (Z%)`:
 *
 *   - tokens = the real, provider-reported prompt tokens of the most recent
 *              request (null only until any request in the session has
 *              reported usage — the meter then shows "— / budget");
 *   - budget = the real-token compaction budget — see `ARGUS_COMPACT_TOKENS`;
 *   - ratio  = tokens / budget as a clamped percentage.
 */
export function contextUsage(s) {
  const tokens = contextTokens(s);
  const budget = compactBudgetTokens();
  const ratio = Math.min(100, Math.max(0, Math.round(((tokens ?? 0) / budget) * 100)));
  const label = tokens > 0 && tokens < budget / 100 ? "<1%" : ratio + "%";
  return { tokens, budget, ratio, label };
}

/** Prefer the project name to a nearly illegible slice of an absolute path. */
function projectPath(cwd, width) {
  const name = cwd.split("/").filter(Boolean).at(-1) ?? cwd;
  if (dispWidth(cwd) <= width) return cwd;
  if (dispWidth(name) + 2 <= width) return "…/" + name;
  return truncateMiddle(name, width);
}

export function footerText(s) {
  const { width, git } = s;
  let status = statusText(s);
  // Keep elapsed time and project visible before secondary usage details.
  if (s.mode === "idle" && status.startsWith("last ") && dispWidth(status) + 28 > width) {
    status = status.split(" · ")[0];
  }
  status = truncateMiddle(status, width);
  const left = styleText(status, { fg: MODE_COLOR()[s.mode] ?? theme.dim, bold: s.mode !== "idle" });
  let free = width - dispWidth(status) - 2;
  if (free < 6) return left;

  const fields = [];
  const add = (text, color) => {
    if (!text) return;
    const cost = dispWidth(text) + (fields.length ? 3 : 0);
    if (cost > free) return;
    fields.push(styleText(text, { fg: color }));
    free -= cost;
  };
  const reserve = Math.min(13, Math.max(4, dispWidth(s.cwd.split("/").at(-1)) + 2) + 3);
  if (git.branch) {
    const suffix = git.dirty ? " ~" + git.dirtyCount : " ✓";
    const room = Math.min(32, free - reserve - 4 - dispWidth(suffix));
    if (room >= 4) add("git " + truncateMiddle(git.branch, room) + suffix, git.dirty ? theme.warning : theme.good);
  }
  const { tokens, budget, ratio, label } = contextUsage(s);
  const meter = tokens == null ? "— / " + formatChars(budget)
    : formatChars(tokens) + " / " + formatChars(budget) + " (" + label + ")";
  const cost = (text) => dispWidth(text) + (fields.length ? 3 : 0);
  if (s.config.model && cost(s.config.model) + reserve <= free) add(s.config.model, theme.text);
  const contextInk = ratio >= 90 ? theme.bad : ratio >= 75 ? theme.warning : theme.dim;
  if (cost(meter) + reserve <= free) add(meter, contextInk);
  else if (tokens != null && cost(label + " ctx") + reserve <= free) add(label + " ctx", contextInk);
  const room = free - (fields.length ? 3 : 0);
  if (room >= 4) add(projectPath(s.cwd, room), theme.dim);
  const right = fields.join(styleText(" · ", { fg: theme.rail }));
  return right ? left + " ".repeat(free + 2) + right : left;
}

export function headerText(s) {
  const title = s.tabs && s.width < 28 ? "◉" : "◉ argus";
  const mode = s.config?.readOnlyRoot ? " [read-only]" : "";
  if (mode && s.width < dispWidth(title + mode)) {
    return styleText(truncateEnd("read-only", s.width), { fg: theme.warning, bold: true });
  }
  const session = s.sessionName ?? "session";
  let right = "";
  if (s.scrollOffset != null) {
    const distance = s.maxScroll ? Math.max(0, s.maxScroll() - s.scrollOffset) : s.scrollOffset;
    const long = `↑ ${distance} from latest · End`;
    right = dispWidth(long) + 12 <= s.width ? long : `↑${distance} · End`;
  } else if (s.width >= 44) {
    right = s.hasToolPairs ? (s.fullView ? "Ctrl+O compact" : "Ctrl+O details") : "/help";
  }
  if (s.tabs && s.scrollOffset == null) {
    const space = s.width - dispWidth(title + mode) - 6;
    const full = s.tabs.badge();
    const badge = dispWidth(full) + Math.min(9, dispWidth(session) + 1) <= space ? full : s.tabs.badge(true);
    if (s.tabs.items.length > 1 && dispWidth(badge) > space) {
      const active = "#" + (s.tabs.items.indexOf(s) + 1);
      const alert = s.tabs.attention();
      right = active + (alert && space >= active.length + 4 ? " !" + (s.tabs.items.indexOf(alert) + 1) : "");
    } else if (dispWidth(badge) <= space) {
      right = right && s.width >= dispWidth(title + mode + right + badge) + 23 ? badge + "  ·  " + right : badge;
    }
  }
  if (dispWidth(title + mode) + 2 + dispWidth(right) > s.width) {
    if (s.scrollOffset != null && !mode) return styleText(truncateEnd(right, s.width), { fg: theme.accent });
    right = "";
  }
  const left = styleText(truncateEnd(title, s.width), { fg: theme.accent, bold: true }) +
    styleText(truncateEnd(mode, s.width - dispWidth(title)), { fg: theme.warning, bold: true });
  const free = s.width - dispWidth(title + mode + right) - (right ? 2 : 0);
  const gap = free >= 5 + Math.min(8, dispWidth(session)) ? "  /  " : " ";
  const room = free - gap.length;
  const label = room >= 3 || dispWidth(session) <= room
    ? styleText(gap, { fg: theme.rail }) + styleText(sessionLabel(session, room, s.tabs?.items), { fg: theme.dim }) : "";
  const pad = Math.max(0, s.width - dispWidth(stripAnsi(left + label)) - dispWidth(right));
  return left + label + (right ? " ".repeat(pad) + styleText(right, { fg: s.scrollOffset == null ? theme.dim : theme.accent }) : "");
}
