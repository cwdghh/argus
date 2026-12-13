/** One terminal, independent conversations. Only the focused tab receives keys. */
import { realpath, stat } from "node:fs/promises";
import { resolve } from "node:path";
import { homedir } from "node:os";
import { nameError, newSessionName, sameSession } from "../session/index.mjs";
import { SessionPicker } from "./session-picker.mjs";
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
  constructor(initial, load, catalog) {
    this.items = [initial];
    this.active = initial;
    this.input = initial.terminalInput;
    this.load = load;
    this.catalog = catalog;
    this.menu = null;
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
    this.menu = null;
    this.active = tab;
    this.awaitingPaint = true;
    this.typeahead = null;
    tab.unread = null;
    tab.lastFrame = [];
    tab.dirtyRendered = true;
    tab.refreshGitStatus();
    tab.refreshSessionNames();
  }

  async open(source, name = newSessionName(), path = "", inspect = false, saved = null) {
    if (this.loading || this.active !== source) return;
    const error = nameError(name);
    if (error) throw new Error(error);
    this.loading = true;
    try {
      const target = await targetDirectory(source, path);
      let tab = await this.matching(name);
      if (!tab) {
        const root = source.config.readOnlyRoot ?? (inspect ? target ?? source.cwd : undefined);
        tab = await this.load(name, target, source.cwd, root, !!saved);
        if (saved?.cwd && !root && tab.cwd !== saved.cwd) {
          throw new Error("The saved project changed. Reopen the picker to check its folder.");
        }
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

  get selected() {
    return this.menu?.index ?? null;
  }

  picker(preferSaved = false, projectOnly = false) {
    if (this.loading) return;
    this.menu = new SessionPicker(this, preferSaved, projectOnly);
    this.active.dirtyRendered = true;
  }

  key(key) {
    const menu = this.menu;
    if (!menu || this.loading) return;
    this.active.dirtyRendered = true;
    if (key === "escape" || key === "\x03") this.menu = null;
    else if (key === "\x14") this.focus(this.items[(this.items.indexOf(this.active) + 1) % this.items.length]);
    else if (/^[1-9]$/.test(key) && Number(key) <= this.items.length) this.focus(this.items[Number(key) - 1]);
    else if (key === "p" && this.catalog && !this.active.config.readOnlyRoot) this.picker(true, !menu.root);
    else if (key === "a") {
      const tab = this.attention();
      if (tab) this.focus(tab);
    } else if (key === "n") {
      this.menu = null;
      void this.active.runCommand("/open");
    } else if (key === "\r" || key === "\n" || key === "enter") {
      if (menu.openTab) return this.focus(menu.openTab);
      if (!menu.pending && menu.otherWriter(menu.current)) {
        menu.waiting = menu.current;
        menu.nextRefresh = 0;
        return;
      }
      const source = this.active;
      this.menu = null;
      return source.changeSession(async () => {
        try {
          // Claim the input batch immediately, including while the catalog loads.
          await menu.ready;
          if (menu.error) throw new Error(menu.error);
          if (menu.openTab) return this.focus(menu.openTab);
          const row = menu.current;
          if (this.catalog.activitySnapshot) {
            const activity = await this.catalog.activitySnapshot();
            const state = await activity(row.sessionName);
            if (state !== "saved") {
              row.state = state;
              menu.waiting = row;
              this.menu = menu;
              return;
            }
          }
          await this.open(source, row.sessionName, "", false, row);
        } catch (error) {
          source.pushBlock({ kind: "error", text: error.message });
        }
      });
    } else menu.move(key);
  }

  /** Only repaint the foreground when a background status actually changes. */
  tick() {
    const now = this.active.now();
    if (this.menu) void this.menu.refreshActivity(now);
    const clock = this.selected == null ? "" : Math.floor(now / 1000);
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
    const running = this.items.filter((t) => t !== this.active && t.mode !== "idle").length;
    const alert = tab ? state + " #" + (this.items.indexOf(tab) + 1)
      : running ? running + " running" : "";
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
