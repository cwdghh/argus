/** Terminal input decoding and actions, operating on the explicit TUI state. */
import { decodeEscape } from "./keys.mjs";
import { previousCharIndex, nextCharIndex, previousWordIndex } from "../graphemes.mjs";

// Pastes beyond either bound render the submitted user block as `[pasted N …]`
// instead of flooding the transcript; the full text still persists and is what
// actually reaches the model.
const PASTE_ABBREV_CHARS = 1000;
const PASTE_ABBREV_LINES = 20;
export function onData(tui, chunk) {
  // A switch can fall inside a split UTF-8 sequence. The stream, including
  // incomplete code points, belongs to the terminal rather than a tab.
  tui.rawBuf += (tui.tabs?.decoder ?? tui.decoder).decode(chunk, { stream: true });
  tui.consumeInput();
  // An escape sequence or paste may have started in the same read as a
  // tab switch and continue on the next read from this terminal.
  const active = tui.tabs?.active;
  if (active && active !== tui && (tui.rawBuf || tui.pasting)) {
    tui.clearEscTimeout();
    active.rawBuf = tui.rawBuf;
    active.pasting = tui.pasting;
    tui.rawBuf = "";
    tui.pasting = false;
    if (active.rawBuf === "\x1b" && !active.pasting) active.scheduleEscTimeout();
  }
}

export function consumeInput(tui) {
  if (tui.pasting) {
    const end = tui.rawBuf.indexOf("\x1b[201~");
    if (end === -1) return;
    // Normalize CRLF/CR to LF but keep every other byte — a paste is data,
    // not key presses, so control bytes must not be interpreted.
    const pasted = tui.rawBuf.slice(0, end).replace(/\r\n/g, "\n").replace(/\r/g, "\n");
    tui.rawBuf = tui.rawBuf.slice(end + 6);
    tui.pasting = false;
    if (tui.tabs?.awaitingPaint) keepDraft(tui.tabs.active, pasted, { literal: true });
    else tui.pasteLiteral(pasted);
    tui.consumeInput();
    return;
  }
  const esc = tui.rawBuf.indexOf("\x1b");
  if (esc === -1) {
    if (tui.rawBuf) {
      deliverText(tui, tui.rawBuf);
      tui.rawBuf = "";
    }
    tui.clearEscTimeout();
    return;
  }
  if (esc > 0) {
    deliverText(tui, tui.rawBuf.slice(0, esc));
    tui.rawBuf = tui.rawBuf.slice(esc);
  }
  if (tui.tryEscape()) {
    tui.clearEscTimeout();
    tui.consumeInput();
  } else if (tui.rawBuf === "\x1b") {
    tui.scheduleEscTimeout();
  }
}

export function scheduleEscTimeout(tui) {
  if (tui.escTimer) return;
  tui.escTimer = setTimeout(() => {
    tui.escTimer = null;
    if (tui.stopped) return;
    if (tui.rawBuf === "\x1b") {
      tui.rawBuf = "";
      tui.runAction({ type: "escape" });
    }
  }, 60);
}

export function clearEscTimeout(tui) {
  if (tui.escTimer) {
    clearTimeout(tui.escTimer);
    tui.escTimer = null;
  }
}

export function tryEscape(tui) {
  const decoded = decodeEscape(tui.rawBuf);
  if (!decoded) return false;
  tui.rawBuf = tui.rawBuf.slice(decoded.consumed);
  if (decoded.pasting) tui.pasting = true;
  else if (decoded.action) tui.runAction(decoded.action);
  return true;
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
      ? "Switch failed · still in " + tui.sessionName + " · ↑ recall · " + state.failure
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
  if (tui.transition) return holdInput(tui, text);
  if (tui.tabs?.loading || (tui.tabs && tui.tabs.active !== tui)) return;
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
      tui.tabs.key(key);
      if (tui.tabs.selected == null) {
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
  if (tui.tabs?.selected != null) return tui.tabs.key(action.type);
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
      }
      // else: a multiline draft is left untouched — never flatten silently
      // (the editor's history draft slot already protects it on Up/Down).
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
