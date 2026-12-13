/** Compact overview of active conversations. No prompt or tool output previews. */
import { basename } from "node:path";
import { graphemes } from "../graphemes.mjs";
import { theme } from "../theme.mjs";
import { formatDuration } from "../format.mjs";
import { dispWidth, styleText, truncateEnd, truncateMiddle, wrap } from "./renderers.mjs";

export function queuedChecks(tab) {
  return tab.checkCommands.length + tab.verifyCommands.length;
}

export function tabStatus(tab) {
  if (tab.saved) return tab.state ?? "saved";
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
  return phase === "idle" || phase === "saved" ? theme.dim : theme.accent;
}

function pad(text, width) {
  return text + " ".repeat(Math.max(0, width - dispWidth(text)));
}

/** If shortening hides the difference between two names, show the first
 * differing grapheme and following context. Only compare displayed peers. */
export function sessionLabel(name, width, peers = []) {
  const short = truncateMiddle(name, width);
  if (width < 4 || short === name) return short;
  const [head, tail] = short.split("…");
  let offset = 0;
  for (const { sessionName: other } of peers) {
    if (!other || other === name || !other.startsWith(head) || !other.endsWith(tail)) continue;
    let shared = 0;
    for (const ch of graphemes(name)) {
      if (!other.startsWith(ch, shared)) break;
      shared += ch.length;
    }
    if (shared < name.length) offset = Math.max(offset, shared);
  }
  return offset ? truncateEnd("…" + name.slice(offset), width) : short;
}

function tabRow(tab, width, index, active, selected, peers, writer) {
  const phase = writer ?? tabStatus(tab);
  const prefix = (selected ? "▸ " : "  ") + (tab.saved ? "   " : (index + 1) + (active ? "● " : "  "));
  const time = width >= 64 && tab.activityStartedAt != null
    ? " " + formatDuration(Math.floor((tab.now() - tab.activityStartedAt) / 1000) * 1000) : "";
  const draft = writer && tab.editor?.buffer && width >= 32 ? " · draft" : "";
  const state = (tab.config?.readOnlyRoot ? "ro · " : "") + phase + draft + time;
  const available = width - dispWidth(prefix + state) - 1;
  const showPath = available >= 24;
  const nameWidth = showPath ? Math.min(29, Math.floor(available * 0.48)) : Math.max(0, available);
  const name = pad(sessionLabel(tab.sessionName, nameWidth, peers), nameWidth);
  const project = tab.cwd ? basename(tab.cwd) || tab.cwd : new Date(tab.mtime).toLocaleDateString();
  const folder = showPath ? truncateMiddle(project, available - nameWidth - 2) : "";
  const title = pad(prefix + name + (folder ? "  " + folder : ""), width - dispWidth(state));
  if (available < 1) return styleText(truncateEnd(prefix + phase, width), { fg: statusInk(phase) });
  const bg = selected ? theme.highlight : null;
  return styleText(title, { fg: selected ? theme.accent : theme.text, bg, bold: selected }) +
    styleText(state, { fg: statusInk(phase), bold: selected, bg });
}

export function tabFrame({ menu, active, selected }, width, height) {
  const { rows: items, openCount, pending, error } = menu;
  const rows = new Array(height).fill("");
  const roomy = width >= 48 && height >= 10;
  const top = roomy ? 3 : 1;
  const current = items[selected];
  const detail = height >= 7 ? wrap(current.sessionName, width) : [];
  const detailRows = Math.min(2, detail.length);
  const bottom = (roomy ? 3 : height > 3 ? 2 : 1) + detailRows;
  const count = Math.max(1, height - top - bottom);
  const first = Math.max(0, Math.min(selected - Math.floor(count / 2), items.length - count));
  const label = (text, fg) => styleText(truncateEnd(text, width), { fg, bold: true });
  const saved = error ?? (pending ? "loading…" : menu.emptyHistory ? "no other history" : (items.length - openCount) + " saved");
  const scope = menu.root ? (roomy ? "◉ History here  ·  " : "Here · ") : (roomy ? "◉ Conversations  ·  " : "");
  const heading = !roomy && (menu.emptyHistory || error) ? saved
    : scope + openCount + " open  ·  " + saved;
  const hint = width >= 56 ? "● current" : "";
  rows[0] = label(roomy ? pad(heading, width - hint.length) + hint : heading, theme.accent);
  if (roomy) {
    const line = styleText("─".repeat(width), { fg: theme.rail });
    rows[1] = line;
    rows[height - bottom] = line;
  }
  if (detailRows) {
    if (detailRows === 2) rows[height - 4] = label(detail[0], theme.text);
    const name = truncateMiddle(detail.slice(detailRows - 1).join(""), width);
    const suffix = menu.otherWriter(current) ? "Another terminal" : current.saved ? "Enter to reopen" : current.config.model;
    const extra = roomy && dispWidth(name + suffix) + 5 <= width ? "  ·  " + suffix : "";
    rows[height - 3] = label(name + extra, theme.text);
  }
  const visible = items.slice(first, first + count);
  if (height > 1) visible.forEach((item, i) => {
    rows[top + i] = tabRow(item, width, first + i, item === active, first + i === selected, visible, menu.otherWriter(item));
  });
  if (height > 3) rows[height - 2] = label(truncateMiddle(current.cwd || "Saved project", width), theme.dim);
  const filter = active.config?.readOnlyRoot ? "" : menu.root ? "p all" : "p project";
  const keys = width >= 66 ? ["↑↓ Enter", filter, "s saved", "a alerts", "n new", "Esc back"].filter(Boolean).join("   ")
    : width >= 40 ? ["↑↓ Enter", filter, "s", "a", "n", "Esc"].filter(Boolean).join(" · ")
    : width >= 24 ? "↑↓ Enter  " + (filter ? "p " : "") + "s a n Esc" : "↑↓ Enter · Esc";
  const waiting = width >= 48 ? "Another terminal is writing · Wait or Esc back" : "In use · Esc back";
  if (height > 2) rows[height - 1] = menu.waiting ? label(waiting, theme.warning) : label(keys, theme.accent);
  return { rows, editorHeight: 1, inputRow: Math.min(height - 1, top + selected - first), inputCol: 0 };
}
