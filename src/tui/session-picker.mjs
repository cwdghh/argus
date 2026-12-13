/** A picker lives for one visit. Late directory reads belong to that visit only. */
export class SessionPicker {
  constructor(tabs, preferSaved, projectOnly) {
    this.tabs = tabs;
    this.rows = [...tabs.items];
    this.openCount = this.rows.length;
    this.writers = new Map();
    this.nextRefresh = 0;
    this.index = (this.rows.indexOf(tabs.active) + 1) % this.openCount;
    this.root = tabs.active.config.readOnlyRoot ?? (projectOnly ? tabs.active.cwd : null);
    this.pending = !!tabs.catalog;
    this.queued = preferSaved && this.pending ? ["s"] : [];
    if (this.pending) this.ready = this.populate();
  }

  async populate() {
    try {
      const entries = await this.tabs.catalog.list(this.root);
      const open = new Set(this.rows.map((tab) => tab.sessionName));
      for (const { name, cwd, mtime, state } of entries) {
        if (open.has(name)) this.writers.set(name, state);
        else this.rows.push({ sessionName: name, saved: true, cwd, mtime, state });
      }
    } catch {
      this.error = "History unavailable";
    } finally {
      this.pending = false;
      for (const key of this.queued) this.move(key);
      this.queued = [];
      if (this.tabs.menu === this) {
        this.preview();
        this.tabs.active.dirtyRendered = true;
      }
    }
  }

  // A running task may finish in another terminal while the picker is open.
  // Refresh state only. Never move a user's cursor to a different session.
  async refreshActivity(now) {
    if (!this.tabs.catalog?.activitySnapshot || this.pending || this.refreshing || now < this.nextRefresh) return;
    this.nextRefresh = now + 2000;
    this.refreshing = true;
    try {
      const activity = await this.tabs.catalog.activitySnapshot();
      await Promise.all(this.rows.map(async (row) => {
        const state = await activity(row.sessionName);
        const prior = row.saved ? row.state : this.writers.get(row.sessionName);
        if (state !== prior && this.tabs.menu === this) {
          if (row.saved) row.state = state;
          else this.writers.set(row.sessionName, state);
          if (this.waiting === row && state === "saved") this.waiting = null;
          this.tabs.active.dirtyRendered = true;
        }
      }));
    } catch {
      // A transient catalog error must not dismiss the picker. Recheck on open.
    } finally {
      this.refreshing = false;
    }
  }

  otherWriter(row) {
    if (!row.saved && row.mode !== "idle") return null;
    const state = row.saved ? row.state : this.writers.get(row.sessionName);
    return state === "running" || state === "busy" ? state : null;
  }

  get current() {
    return this.rows[this.index];
  }

  get openTab() {
    if (!this.queued.length && !this.current.saved) return this.current;
  }

  preview() {
    const index = this.index;
    const row = this.rows[index];
    if (row.saved && row.cwd === undefined) {
      // Browsing names needs only file stats. Scan one selected project on demand.
      row.cwd = null;
      this.tabs.catalog.project(row.sessionName).then((cwd) => {
        row.cwd = cwd;
        if (this.tabs.menu === this && this.index === index) this.tabs.active.dirtyRendered = true;
      }).catch(() => { /* The actual open reports an unreadable project. */ });
    }
  }

  move(key) {
    this.waiting = null;
    const count = this.rows.length;
    const page = Math.max(1, this.tabs.active.height - 7);
    if (!["s", "up", "down", "\t", "home", "end", "pageup", "pagedown"].includes(key)) return;
    // Do not wrap around the open tabs before the saved rows arrive.
    const down = key === "down" || key === "\t";
    if (this.pending && (this.queued.length || key === "s" || key === "end" ||
        key === "pagedown" || (down && this.index === count - 1) || (key === "up" && !this.index))) {
      this.queued.push(key);
      return;
    }
    this.emptyHistory = key === "s" && count === this.openCount && !this.error;
    if (key === "s") this.index = count > this.openCount ? this.openCount : this.rows.indexOf(this.tabs.active);
    else if (key === "up") this.index = (this.index + count - 1) % count;
    else if (down) this.index = (this.index + 1) % count;
    else if (key === "home") this.index = 0;
    else if (key === "end") this.index = count - 1;
    else if (key === "pageup") this.index = Math.max(0, this.index - page);
    else if (key === "pagedown") this.index = Math.min(count - 1, this.index + page);
    if (!this.queued.length && this.tabs.menu === this) this.preview();
  }
}
