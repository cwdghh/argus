/** One terminal, independent conversations. Only the focused tab receives keys. */
import { realpath, stat } from "node:fs/promises";
import { resolve } from "node:path";
import { homedir } from "node:os";
import { nameError, newSessionName, sameSession } from "../session/index.mjs";
import { queuedChecks, tabStatus, tabFrame } from "./tab-frame.mjs";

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
    this.input = initial.terminalInput;
    this.load = load;
    this.selected = null;
    this.loading = false;
    initial.tabs = this;
  }

  // A frame is not an input boundary. Do not release held input while a
  // paste or an escape sequence that started during a switch is incomplete.
  painted() {
    if (this.input.pending) return;
    this.awaitingPaint = false;
    this.typeahead = null;
  }

  add(tab) {
    tab.tabs = this;
    tab.terminalInput = this.input;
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
    this.selected = null;
    this.active = tab;
    this.awaitingPaint = true;
    this.typeahead = null;
    tab.unread = null;
    tab.lastFrame = [];
    tab.dirtyRendered = true;
    tab.refreshGitStatus();
    tab.refreshSessionNames();
  }

  async open(source, name = newSessionName(), path = "", inspect = false) {
    if (this.loading || this.active !== source) return;
    const error = nameError(name);
    if (error) throw new Error(error);
    this.loading = true;
    try {
      const target = await targetDirectory(source, path);
      let tab = await this.matching(name);
      if (!tab) {
        const root = source.config.readOnlyRoot ?? (inspect ? target ?? source.cwd : undefined);
        tab = await this.load(name, target, source.cwd, root);
      }
      if ((inspect || source.config.readOnlyRoot) && !tab.config.readOnlyRoot) {
        throw new Error("This tab allows changes. Use Ctrl+T to switch or choose a different inspection name.");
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

  checkNotice(tab) {
    const count = queuedChecks(tab);
    const clear = [tab.verifyCommands.length && "/verify clear", tab.checkCommands.length && "/check clear"].filter(Boolean);
    return tab.sessionName + " · " + count + " queued · " + clear.join(" · ");
  }

  close(tab) {
    if (this.items.length === 1) throw new Error("Use /exit to leave the last tab.");
    if (queuedChecks(tab)) throw new Error(this.checkNotice(tab));
    if (tab.unsent) throw new Error("Reload the unsent draft first with /resume " + tab.sessionName);
    if (tab.mode !== "idle" || this.loading) throw new Error("Wait for this tab to finish or stop it with Esc.");
    const index = this.items.indexOf(tab);
    this.items.splice(index, 1);
    this.focus(this.items[Math.max(0, index - 1)]);
  }

  exitBlocker() {
    if (this.loading) return "Opening a tab. Try again shortly.";
    const queued = this.items.find((tab) => queuedChecks(tab));
    if (queued) return (queued === this.active ? "" : "Ctrl+T · ") + this.checkNotice(queued);
    const busy = this.items.find((t) => t.unsent || (t !== this.active && (t.mode !== "idle" || t.editor.buffer)));
    if (busy) return busy.unsent ? "Unsent draft. Switch to " + busy.sessionName + " and /resume " + busy.sessionName + " or /new <unused-name>"
      : "Tab " + busy.sessionName + " has work or a draft. Ctrl+T to switch, /close to close this tab.";
    return null;
  }

  attention() {
    const others = this.items.filter((tab) => tab !== this.active);
    return others.find((tab) => tab.pendingConfirm) ??
      others.find((tab) => tab.recoveryRequired || ["failed", "unverified", "limited", "interrupted"].includes(tab.unread)) ??
      others.find((tab) => tab.unread);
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
    else if (key === "a") {
      const tab = this.attention();
      if (tab) this.focus(tab);
    }
    else if (key === "n") {
      this.selected = null;
      void this.active.runCommand("/open");
    }
    this.active.dirtyRendered = true;
  }

  /** Only repaint the foreground when a background status actually changes. */
  tick() {
    const clock = this.selected == null ? "" : Math.floor(this.active.now() / 1000);
    const signature = clock + this.items.map((t) => tabStatus(t) + ":" + t.sessionName).join("|");
    if (signature !== this.signature) this.active.dirtyRendered = true;
    this.signature = signature;
  }

  badge(compact = false) {
    const count = this.items.length;
    const prefix = count > 1 ? (this.items.indexOf(this.active) + 1) + "/" + count + " " : "";
    const tab = this.attention();
    if (compact) return tab ? "!#" + (this.items.indexOf(tab) + 1) + " Ctrl+T" : prefix + "Ctrl+T";
    const state = tab?.pendingConfirm ? "approval"
      : tab?.recoveryRequired || ["failed", "unverified"].includes(tab?.unread) ? "error" : "updated";
    const alert = tab ? state + " #" + (this.items.indexOf(tab) + 1)
      : this.items.some((t) => t !== this.active && t.mode !== "idle") ? "running" : "";
    return prefix + (alert ? alert + " " : "") + "Ctrl+T";
  }

  frame(width, height) {
    return tabFrame(this, width, height);
  }
}

export const tabCommands = [
  ...["/open", "/inspect"].map((name) => ({
    name, changesSession: true, args: "[name] [folder]",
    description: name === "/inspect" ? "open a read-only project tab" : "open a separate conversation or project",
    async run(tui, args, raw) {
      const path = raw.slice(args[0]?.length ?? 0).trim();
      await tui.tabs.open(tui, args[0], path, name === "/inspect");
    },
  })),
  { name: "/tabs", changesSession: true, description: "switch conversations (Ctrl+T)", run: (tui) => tui.tabs.picker() },
  { name: "/close", changesSession: true, description: "close this idle tab without deleting its session", run: (tui) => tui.tabs.close(tui) },
].map((command) => ({
  ...command,
  async run(tui, ...args) {
    try {
      if (!tui.tabs) throw new Error("Tabs are available in the interactive CLI.");
      await command.run(tui, ...args);
    } catch (error) {
      tui.pushBlock({ kind: "error", text: error.message });
    }
  },
}));
