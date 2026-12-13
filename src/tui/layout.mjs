/** One frame in terminal cells: header, scrollable output, prompt and status. */
import { styleText, truncateMiddle, truncateEnd, dispWidth } from "./renderers.mjs";
import { rewindFrame } from "./rewind.mjs";
import { suggestionLines } from "./suggestions.mjs";
import { welcomeRows } from "./welcome.mjs";
import { theme } from "../theme.mjs";

function divider(state) {
  let label = "";
  if (state.rewindUntil != null) label = "Esc again to rewind";
  else if (state.tabError) label = state.tabError;
  else if (state.verifyCommands?.length) {
    label = "Verify next turn: " + state.verifyCommands.join("  ·  ");
  } else if (state.abortController) {
    label = state.aborting ? "Stopping…" : "/steer redirect  ·  Esc stop";
  } else if (state.editor?.buffer && state.width >= 46) {
    label = "Shift/Alt+Enter newline  ·  Enter send";
  }
  const text = truncateEnd(label, state.width - 4);
  const line = "─".repeat(Math.max(0, state.width - (text ? dispWidth(text) + 2 : 0)));
  return styleText(line, { fg: theme.rail }) +
    (text ? "  " + styleText(text, { fg: state.tabError ? theme.bad : state.verifyCommands?.length ? theme.accent : theme.dim }) : "");
}

function confirmationRows(p, width) {
  const title = "⚠ " + (p.tool ?? "command");
  const value = (p.command ?? "").replace(/[\r\n]/g, " ");
  const available = Math.max(0, width - dispWidth(title) - 2);
  const room = Math.max(0, Math.min(Math.floor(width / 3), available - Math.min(dispWidth(value), 24) - 4));
  const where = p.cwd && room >= 6 ? " in " + truncateMiddle(p.cwd, room) : "";
  const command = truncateMiddle(value, available - dispWidth(where));
  const options = width >= 44 ? "[y] approve  ·  [n] deny  ·  [Esc] cancel"
    : width >= 24 ? "y approve  n deny  Esc" : "y / n / Esc";
  return [
    styleText(truncateEnd(title + where + ": " + command, width), { fg: theme.bad, bold: true }),
    styleText(truncateEnd(options, width), { fg: theme.warning, bold: true }),
  ];
}

function editorRow(text, first, caret, state) {
  const marker = first || (caret && !text) ? "❯" : "│";
  const lead = styleText(marker, { fg: first || caret ? theme.accent : theme.rail, bold: first });
  if (text) {
    // A pasted control occupies one editor cell, but is never sent to the terminal.
    const visible = text.replaceAll("\t", "⇥").replace(/[\x00-\x1f\x7f-\x9f]/g, "�");
    return lead + " " + styleText(visible, { fg: theme.text });
  }
  if (!caret) return lead;
  const prompt = state.mode !== "idle" ? "Draft the next message…" :
    state.config?.readOnlyRoot ? "Ask about this project…" : "Describe a task…";
  return lead + " " + styleText(truncateEnd(prompt, state.width - 3), { fg: theme.dim });
}

// Keep at least seven transcript lines when framing a multiline composer.
export function composerBottom(state, editorHeight) {
  return !state.pendingConfirm && state.height - editorHeight >= 11 ? 1 : 0;
}

export function buildFrame(state) {
  const { width, height } = state;
  if (state.tabs?.selected != null) return state.tabs.frame(width, height);
  if (state.rewindIndex != null) return rewindFrame(state);
  const rows = new Array(height).fill("");
  const view = state.inputView();
  const editorHeight = state.pendingConfirm ? 1 : view.height;
  const bottom = composerBottom(state, editorHeight);
  const editorStart = height - 1 - editorHeight - bottom;
  const transcriptHeight = Math.max(0, editorStart - 2);
  const lines = state.transcriptLines();
  const maxStart = Math.max(0, lines.length - transcriptHeight);
  if (state.scrollOffset != null) {
    state.scrollOffset = state.scrollOffset >= maxStart ? null : Math.max(0, state.scrollOffset);
  }
  const start = state.scrollOffset ?? maxStart;
  rows[0] = state.header();
  for (let i = 0; i < transcriptHeight; i++) rows[i + 1] = lines[start + i] ?? "";

  if (!state.blocks.length && !state.suggestion && !state.pendingConfirm && transcriptHeight) {
    const hints = welcomeRows(width, transcriptHeight, !!state.config?.readOnlyRoot);
    const top = 1 + Math.floor((transcriptHeight - hints.length) / 2);
    hints.forEach((row, i) => { rows[top + i] = row; });
  }

  if (state.pendingConfirm) {
    const [target, choices] = confirmationRows(state.pendingConfirm, width);
    if (height > 2) rows[height - 3] = target;
    rows[Math.max(0, height - 2)] = choices;
  } else {
    if (bottom) rows[height - 2] = styleText("─".repeat(width), { fg: theme.rail });
    if (editorStart > 1) rows[editorStart - 1] = divider(state);
    if (state.suggestion && editorStart > 1) {
      const menu = suggestionLines(state.suggestion, { width, height: height - bottom, editorHeight, cwd: state.cwd });
      const visible = menu.slice(0, editorStart - 1);
      visible.forEach((line, i) => { rows[editorStart - visible.length + i] = line; });
    }
    view.rows.forEach((text, i) => {
      rows[Math.max(0, editorStart + i)] = editorRow(text, i === 0, i === view.caretRow, state);
    });
  }
  if (height > 1) rows[height - 1] = state.footer();
  return {
    rows, editorHeight,
    inputCol: state.pendingConfirm ? 0 : Math.min(width - 1, view.col),
    inputRow: Math.max(0, state.pendingConfirm ? height - 2 : editorStart + view.caretRow),
  };
}
