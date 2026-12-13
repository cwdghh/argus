/** A local turn selector. Only an explicit Return publishes a replay boundary. */
import { theme } from "../theme.mjs";
import { prefix, suffix } from "../graphemes.mjs";
import { styleText, truncateEnd, truncateMiddle, wrap } from "./renderers.mjs";

export function openRewind(tui) {
  tui.rewindUntil = null;
  if (tui.mode !== "idle" || tui.transition || tui.pendingConfirm) return;
  const choices = tui.conversation.choices;
  if (tui.recoveryRequired || tui.unsent || tui.conversation.unresolved || tui.steeringQueue.length) {
    tui.tabError = "Resolve recovery or pending instructions before rewinding.";
  } else if (!choices.length) {
    tui.tabError = "No saved prompt to rewind.";
  } else {
    tui.tabError = null;
    tui.rewindIndex = choices.length - 1;
  }
  tui.dirtyRendered = true;
}

export function idleEscape(tui) {
  const now = tui.now();
  if (tui.rewindUntil != null && now <= tui.rewindUntil) return openRewind(tui);
  if (tui.conversation.choices.length) {
    tui.tabError = null;
    tui.rewindUntil = now + 550;
  }
}

export function rewindKey(tui, key) {
  const choices = tui.conversation.choices;
  const index = tui.rewindIndex;
  tui.dirtyRendered = true;
  if (key === "up") tui.rewindIndex = Math.max(0, index - 1);
  else if (key === "down") tui.rewindIndex = Math.min(choices.length - 1, index + 1);
  else if (key === "home") tui.rewindIndex = 0;
  else if (key === "end") tui.rewindIndex = choices.length - 1;
  else if (key === "escape" || key === "\x03") tui.rewindIndex = null;
  else if (key === "enter" || key === "\r" || key === "\n") {
    tui.rewindIndex = null;
    const draft = tui.editor.buffer;
    return tui.changeSession(async () => {
      try {
        const conversation = tui.conversation;
        const restored = await conversation.rewind(choices[index].runId);
        const name = tui.sessionName;
        tui.applySession({ ...restored, conversation, sessionName: name, cwd: conversation.cwd },
          "Conversation rewound. Files unchanged. Edit the prompt before sending." +
          (draft ? " ↑ on the first line recalls your prior draft." : ""));
        if (draft) tui.editor.history.push(draft);
      } catch (error) {
        tui.pushBlock({ kind: "error", text: error.message });
      }
    });
  }
}

// Bound long pasted prompts before measuring display cells. Preserve both
// ends so a shared project preamble does not obscure the requested change.
function preview(text, budget) {
  const excerpt = text.length > budget * 4
    ? prefix(text, budget * 2) + "…" + suffix(text, budget * 2) : text;
  return excerpt.replace(/\s+/gu, " ").replace(/[\x00-\x1f\x7f-\x9f]/g, "�");
}

export function rewindFrame(tui) {
  const { width, height, rewindIndex: index } = tui;
  const choices = tui.conversation.choices;
  const rows = new Array(height).fill("");
  const top = height >= 6 ? 2 : 1;
  const selected = choices[index];
  const detail = height >= 9 && width >= 16 ? Math.min(3, Math.floor(height / 4)) : 1;
  const columns = Math.max(1, width - 2);
  const budget = Math.max(1, columns - 1) * detail;
  const expanded = wrap(truncateMiddle(preview(selected.text, budget), budget), columns);
  const count = Math.max(1, height - top - expanded.length);
  const first = Math.max(0, Math.min(index - Math.floor(count / 2), choices.length - count));
  const label = (text, fg, bold = false) => styleText(truncateEnd(text, width), { fg, bold });
  rows[0] = label(`Rewind #${selected.number}  ·  ${index + 1}/${choices.length}  ·  ${tui.sessionName}`, theme.accent, true);
  if (top > 1) rows[1] = label(width >= 53
    ? "Restore a prompt to edit. Files and costs stay unchanged." : "Chat only · files unchanged", theme.dim);
  let row = top;
  for (let i = first; i < Math.min(first + count, choices.length) && row < height; i++) {
    if (i === index) {
      for (const [offset, line] of expanded.entries()) {
        if (row < height) rows[row++] = label((offset ? "  " : "▸ ") + line, theme.accent, true);
      }
    } else rows[row++] = label("  " + truncateMiddle(preview(choices[i].text, columns), columns), theme.text);
  }
  if (height > 2) rows[height - 1] = label(width >= 44
    ? "↑↓ choose   Enter rewind   Esc cancel" : "↑↓  Enter rewind  Esc back", theme.accent);
  return { rows, editorHeight: 1, inputRow: Math.min(height - 1, top + index - first), inputCol: 0 };
}
