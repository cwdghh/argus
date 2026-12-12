/**
 * The multiline prompt editor.
 *
 * A pure state machine over the input buffer, the caret position, and the
 * prompt history. It knows nothing about the terminal, rendering, or
 * the agent loop: all methods are plain mutations / computations, and the TUI
 * (or a test) decides what to render afterwards. Its visual geometry helpers
 * (`rows`, `caretPos`, `view`) share the same UTF-8-aware width math as the
 * transcript via `renderers.mjs`.
 */
import { wrap, charWidth, dispWidth } from "./renderers.mjs";
import { graphemes, previousCharIndex, nextCharIndex } from "../graphemes.mjs";

export class Editor {
  constructor() {
    this.buffer = "";
    this.cursor = 0;
    this.history = [];
    this.historyIndex = -1;
    // In-progress input stashed when history recall starts, so walking back
    // off the end of the history restores the draft instead of dropping it.
    this.draft = null;
    // Meta about the last bracketed paste (set only for large pastes) so the
    // TUI can render the submitted user block as `[pasted N lines]`.
    this.lastPaste = null;
  }

  // Wrapping is independent of caret movements and the live status clock.
  // Offsets are JS string indices. A hard newline consumes one, a soft wrap none.
  #layout;
  layout(width) {
    if (this.#layout?.width === width && this.#layout.buffer === this.buffer) return this.#layout;
    const rows = [];
    const starts = [];
    let offset = 0;
    for (const line of this.buffer.split("\n")) {
      for (const piece of wrap(line, width - 4)) {
        starts.push(offset);
        rows.push(piece);
        offset += piece.length;
      }
      offset++;
    }
    this.#layout = { width, buffer: this.buffer, rows, starts };
    return this.#layout;
  }

  rows(width) {
    return this.layout(width).rows;
  }

  /** The caret at a soft wrap belongs to the following row. */
  caretPos(width) {
    const { rows, starts } = this.layout(width);
    const row = Math.max(0, starts.findLastIndex((start) => start <= this.cursor));
    return { row, col: this.cursor - starts[row], rows };
  }

  /** Reserve two prompt cells and keep the active row inside the editor. */
  view(width, height) {
    const { rows, row, col } = this.caretPos(width);
    const limit = Math.max(1, height - 4);
    const start = Math.max(0, row + 1 - limit);
    const visible = rows.slice(start, start + limit);
    return {
      rows: visible,
      height: visible.length,
      caretRow: row - start,
      col: 2 + dispWidth(rows[row].slice(0, col)),
    };
  }

  /** Insert `text` at the caret. */
  insert(text) {
    this.buffer = this.buffer.slice(0, this.cursor) + text + this.buffer.slice(this.cursor);
    this.cursor += text.length;
    // Inserting a joiner between existing characters can erase a caret stop.
    if (this.cursor && this.cursor < this.buffer.length) {
      this.cursor = nextCharIndex(this.buffer, this.cursor - 1);
    }
  }

  insertNewline() {
    this.insert("\n");
  }

  /** Move the caret one display row up/down in multiline input; false if no row. */
  moveCaretVertical(dir, width) {
    const pos = this.caretPos(width);
    const target = pos.row + dir;
    if (target < 0 || target >= pos.rows.length) return false;
    const wantCol = dispWidth(pos.rows[pos.row].slice(0, pos.col));
    const targetRow = pos.rows[target];
    let col = 0;
    let w = 0;
    for (const ch of graphemes(targetRow)) {
      const cw = charWidth(ch);
      if (w + cw > wantCol) break;
      w += cw;
      col += ch.length;
    }

    const { starts } = this.layout(width);
    // A shorter, soft-wrapped row has no caret stop at its right edge.
    if (col && starts[target] + col === starts[target + 1]) col = previousCharIndex(targetRow, col);
    this.cursor = starts[target] + col;
    return true;
  }

  /** Ctrl-K: delete from the caret to the end of the current logical line. */
  deleteToLineEnd() {
    const nl = this.buffer.indexOf("\n", this.cursor);
    const end = nl === -1 ? this.buffer.length : nl;
    this.buffer = this.buffer.slice(0, this.cursor) + this.buffer.slice(end);
  }

  /** Ctrl-U: delete from the caret back to the start of the current logical line. */
  deleteToLineStart() {
    let start = this.buffer.lastIndexOf("\n", this.cursor - 1);
    start = start === -1 ? 0 : start + 1;
    this.buffer = this.buffer.slice(0, start) + this.buffer.slice(this.cursor);
    this.cursor = start;
  }

  backspace() {
    const previous = previousCharIndex(this.buffer, this.cursor);
    this.buffer = this.buffer.slice(0, previous) + this.buffer.slice(this.cursor);
    this.cursor = previous;
  }

  deleteAtCursor() {
    this.buffer =
      this.buffer.slice(0, this.cursor) + this.buffer.slice(nextCharIndex(this.buffer, this.cursor));
  }

  historyUp() {
    if (!this.history.length) return;
    if (this.historyIndex === -1) {
      // First Up from a live buffer: stash the draft so a later walk off the
      // history end restores it. An empty buffer has no draft to lose.
      if (this.buffer) this.draft = { buffer: this.buffer, cursor: this.cursor };
      this.historyIndex = this.history.length - 1;
    } else {
      this.historyIndex = Math.max(0, this.historyIndex - 1);
    }
    this.buffer = this.history[this.historyIndex];
    this.cursor = this.buffer.length;
  }

  historyDown() {
    if (this.historyIndex === -1) return;
    this.historyIndex++;
    if (this.historyIndex >= this.history.length) {
      this.historyIndex = -1;
      if (this.draft) {
        this.buffer = this.draft.buffer;
        this.cursor = this.draft.cursor;
        this.draft = null;
      } else {
        this.buffer = "";
        this.cursor = 0;
      }
    } else {
      this.buffer = this.history[this.historyIndex];
      this.cursor = this.buffer.length;
    }
  }
}
