/** One terminal, independent conversations. Only the focused tab receives keys. */
import { realpath, stat } from "node:fs/promises";
import { resolve } from "node:path";
import { homedir } from "node:os";
import { nameError, newSessionName, sameSession } from "../session/index.mjs";
import { theme } from "../theme.mjs";
import { dispWidth, styleText, truncateEnd, truncateMiddle } from "./renderers.mjs";

function status(tab) {
  if (tab.pendingConfirm) return "approve?";
  if (tab.mode !== "idle") return tab.mode;
  if (tab.recoveryRequired) return "recover";
  if (tab.editor.buffer) return "draft";
  if (tab.unread) return tab.unread;
  return "idle";
}

async function targetDirectory(source, path) {
  if (!path) return null;
  if (path.startsWith('"') && path.endsWith('"')) path = path.slice(1, -1);
  if (path === "~" || path.startsWith("~/")) path = homedir() + path.slice(1);
  const target = await realpath(resolve(source.cwd, path));
  if (!(await stat(target)).isDirectory()) throw new Error("Choose a project directory.");
  if (source.config.readOnlyRoot && target !== source.config.readOnlyRoot) {
    throw new Error("Read-only tabs stay in the launch project.");
  }
  return target;
}

export class TerminalTabs {
  constructor(initial, load) {
    this.items = [initial];
    this.active = initial;
    this.load = load;
    this.selected = null;
    this.loading = false;
    initial.tabs = this;
  }

  add(tab) {
    tab.tabs = this;
    tab.themeMode = this.active.themeMode;
    tab.background = this.active.background;
    tab.fullView = this.active.fullView;
    this.items.push(tab);
  }

  find(name) {
    return this.items.find((tab) => tab.sessionName === name);
  }

  async matching(name) {
    const exact = this.find(name);
    if (exact) return exact;
    for (const tab of this.items) if (await sameSession(tab.sessionName, name)) return tab;
    return null;
  }

  focus(tab) {
    this.active.clearEscTimeout();
    this.selected = null;
    this.active = tab;
    this.awaitingPaint = true;
    tab.unread = null;
    tab.lastFrame = [];
    tab.dirtyRendered = true;
    tab.refreshGitStatus();
    tab.refreshSessionNames();
  }

  async open(source, name = newSessionName(), path = "") {
    if (this.loading || this.active !== source) return;
    const error = nameError(name);
    if (error) throw new Error(error);
    this.loading = true;
    try {
      const target = await targetDirectory(source, path);
      let tab = await this.matching(name);
      if (!tab) {
        tab = await this.load(name, target, source.cwd);
      }
      if (target && tab.cwd !== target) {
        throw new Error("Session " + name + " belongs to " + tab.cwd + ". Choose a different name.");
      }
      if (!this.items.includes(tab)) this.add(tab);
      this.focus(tab);
    } finally {
      this.loading = false;
    }
  }

  close(tab) {
    if (this.items.length === 1) throw new Error("Use /exit to leave the last tab.");
    if (tab.mode !== "idle" || this.loading) throw new Error("Wait for this tab to finish or stop it with Esc.");
    const index = this.items.indexOf(tab);
    this.items.splice(index, 1);
    this.focus(this.items[Math.max(0, index - 1)]);
  }

  exitBlocker() {
    if (this.loading) return "Opening a tab. Try again shortly.";
    const busy = this.items.find((t) => t !== this.active && (t.mode !== "idle" || t.editor.buffer));
    if (busy) return "Tab " + busy.sessionName + " has work or a draft. Ctrl+T to switch, /close to close this tab.";
    return null;
  }

  picker() {
    if (this.loading) return;
    this.selected = (this.items.indexOf(this.active) + 1) % this.items.length;
    this.active.dirtyRendered = true;
  }

  key(key) {
    if (this.loading) return;
    const count = this.items.length;
    if (key === "escape" || key === "\x03") this.selected = null;
    else if (key === "up") this.selected = (this.selected + count - 1) % count;
    else if (key === "down" || key === "\t") this.selected = (this.selected + 1) % count;
    else if (key === "\r" || key === "\n" || key === "\x14") this.focus(this.items[this.selected]);
    else if (/^[1-9]$/.test(key) && Number(key) <= count) this.focus(this.items[Number(key) - 1]);
    else if (key === "n") {
      this.selected = null;
      void this.active.runCommand("/open");
    }
    this.active.dirtyRendered = true;
  }

  /** Only repaint the foreground when a background status actually changes. */
  tick() {
    const signature = this.items.map((t) => status(t) + ":" + t.sessionName).join("|");
    if (signature !== this.signature) this.active.dirtyRendered = true;
    this.signature = signature;
  }

  badge() {
    const count = this.items.length;
    const prefix = count > 1 ? (this.items.indexOf(this.active) + 1) + "/" + count + " " : "";
    const others = this.items.filter((t) => t !== this.active);
    const alert = others.some((t) => t.pendingConfirm) ? "approval"
      : others.some((t) => t.recoveryRequired || t.unread === "failed") ? "error"
      : others.some((t) => t.unread) ? "updated"
      : others.some((t) => t.mode !== "idle") ? "running" : "";
    return prefix + (alert ? alert + " " : "") + "Ctrl+T";
  }

  frame(width, height) {
    const rows = new Array(height).fill("");
    const label = (text, fg) => styleText(truncateEnd(text, width), { fg, bold: true });
    rows[0] = label("◉ Conversations  ·  " + this.items.length + " open", theme.accent);
    const count = Math.max(1, height - 3);
    const start = Math.max(0, Math.min(this.selected - Math.floor(count / 2), this.items.length - count));
    for (let i = start; i < Math.min(this.items.length, start + count); i++) {
      const tab = this.items[i];
      const selected = i === this.selected;
      const prefix = (selected ? "▸ " : "  ") + (i + 1) + (tab === this.active ? "* " : "  ");
      const phase = status(tab);
      const free = Math.max(0, width - dispWidth(prefix + phase) - 2);
      const name = truncateMiddle(tab.sessionName, width >= 40 ? Math.floor(free / 2) : free);
      const where = truncateMiddle(tab.cwd, free - dispWidth(name) - 2);
      const text = prefix + name + (where ? "  " + where : "");
      const gap = " ".repeat(Math.max(1, width - dispWidth(text + phase)));
      const fg = tab.pendingConfirm || tab.recoveryRequired ? theme.warning : selected ? theme.accent : theme.text;
      if (height > 1) rows[1 + i - start] = styleText(truncateEnd(text + gap + phase, width),
        { fg, bold: selected, bg: selected ? theme.highlight : null });
    }
    if (height > 3) rows[height - 2] = label(truncateMiddle(this.items[this.selected].cwd, width), theme.dim);
    if (height > 2) rows[height - 1] = label("↑↓ Enter switch · n new · Esc back · /open <name> [folder]", theme.accent);
    return { rows, editorHeight: 1, inputRow: Math.min(height - 1, this.selected - start + 1), inputCol: 0 };
  }
}

export const tabCommands = [
  {
    name: "/open", args: "[name] [folder]", description: "open a separate conversation or project",
    async run(tui, args, raw) {
      const path = raw.slice(args[0]?.length ?? 0).trim();
      await tui.tabs.open(tui, args[0], path);
    },
  },
  { name: "/tabs", description: "switch conversations (Ctrl+T)", run: (tui) => tui.tabs.picker() },
  { name: "/close", description: "close this idle tab without deleting its session", run: (tui) => tui.tabs.close(tui) },
].map((command) => ({
  ...command,
  async run(tui, ...args) {
    try {
      if (!tui.tabs) throw new Error("Tabs are available in the interactive CLI.");
      await command.run(tui, ...args);
    } catch (error) {
      tui.tabError = error.message;
      tui.dirtyRendered = true;
    }
  },
}));
