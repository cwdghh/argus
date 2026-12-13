/**
 * Minimal, dependency-free terminal UI.
 *
 * Built only on Node built-ins: raw-mode input parsing + ANSI escapes. It's a
 * thin front-end over src/agent.mjs (which emits events: text_delta,
 * thinking_delta, tool_call, tool_result, ...).
 *
 * The header and status frame a scrollable transcript and multiline composer.
 * The composer yields its lower rule when transcript space is scarce.
 *
 * Controls:
 *   Up/Down          navigate past inputs; in multiline input, move the caret
 *   Ctrl-T           switch conversations or reopen a saved project
 *   PgUp/PgDn        scroll the transcript by a page
 *   Home/End         jump to top / follow the bottom of the transcript
 *   mouse wheel      scroll the transcript (SGR mouse tracking)
 *
 * Scrolling is anchored to an absolute line index (see `scrollOffset`): the
 * viewport only moves when the user scrolls. While the model is generating,
 * new output grows the transcript below the anchor, so scrolling back stays
 * stable instead of creeping toward the latest line. End (or reaching the
 * bottom) resumes "follow the latest output" mode.
 *   Left/Right       move the editor caret
 *   Ctrl-A/E         move to start/end of input
 *   Ctrl-U/K/W       delete to start/end/previous word
 *   Ctrl-L           redraw the terminal
 *   Ctrl-O           expand or fold successful tool results
 *   Ctrl-C           abort a turn / quit when idle
 *   Ctrl-D           delete at cursor / quit on empty input
 *   Shift/Alt+Enter  insert a newline (Enter submits)
 *   /help             show local commands
 *   @ / slash        live suggestions; Up/Down + Tab to pick, Esc to dismiss
 */
import { Conversation } from "./core/conversation.mjs";
import { appendBlock } from "./transcript.mjs";
import { themeRevision, detectedTheme, themePreference } from "./theme.mjs";
import { Editor } from "./tui/editor.mjs";
import { COMMANDS } from "./tui/commands.mjs";
import { footerText, headerText } from "./tui/frames.mjs";
import { buildFrame, composerBottom } from "./tui/layout.mjs";
import { refreshGitStatus, startTui, stopTui } from "./tui/lifecycle.mjs";
import { acceptSuggestion, computeSuggestion } from "./tui/suggestions.mjs";
import { layoutTranscript } from "./tui/transcript.mjs";
import * as input from "./tui/input.mjs";
import { submitTurn } from "./tui/turn.mjs";

const ESC = "\x1b";

function userPrompts(history) {
  return history.filter((m) => m.role === "user" && typeof m.content === "string").map((m) => m.content);
}

export class MinimalTui {
  get config() { return this.conversation.config; }
  get session() { return this.conversation.session; }
  get activeRunId() { return this.conversation.activeRunId; }
  get recoveryRequired() { return this.conversation.recoveryRequired; }
  set recoveryRequired(value) { this.conversation.recoveryRequired = value; }
  get cwd() { return this.liveCwd ?? this.conversation.cwd; }
  set cwd(value) { this.conversation.cwd = value; }
  get history() { return this.conversation.history; }
  set history(value) { this.conversation.history = value; }
  get lastTurnUsage() { return this.conversation.lastUsage; }
  set lastTurnUsage(value) { this.conversation.lastUsage = value; }
  get unfinishedRuns() { return this.conversation.unfinishedRuns; }
  get steeringQueue() { return this.conversation.pendingSteering; }

  constructor(config, opts = {}) {
    this.conversation = opts.conversation ?? new Conversation(config, {
      cwd: opts.initialCwd, session: opts.session, blocks: opts.initialBlocks, history: opts.initialHistory,
      turnSizes: opts.initialHistoryTurnSizes, contextRevision: opts.initialContextRevision,
      unfinishedRuns: opts.unfinishedRuns, pendingSteering: opts.pendingSteering,
    });
    this.themeMode = themePreference(process.env);
    this.background = detectedTheme(null, process.env.COLORFGBG);
    this.fullView = process.env.ARGUS_VIEW === "full";
    this.defaultModel = opts.defaultModel ?? config.model;
    this.blocks = opts.initialBlocks ?? [];
    if (this.blocks.length > 0) {
      this.blocks.unshift({ kind: "result", ok: true, summary: `resumed session${opts.sessionName ? ` ${opts.sessionName}` : ""}` });
    }
    this.checkCommands = [];
    this.verifyCommands = [];
    this.sessionName = opts.sessionName ?? null;
    this.newSession = opts.newSession ?? null;
    this.listSessions = opts.listSessions ?? null;
    this.deletionStamp = opts.deletionStamp;
    this.deleteSession = opts.deleteSession ?? null;
    this.resumeSession = opts.resumeSession ?? null;
    this.renameSession = opts.renameSession ?? null;
    // Saved-session names for `/resume` and `/delete` completion. Refresh after
    // any session change via refreshSessionNames().
    this.sessionNames = opts.sessionNames ?? [];
    this.listSessionNames = opts.listSessionNames ?? (async () => []);
    // The multiline prompt editor is a separate pure widget (src/tui/editor.mjs)
    // and is the single owner of all input state: buffer, caret, recall
    // history, and the history walk index. The TUI reads and writes
    // `this.editor.*` directly — there is no second API surface.
    this.editor = new Editor();
    if (this.steeringQueue.length || this.conversation.rewindDraft) {
      this.editor.buffer = this.steeringQueue.map((item) => item.text).join("\n") || this.conversation.rewindDraft;
      this.editor.cursor = this.editor.buffer.length;
    }
    this.editor.history = opts.initialPrompts ?? userPrompts(this.history);
    this.mode = "idle"; // idle | working | thinking | aborting | confirm
    // Absolute index of the first visible transcript line, or null while
    // following the latest output (see the scrolling keys in this header).
    this.scrollOffset = null;
    this.width = process.stdout.columns || 80;
    this.height = process.stdout.rows || 24;
    this.lastFrame = [];
    this.dirtyRendered = true;
    this.git = { branch: null, dirty: false, dirtyCount: 0 };
    this.timer = null;
    this.gitTimer = null;
    this.stopped = false;
    this.terminalInput = new input.TerminalInput();
    this.abortController = null;
    this.aborting = false;
    this.pendingConfirm = null;
    // Live suggestion state for @path and /command completions, recomputed by
    // refreshSuggestions() after every input mutation. Null when no popup is
    // shown. Otherwise: { kind: "path"|"slash", items, selected, start, end,
    // ... } where items is the filtered list and start/end are the token
    // bounds in the editor buffer that accepting a suggestion replaces.
    this.suggestion = null;
    this.now = opts.now ?? Date.now;
    this.activityStartedAt = null;
    this.lastTurnDurationMs = [...this.blocks].reverse().find((block) => block.kind === "timing")?.durationMs ?? null;
    this.lastClockTick = -1;
    // The tool currently running (undefined when none), for the footer's
    // active-tool line — separate from the turn-level spinner timer.
    this.activeTool = null;
    this.activeToolStartedAt = null;
    // Last known request in the active turn.
    this.turnUsage = null;
    // Editor row count from the last rendered frame, used by scrolling
    // helpers between frames (the layout pass computes the exact value).
    this.editorHeight = 1;
    // A per-block cache re-wraps only the mutated tail,
    // and the assembled lines are memoized until a block changes or the width
    // changes. All block mutations bump this._renderStamp.
    this._renderStamp = 0;
    this._lines = null;
    this._linesWidth = -1;
    this._linesStamp = -1;
    this._linesThemeRevision = -1;
  }

  transcriptLines() {
    if (this._lines && this._linesWidth === this.width && this._linesStamp === this._renderStamp && this._linesThemeRevision === themeRevision) {
      return this._lines;
    }
    const { lines, starts, hasToolPairs } = layoutTranscript(this.blocks, this.width, this.fullView);
    this.hasToolPairs = hasToolPairs;
    this.blockStarts = starts;
    this._lines = lines;
    this._linesWidth = this.width;
    this._linesStamp = this._renderStamp;
    this._linesThemeRevision = themeRevision;
    return lines;
  }

  setFullView(full) {
    if (full === this.fullView) return;
    this.transcriptLines();
    const starts = this.blockStarts;
    let anchor = this.scrollOffset == null ? -1 : starts.findLastIndex((row) => row <= this.scrollOffset);
    // The call and its result share a row when folded. Expand at the call.
    while (anchor > 0 && starts[anchor - 1] === starts[anchor]) anchor--;
    const offset = anchor < 0 ? 0 : this.scrollOffset - starts[anchor];
    this.fullView = full;
    this._renderStamp++;
    this.transcriptLines();
    if (anchor >= 0) {
      const start = this.blockStarts[anchor];
      const next = this.blockStarts[anchor + 1] ?? this._lines.length;
      const folded = start === this.blockStarts[anchor - 1] || start === next;
      this.scrollOffset = folded ? start : Math.min(start + offset, next - 1);
    }
    this.dirtyRendered = true;
  }

  maxScroll() {
    return Math.max(0, this.transcriptLines().length - this.transcriptHeight());
  }

  /** Rows available for the transcript after reserving header/separator/footer/editor. */
  transcriptHeight() {
    const editorRows = this.editorHeight ?? 1;
    return Math.max(1, this.height - 3 - editorRows - composerBottom(this, editorRows));
  }

  // ---- prompt editor (pure widget in src/tui/editor.mjs) ------------------

  /** Wrapped logical editor lines (see Editor.rows). */
  editorRows() {
    return this.editor.rows(this.width);
  }

  /** Absolute cursor -> { row, col } (see Editor.caretPos). */
  caretPos() {
    return this.editor.caretPos(this.width);
  }

  /** Visible editor view; also pins the caret row for cursor placement. */
  inputView() {
    return this.editor.view(this.width, this.height);
  }

  /** Shift+Enter: insert a newline, then refresh rendering + suggestions. */
  insertNewline() {
    this.editor.insertNewline();
    this.dirtyRendered = true;
    this.refreshSuggestions();
  }

  /** Move the caret one display row up/down in multiline input; false if none. */
  moveCaretVertical(dir) {
    const moved = this.editor.moveCaretVertical(dir, this.width);
    if (moved) {
      this.dirtyRendered = true;
      this.refreshSuggestions();
    }
    return moved;
  }

  /** Ctrl-K: delete from the caret to the end of the current logical line. */
  deleteToLineEnd() {
    this.editor.deleteToLineEnd();
    this.refreshSuggestions();
  }

  /** Ctrl-U: delete from the caret back to the start of the current logical line. */
  deleteToLineStart() {
    this.editor.deleteToLineStart();
    this.refreshSuggestions();
  }

  // ---- events from the agent ----------------------------------------------

  pushBlock(block) {
    if (this.transition && block.kind === "error") this.transition.error = block.text;
    this.blocks.push(block);
    this._renderStamp++;
    this.dirtyRendered = true;
  }

  append(kind, delta) {
    appendBlock(this.blocks, kind, delta);
    this._renderStamp++;
    this.dirtyRendered = true;
  }

  submit(options) { return submitTurn(this, options); }

  async runCommand(text) {
    this.editor.historyIndex = -1;
    const [name, ...args] = text.trim().split(/\s+/);
    const command = COMMANDS.find((c) => c.name === name);
    if (!command) {
      this.pushBlock({ kind: "error", text: `unknown command: ${name} (try /help)` });
    } else {
      const run = () => command.run(this, args, text.trim().slice(name.length).trim());
      if (command.changesSession) await this.changeSession(run);
      else await run();
    }
    this.dirtyRendered = true;
  }

  /** A command and the next input can arrive in one terminal read. Keep
   * typeahead separate until the destination owns its history and writer. */
  async changeSession(run) {
    if (this.transition) return;
    const transition = { text: "", error: null };
    this.transition = transition;
    try {
      await run();
    } finally {
      this.transition = null;
      const target = this.tabs?.active ?? this;
      const failure = transition.error && target === this ? transition.error : null;
      if (target.tabs) {
        target.tabs.awaitingPaint = true;
        target.tabs.typeahead = failure ? { recall: true, historyIndex: target.editor.history.length, failure } : null;
      }
      if (failure) target.tabError = "Switch failed · still in " + target.sessionName + " · " + failure;
      input.keepDraft(target, transition.text, { literal: true, failure });
      target.dirtyRendered = true;
    }
  }

  async withLocalTask(task) {
    this.mode = "working";
    this.activityStartedAt = this.now();
    this.lastClockTick = -1;
    this.dirtyRendered = true;
    try {
      await task();
    } catch (err) {
      this.pushBlock({ kind: "error", text: err.message });
    } finally {
      this.activityStartedAt = null;
      this.mode = "idle";
      this.dirtyRendered = true;
    }
  }

  applySession(next, summary, { carryUnsent = false } = {}) {
    const reloading = (next.sessionName === this.sessionName || (carryUnsent && this.unsent)) && next.cwd === this.cwd;
    if (!reloading && this.tabs && (this.verifyCommands.length || this.checkCommands.length)) {
      throw new Error(this.tabs.checkNotice(this) + " · use /open to keep this tab");
    }
    const retry = reloading ? this.unsent : null;
    this.unsent = null;
    this.sessionName = next.sessionName;
    this.conversation = next.conversation ?? new Conversation(
      { ...this.config, model: next.model ?? this.defaultModel }, next
    );
    this.liveCwd = null;
    this.checkCommands = reloading ? [...new Set([...(retry?.checks ?? []), ...this.checkCommands])] : [];
    this.verifyCommands = reloading ? [...new Set([...(retry?.verify ?? []), ...this.verifyCommands])] : [];
    this.blocks = [...(next.blocks ?? []), { kind: "result", ok: true, summary }];
    this._renderStamp++;
    this.turnUsage = null;
    this.lastTurnDurationMs = [...(next.blocks ?? [])].reverse().find((block) => block.kind === "timing")?.durationMs ?? null;
    this.editor.history = next.prompts ?? userPrompts(this.history);
    if (retry) this.editor.history.push(retry.text);
    this.editor.historyIndex = -1;
    this.editor.draft = null;
    this.editor.lastPaste = null;
    this.editor.buffer = this.steeringQueue.map((item) => item.text).join("\n") || retry?.text || this.conversation.rewindDraft || "";
    this.editor.cursor = this.editor.buffer.length;
    this.scrollOffset = null;
    this.suggestion = null;
    this.refreshGitStatus();
  }

  // ---- suggestions (@path + /command completions) --------------------------
  // The logic lives in src/tui/suggestions.mjs as pure functions; this
  // section wires them to the TUI's state.

  /** Recompute the live popup from the current buffer and caret. */
  refreshSuggestions() {
    this.suggestion = computeSuggestion({
      buffer: this.editor.buffer,
      readOnly: !!this.config.readOnlyRoot,
      cursor: this.editor.cursor,
      mode: this.mode,
      cwd: this.cwd,
      sessions: this.sessionNames,
      prev: this.suggestion,
    });
  }

  /** Re-fetch the saved-session name list (used by session command completion). */
  async refreshSessionNames() {
    try {
      this.sessionNames = await this.listSessionNames();
      this.dirtyRendered = true;
    } catch {
      // keep the last known list; completion degrades gracefully
    }
  }

  /** Move the highlighted row; false when no popup is open. */
  suggestionMove(dir) {
    const s = this.suggestion;
    if (!s) return false;
    s.selected = Math.max(0, Math.min(s.items.length - 1, s.selected + dir));
    this.dirtyRendered = true;
    return true;
  }

  /** Accept the highlighted suggestion into the editor. */
  acceptSuggestion(s = this.suggestion) {
    if (!s) return;
    const next = acceptSuggestion(s, this.editor.buffer, this.editor.cursor);
    this.editor.buffer = next.buffer;
    this.editor.cursor = next.cursor;
  }

  /**
   * Tab and @path completion. Recomputes the popup first so it also works
   * when the buffer was set directly, then accepts the highlighted item.
   */
  completePath() {
    if (this.mode !== "idle") return;
    this.refreshSuggestions();
    this.acceptSuggestion();
    this.refreshSuggestions();
  }

  // ---- frame building -----------------------------------------------------

  /** Pure footer/header fragments (see frames.mjs). */
  footer() { return footerText(this); }
  header() { return headerText(this); }

  /**
   * Assemble one full frame (see layout.mjs). Returns the terminal rows; the
   * layout pass also computes caret geometry for render().
   */
  buildFrame() {
    return buildFrame(this).rows;
  }

  // ---- raw input parsing --------------------------------------------------

  onData(chunk) { this.terminalInput.feed(this, chunk); }

  insertText(text) { return input.insertText(this, text); }

  /** A single y/n decision while a confirmation is pending. */
  confirmKey(text) { return input.confirmKey(this, text); }

  /**
   * Insert a bracketed-paste payload literally, bypassing the per-character
   * keybinding interpreter. Control bytes (TAB, Ctrl-A/K/U, ESC, …) become
   * text, and embedded newlines must never fire submit() — the payload lands in
   * one editor.insert() call.
   */
  pasteLiteral(text) { return input.pasteLiteral(this, text); }

  /**
   * The text of the submitted `user` block. A large paste renders as a marker
   * (the full prompt still reaches the model and persists in the session) but
   * only when it is exactly what is submitted — edits after the paste keep the
   * real text visible.
   */
  userPromptText(text, pasteMeta) { return input.userPromptText(text, pasteMeta); }

  backspace() {
    this.editor.backspace();
    this.refreshSuggestions();
  }

  deleteAtCursor() {
    this.editor.deleteAtCursor();
    this.refreshSuggestions();
  }

  redraw() {
    this.lastFrame = [];
    this.dirtyRendered = true;
    process.stdout.write(`${ESC}[2J${ESC}[H`);
  }

  runAction(action) { return input.runAction(this, action); }

  historyUp() {
    this.editor.historyUp();
    this.dirtyRendered = true;
    this.refreshSuggestions();
  }

  historyDown() {
    this.editor.historyDown();
    this.dirtyRendered = true;
    this.refreshSuggestions();
  }

  handleCtrlC() {
    if (this.mode === "idle") {
      if (!this.editor.buffer) return this.stop();
      this.editor.history.push(this.editor.buffer);
      this.editor.historyIndex = -1;
      this.editor.buffer = "";
      this.editor.cursor = 0;
      this.suggestion = null;
      this.tabError = "Draft cleared. Up to restore.";
      this.dirtyRendered = true;
      return;
    }
    // A local-command confirmation has no model turn or AbortController to
    // cancel. Treat Ctrl-C like "no" and leave the TUI usable; otherwise the
    // stale `aborting` flag would make the next Ctrl-C force-quit.
    if (this.pendingConfirm && !this.abortController) {
      this.resolveConfirm(false);
      return;
    }
    if (this.aborting) return this.stop(); // second press: force quit
    this.abortTurn();
  }

  abortTurn() {
    this.resolveConfirm(false);
    this.aborting = true;
    if (this.abortController) this.abortController.abort();
    this.mode = "aborting";
    this.dirtyRendered = true;
  }

  confirm(request) {
    return new Promise((resolve) => {
      const details = typeof request === "string"
        ? { command: request }
        : { ...request, command: request?.args?.command ?? request?.args?.path ?? request?.command ?? "approval required" };
      this.pendingConfirm = { ...details, resolve };
      this.mode = "confirm";
      // Keep the decision in the transcript: a distinct confirm block (see
      // blocks.mjs) so a high-risk action is auditable even when it came from a
      // local command (e.g. /delete) rather than the agent loop.
      const reason = details.reason ?? "approval required";
      const label = details.tool ?? (details.command ? "command" : "approval");
      const cwd = details.cwd ? ` in ${details.cwd}` : "";
      this.pushBlock({
        kind: "confirm",
        text: `${label}${cwd}: ${details.command ?? reason}` + (details.reason ? "\n" + reason : ""),
      });
      this.dirtyRendered = true;
    });
  }

  /**
   * Resolve an in-flight confirmation and return the mode that should resume.
   * While a confirm is pending the TUI is in `confirm` mode; the caller decides
   * whether to return to `working` (a model turn is mid-flight) or `idle` (a
   * local command like /delete).
   */
  resolveConfirm(ok) {
    if (!this.pendingConfirm) return;
    const { resolve } = this.pendingConfirm;
    this.pendingConfirm = null;
    this.mode = "working";
    this.dirtyRendered = true;
    resolve(ok);
  }

  // ---- startup / lifecycle (implementation in src/tui/lifecycle.mjs) -------

  start() {
    startTui(this);
  }

  stop() {
    const blocker = this.tabs?.exitBlocker();
    if (blocker) {
      this.tabError = blocker;
      this.dirtyRendered = true;
      return;
    }
    stopTui(this);
  }

  refreshGitStatus() {
    return refreshGitStatus(this);
  }

  render() {
    if (this.tabs && this.tabs.active !== this) return;
    if (!this.dirtyRendered) return;
    this.dirtyRendered = false;
    this.width = process.stdout.columns || 80;
    this.height = process.stdout.rows || 24;

    const { rows, editorHeight, inputCol, inputRow } = buildFrame(this);
    this.editorHeight = editorHeight;
    // Commit all changed rows and cursor movement in one terminal write.
    let patch = "";
    for (let r = 0; r < this.height; r++) {
      if (rows[r] !== this.lastFrame[r]) {
        patch += `${ESC}[${r + 1};1H${ESC}[2K${rows[r]}`;
      }
    }
    const caret = `${ESC}[${inputRow + 1};${inputCol + 1}H`;
    if (patch || caret !== this.lastCaret) {
      process.stdout.write(patch ? `${ESC}[?25l${patch}${caret}${ESC}[?25h` : caret);
    }
    this.lastFrame = rows;
    this.lastCaret = caret;
    this.tabs?.painted();
  }
}
