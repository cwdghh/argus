/** Terminal input decoding and actions, operating on the explicit TUI state. */
import { idleEscape, openRewind, rewindKey } from "./rewind.mjs";
import { decodeEscape } from "./keys.mjs";
import { previousCharIndex, nextCharIndex, previousWordIndex } from "../graphemes.mjs";

// Pastes beyond either bound render the submitted user block as `[pasted N …]`
// instead of flooding the transcript; the full text still persists and is what
// actually reaches the model.
const PASTE_ABBREV_CHARS = 1000;
const PASTE_ABBREV_LINES = 20;

/** One input stream per terminal. Unparsed escape sequences, UTF-8 fragments
 * and bracketed paste must stay together even across asynchronous focus changes. */
export class TerminalInput {
  decoder = new TextDecoder();
  buffer = "";
  pasting = false;
  timer = null;

  get pending() {
    return this.pasting || !!this.buffer;
  }

  clearTimer() {
    clearTimeout(this.timer);
    this.timer = null;
  }

  feed(source, chunk) {
    this.clearTimer();
    this.buffer += this.decoder.decode(chunk, { stream: true });
    const tabs = source.tabs;
    while (this.buffer) {
      const target = tabs?.active ?? source;
      if (this.pasting) {
        const end = this.buffer.indexOf("\x1b[201~");
        if (end < 0) break;
        const text = this.buffer.slice(0, end).replace(/\r\n?/g, "\n");
        this.buffer = this.buffer.slice(end + 6);
        this.pasting = false;
        if (tabs?.awaitingPaint) keepDraft(target, text, { literal: true });
        else target.pasteLiteral(text);
        continue;
      }
      const esc = this.buffer.indexOf("\x1b");
      if (esc !== 0) {
        const end = esc < 0 ? this.buffer.length : esc;
        const text = this.buffer.slice(0, end);
        this.buffer = this.buffer.slice(end);
        deliverText(target, text);
        continue;
      }
      const decoded = decodeEscape(this.buffer);
      if (!decoded) {
        if (this.buffer === "\x1b") {
          this.timer = setTimeout(() => {
            this.buffer = "";
            if (!target.stopped && (!tabs || tabs.active === target)) target.runAction({ type: "escape" });
          }, 60);
        }
        break;
      }
      this.buffer = this.buffer.slice(decoded.consumed);
      if (decoded.pasting) this.pasting = true;
      else if (decoded.action) target.runAction(decoded.action);
    }
    if (tabs?.awaitingPaint) tabs.active.dirtyRendered = true;
  }
}

function printable(text) {
  return text.replace(/\r\n?/g, "\n").replace(/[\x00-\x09\x0b-\x1f\x7f]/g, "");
}

function holdInput(tui, text, literal = false) {
  tui.transition.text += literal ? text : printable(text).replace(/^\n+|\n+$/g, "");
}

/** Never replay control keys across a focus change. Coalesce fragments until
 * the selected tab is visible, without overwriting an existing draft. */
export function keepDraft(tui, raw, { literal = false, failure = null } = {}) {
  if (tui.transition) return holdInput(tui, raw, literal);
  const text = literal ? raw : printable(raw).replace(/^\n+|\n+$/g, "");
  if (!text) return;
  const state = tui.tabs?.typeahead ?? {
    recall: !!(failure || tui.editor.buffer || tui.pendingConfirm || tui.tabs?.selected != null),
    historyIndex: tui.editor.history.length, failure,
  };
  if (tui.tabs) tui.tabs.typeahead = state;
  if (state.recall) {
    const history = tui.editor.history;
    history[state.historyIndex] = (history[state.historyIndex] ?? "") + text;
    tui.editor.historyIndex = -1;
    tui.tabError = state.failure
      ? "↑ recall · Switch failed · still in " + tui.sessionName + " · " + state.failure
      : "Input held in prompt history. Up to recall.";
  } else {
    tui.editor.insert(text);
    tui.tabError = "Draft held during switch. Review before sending.";
  }
  tui.dirtyRendered = true;
}

function deliverText(source, text) {
  const tabs = source.tabs;
  if (tabs?.awaitingPaint && tabs.selected == null) {
    const boundary = text.indexOf("\x14");
    if (boundary < 0) return keepDraft(tabs.active, text);
    keepDraft(tabs.active, text.slice(0, boundary));
    return tabs.active.insertText(text.slice(boundary));
  }
  source.insertText(text);
}

export function insertText(tui, text) {
  tui.rewindUntil = null;
  if (tui.transition) return holdInput(tui, text);
  if (tui.tabs?.loading || (tui.tabs && tui.tabs.active !== tui)) return;
  if (tui.rewindIndex != null) {
    // Consume the entire input batch, including repeated Returns. A restore
    // should never submit the restored draft or reinterpret a paste.
    if (text.length === 1) return rewindKey(tui, text);
    return;
  }
  // A PTY can batch Ctrl+T, a digit and Return in one read. Consume only
  // picker keys after Ctrl+T. Never submit or approve in either tab as a
  // side effect of the remaining bytes in that batch.
  if (tui.tabs && (tui.tabs.selected != null || text.includes("\x14"))) {
    if (tui.tabs.selected == null) {
      const boundary = text.indexOf("\x14");
      if (boundary && !tui.pendingConfirm) insertText(tui, text.slice(0, boundary));
      tui.tabs.picker();
      text = text.slice(boundary + 1);
    }
    let offset = 0;
    for (const key of text) {
      offset += key.length;
      if (tui.tabs.selected == null && key === "\x14") tui.tabs.picker();
      else tui.tabs.key(key);
      if (tui.tabs.menu?.waiting && (key === "\r" || key === "\n")) {
        keepDraft(tui.tabs.active, text.slice(offset));
        break;
      }
      if (tui.tabs.selected == null) {
        if (!tui.tabs.active.transition && text[offset] === "\x14") continue;
        keepDraft(tui.tabs.active, text.slice(offset));
        break;
      }
    }
    return;
  }
  tui.tabError = null;
  if (tui.pendingConfirm) {
    if (text === "\x03") return tui.handleCtrlC();
    if (text.startsWith("/") || tui.editor.buffer.startsWith("/")) {
      for (const ch of text) {
        if (ch === "\r" || ch === "\n") tui.submit();
        else tui.editor.insert(ch);
      }
      tui.dirtyRendered = true;
      return;
    }
    return tui.confirmKey(text);
  }
  let offset = 0;
  for (const ch of text) {
    if (tui.transition) return holdInput(tui, text.slice(offset));
    offset += ch.length;
    const cp = ch.codePointAt(0);
    if (cp < 32 || cp === 127) {
      if (cp === 1) tui.editor.cursor = 0; // Ctrl-A
      else if (cp === 9) tui.completePath(); // Tab
      else if (cp === 3) tui.handleCtrlC();
      else if (cp === 4) {
        // Ctrl-D quits only on an empty buffer *while idle* — mid-turn it must
        // not exit (the mode guard mirrors Esc / Ctrl-C).
        if (!tui.editor.buffer && tui.mode === "idle") tui.stop();
        else if (tui.editor.buffer) tui.deleteAtCursor();
      } else if (cp === 5) tui.editor.cursor = tui.editor.buffer.length; // Ctrl-E
      else if (cp === 11) tui.deleteToLineEnd(); // Ctrl-K
      else if (cp === 12) tui.redraw(); // Ctrl-L
      else if (cp === 15) tui.setFullView(!tui.fullView); // Ctrl-O
      else if (cp === 21) tui.deleteToLineStart(); // Ctrl-U
      else if (cp === 23) { // Ctrl-W
        const previous = previousWordIndex(tui.editor.buffer, tui.editor.cursor);
        tui.editor.buffer = tui.editor.buffer.slice(0, previous) + tui.editor.buffer.slice(tui.editor.cursor);
        tui.editor.cursor = previous;
      } else if (cp === 13 || cp === 10) {
        tui.submit();
      } else if (cp === 127 || cp === 8) {
        tui.backspace();
      }
      tui.dirtyRendered = true;
      continue;
    }
    tui.editor.insert(String.fromCodePoint(cp));
    tui.dirtyRendered = true;
  }
  tui.refreshSuggestions();
}

export function confirmKey(tui, text) {
  const ch = String(text).trim().toLowerCase();
  if (ch === "y") tui.resolveConfirm(true);
  else if (ch === "n") tui.resolveConfirm(false);
}

export function pasteLiteral(tui, text) {
  tui.rewindUntil = null;
  if (tui.rewindIndex != null) return;
  if (tui.transition) return holdInput(tui, text, true);
  if (tui.tabs && (tui.tabs.loading || tui.tabs.selected != null || tui.tabs.active !== tui)) return;
  if (tui.pendingConfirm) {
    if (text.startsWith("/steer ")) {
      tui.editor.insert(text);
      tui.dirtyRendered = true;
      return;
    }
    // Bracketed paste is draft material, never an approval key.
    return;
  }
  tui.editor.insert(text);
  // Large pastes abbreviate the rendered user block: record the shape
  // so submit() knows when the prompt came straight from a paste.
  const lines = text.split("\n").length;
  if (text.length > PASTE_ABBREV_CHARS || lines > PASTE_ABBREV_LINES) {
    tui.editor.lastPaste = { chars: text.length, lines, text: text.trim() };
  }
  tui.dirtyRendered = true;
  tui.refreshSuggestions();
}

export function userPromptText(text, pasteMeta) {
  if (!pasteMeta) return text;
  if (text !== pasteMeta.text) return text;
  if (pasteMeta.chars > PASTE_ABBREV_CHARS || pasteMeta.lines > PASTE_ABBREV_LINES) {
    return pasteMeta.lines > 1 ? `[pasted ${pasteMeta.lines} lines]` : `[pasted ${pasteMeta.chars} chars]`;
  }
  return text;
}

export function runAction(tui, action) {
  if (tui.transition) return;
  if (tui.tabs?.loading || (tui.tabs && tui.tabs.active !== tui)) return;
  if (action.type !== "escape") tui.rewindUntil = null;
  if (tui.tabs?.selected != null) return tui.tabs.key(action.type);
  if (tui.rewindIndex != null) return rewindKey(tui, action.type);
  if (tui.stopped) return;
  switch (action.type) {
    case "exit":
      return tui.stop();
    case "enter":
      return tui.submit();
    case "shiftenter":
      tui.insertNewline();
      break;
    case "backspace":
      tui.backspace();
      break;
    case "delete":
      tui.deleteAtCursor();
      break;
    case "left":
      tui.editor.cursor = previousCharIndex(tui.editor.buffer, tui.editor.cursor);
      tui.refreshSuggestions();
      break;
    case "right":
      tui.editor.cursor = nextCharIndex(tui.editor.buffer, tui.editor.cursor);
      tui.refreshSuggestions();
      break;
    case "up":
      if (tui.suggestion) {
        tui.suggestionMove(-1);
        break;
      }
      if (tui.moveCaretVertical(-1)) break;
      tui.historyUp();
      return;
    case "down":
      if (tui.suggestion) {
        tui.suggestionMove(1);
        break;
      }
      if (tui.moveCaretVertical(1)) break;
      tui.historyDown();
      return;
    case "pageup":
      // "Up" = toward older content: decrease the absolute first-line index.
      tui.scrollOffset =
        tui.scrollOffset == null
          ? Math.max(0, tui.maxScroll() - tui.transcriptHeight())
          : Math.max(0, tui.scrollOffset - tui.transcriptHeight());
      break;
    case "pagedown":
      if (tui.scrollOffset != null) {
        const max = tui.maxScroll();
        tui.scrollOffset = Math.min(tui.scrollOffset + tui.transcriptHeight(), max);
        // Reaching the bottom resumes following the latest output.
        if (tui.scrollOffset >= max) tui.scrollOffset = null;
      }
      break;
    case "home":
      tui.scrollOffset = 0;
      break;
    case "end":
      tui.scrollOffset = null;
      break;
    case "escape":
      if (tui.pendingConfirm) tui.resolveConfirm(false);
      else if (tui.mode !== "idle") tui.abortTurn();
      else if (tui.suggestion) {
        tui.suggestion = null;
      } else if (action.twice) openRewind(tui);
      else idleEscape(tui);
      break;
    case "wheel":
      if (action.dir > 0) {
        // Wheel up: toward older content.
        tui.scrollOffset =
          tui.scrollOffset == null
            ? Math.max(0, tui.maxScroll() - 3)
            : Math.max(0, tui.scrollOffset - 3);
      } else if (tui.scrollOffset != null) {
        // Wheel down: toward the bottom; reaching it resumes following.
        const max = tui.maxScroll();
        tui.scrollOffset = Math.min(tui.scrollOffset + 3, max);
        if (tui.scrollOffset >= max) tui.scrollOffset = null;
      }
      break;
    default:
      return;
  }
  tui.dirtyRendered = true;
}
