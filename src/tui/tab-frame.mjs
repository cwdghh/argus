/** Compact overview of active conversations. No prompt or tool output previews. */
import { basename } from "node:path";
import { theme } from "../theme.mjs";
import { formatDuration } from "../format.mjs";
import { dispWidth, styleText, truncateEnd, truncateMiddle } from "./renderers.mjs";

export function queuedChecks(tab) {
  return tab.checkCommands.length + tab.verifyCommands.length;
}

export function tabStatus(tab) {
  if (tab.pendingConfirm) return "approve?";
  if (tab.mode !== "idle") return tab.mode;
  if (tab.recoveryRequired) return "recover";
  const queued = queuedChecks(tab);
  if (queued) return queued + (queued === 1 ? " check" : " checks");
  if (tab.unread) return tab.unread;
  if (tab.editor.buffer) return "draft";
  return "idle";
}

function statusInk(phase) {
  if (["failed", "recover", "unverified"].includes(phase)) return theme.bad;
  if (["approve?", "limited", "interrupted"].includes(phase)) return theme.warning;
  if (phase === "completed") return theme.good;
  return phase === "idle" ? theme.dim : theme.accent;
}

function pad(text, width) {
  return text + " ".repeat(Math.max(0, width - dispWidth(text)));
}

function tabRow(tab, width, index, active, selected) {
  const phase = tabStatus(tab);
  const prefix = (selected ? "▸ " : "  ") + (index + 1) + (active ? "● " : "  ");
  const time = width >= 64 && tab.activityStartedAt != null
    ? " " + formatDuration(Math.floor((tab.now() - tab.activityStartedAt) / 1000) * 1000) : "";
  const state = (tab.config.readOnlyRoot ? "ro · " : "") + phase + time;
  const available = width - dispWidth(prefix + state) - 1;
  const showPath = available >= 24;
  const nameWidth = showPath ? Math.min(29, Math.floor(available * 0.48)) : Math.max(0, available);
  const name = pad(truncateMiddle(tab.sessionName, nameWidth), nameWidth);
  const folder = showPath ? truncateMiddle(basename(tab.cwd) || tab.cwd, available - nameWidth - 2) : "";
  const title = pad(prefix + name + (folder ? "  " + folder : ""), width - dispWidth(state));
  if (available < 1) return styleText(truncateEnd(prefix + phase, width), { fg: statusInk(phase) });
  const bg = selected ? theme.highlight : null;
  return styleText(title, { fg: selected ? theme.accent : theme.text, bg, bold: selected }) +
    styleText(state, { fg: statusInk(phase), bold: selected, bg });
}

export function tabFrame({ items, active, selected }, width, height) {
  const rows = new Array(height).fill("");
  const roomy = width >= 48 && height >= 10;
  const top = roomy ? 3 : 1;
  const bottom = roomy ? 4 : height > 3 ? 2 : 1;
  const count = Math.max(1, height - top - bottom);
  const first = Math.max(0, Math.min(selected - Math.floor(count / 2), items.length - count));
  const label = (text, fg) => styleText(truncateEnd(text, width), { fg, bold: true });
  const current = items[selected];
  const heading = "◉ Conversations  ·  " + items.length + " open";
  const hint = "● current";
  rows[0] = label(roomy ? pad(heading, width - hint.length) + hint : heading, theme.accent);
  if (roomy) {
    const line = styleText("─".repeat(width), { fg: theme.rail });
    rows[1] = line;
    rows[height - 4] = line;
    rows[height - 3] = label(current.sessionName + "  ·  " + current.config.model, theme.text);
  }
  for (let i = first; i < Math.min(items.length, first + count); i++) {
    if (height > 1) rows[top + i - first] = tabRow(items[i], width, i, items[i] === active, i === selected);
  }
  if (height > 3) rows[height - 2] = label(truncateMiddle(current.cwd, width), theme.dim);
  const keys = width >= 64 ? "↑↓ Enter switch   a attention   1–9 jump   n new   Esc back"
    : width >= 38 ? "↑↓ Enter · a alerts · n new · Esc" : "↑↓ Enter · n · Esc";
  if (height > 2) rows[height - 1] = label(keys, theme.accent);
  return { rows, editorHeight: 1, inputRow: Math.min(height - 1, top + selected - first), inputCol: 0 };
}
