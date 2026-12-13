/**
 * Local slash commands for the TUI.
 *
 * `COMMANDS` drives the suggestion popup, `/help`, and idle command dispatch.
 * Active-run `/steer` goes through steering.mjs from the turn coordinator;
 * both paths share the same queue and cancellation handler.
 *
 * Handlers receive the controller instance as `tui` plus the
 * whitespace-split argument list, and report back through `tui.pushBlock`
 * (assistant / result / error blocks). Long-running handlers wrap work in
 * `tui.withLocalTask` so the footer shows a live "working" phase.
 */
import { excludedPrompt, turnTotals } from "../agent/usage.mjs";
import { priceAttempt } from "../astra.mjs";
import { COMPACT_DEFAULTS } from "../compact.mjs";
import { prefix } from "../graphemes.mjs";
import { formatChars, formatDuration, formatTokens, toolLabel } from "../format.mjs";
import { contextUsage } from "./frames.mjs";
import { handleSteeringInput } from "./steering.mjs";
import { formatReportedTokens } from "../review.mjs";
import { openRewind } from "./rewind.mjs";
import { reviewCommands } from "./review.mjs";
import { tabCommands } from "./tabs.mjs";
import { setTheme } from "../theme.mjs";

function checkCommand(required) {
  const name = required ? "/verify" : "/check";
  return {
    name, args: "<command|list|clear>", requiresShell: true,
    description: required ? "ask for an exact check and evaluate it on the next turn"
      : "observe an exact shell command on the next turn",
    run(tui, args, raw = args.join(" ")) {
      if (tui.config.readOnlyRoot) {
        tui.pushBlock({ kind: "error", text: "read-only mode cannot run shell checks" });
        return;
      }
      const commands = required ? tui.verifyCommands : tui.checkCommands;
      if (raw === "list") {
        tui.pushBlock({ kind: "assistant", text: commands.length
          ? commands.map((command) => `- ${command}`).join("\n") : "No checks designated." });
      } else if (raw === "clear") {
        commands.length = 0;
        tui.pushBlock({ kind: "result", ok: true, summary: `${name} checks cleared` });
      } else if (raw) {
        if (!commands.includes(raw)) commands.push(raw);
        tui.pushBlock({ kind: "result", ok: true, summary: `${required ? "required" : "optional"} check registered for next turn: ${raw}` });
      } else {
        tui.pushBlock({ kind: "error", text: `usage: ${name} <exact shell command>, ${name} list, or ${name} clear` });
      }
    },
  };
}

/** The keyboard reference shown by /keys and at the bottom of /help. */
export const KEY_HELP = `## Keyboard shortcuts

### Edit the prompt

- Left / Right — move the cursor
- Ctrl-A / Ctrl-E — move to the start / end
- Backspace / Delete — delete before / under the cursor
- Ctrl-U / Ctrl-K — delete to the start / end
- Ctrl-W — delete the previous word
- Up / Down — select a suggestion, move by row or recall a prompt at the edge
- Tab — accept the suggested @path, /command, or saved-session name
- Shift+Enter or Alt+Enter — insert a newline when supported by your terminal
- Enter — submit

### Control Argus

- Esc — abort the active turn
- Esc twice while idle — select an earlier prompt to edit. Files are unchanged.
- Ctrl-C — abort a turn, clear a draft or quit when empty and idle
- Ctrl-D — delete under the cursor, or quit when idle and the prompt is empty
- Ctrl-L — clear and redraw the screen
- Ctrl-T — ↑/↓ and Enter to switch, p for project history, s for saved, a for alerts, n for new, Esc to return
- Ctrl-O — expand or fold successful tool results

### Browse the transcript

- PgUp / PgDn or mouse wheel — scroll the transcript
- Home / End — jump to the top / bottom`;

export const COMMANDS = [
  {
    name: "/help",
    description: "show commands and keyboard shortcuts",
    run(tui) {
      tui.pushBlock({ kind: "assistant", text: HELP_TEXT });
    },
  },
  {
    name: "/keys",
    description: "show keyboard shortcuts",
    run(tui) {
      tui.pushBlock({ kind: "assistant", text: KEY_HELP });
    },
  },
  {
    name: "/status",
    description: "show the active session, model, cwd, context, and limits",
    run(tui) {
      const turns = tui.blocks.filter((block) => block.kind === "timing").length;
      const { tokens: ctx, budget: ctxBudget, label: ctxRatio } = contextUsage(tui);
      const timing = tui.blocks.findLast((block) => block.kind === "timing");
      const reported = formatReportedTokens(turnTotals(timing));
      const last = tui.conversation.lastTurn?.requestUsage?.attempts?.findLast((a) => a?.usage?.prompt_tokens != null);
      const price = ctx != null && last?.usage.prompt_tokens === ctx ? priceAttempt(last) : null;
      const rate = price ? " · Astra Standard " + (price.longContext ? "long" : "short") + " rate" : "";
      const requestLabel = excludedPrompt(timing) ? "rejected, previous request" : "last request";
      tui.pushBlock({
        kind: "assistant",
        text:
          `## Status\n\n- Session: \`${tui.sessionName ?? "none"}\`\n` +
          `- Model: \`${tui.config.model}\`\n- Cwd: \`${tui.cwd}\`\n` +
          `- Protocol: ${tui.config.apiStyle ?? "chat"} · Effort: ${tui.config.reasoningEffort ?? "default"}\n` +
          `- Next turn: ${tui.verifyCommands.length} required checks, ${tui.checkCommands.length} optional\n` +
          (tui.config.readOnlyRoot ? `- Read-only root: \`${tui.config.readOnlyRoot}\`\n` : "") +
          `- Last turn: ${tui.lastTurnDurationMs == null ? "none yet" : formatDuration(tui.lastTurnDurationMs)}` +
          `${formatTokens(tui.lastTurnUsage) ? ` (${requestLabel} ${formatTokens(tui.lastTurnUsage)})` : ""}\n` +
          (reported == null ? "" : `- Reported tokens (last turn, across requests): ${reported}\n`) +
          `- Context: ${ctx == null ? "—" : ctx.toLocaleString("en-US")} / ${ctxBudget.toLocaleString("en-US")} tokens${ctx == null ? "" : ` (${ctxRatio})`}${rate}\n` +
          `- ↑ input includes ≡ cache reads and ✚ writes. ↓ output includes ✶ reasoning. See /usage.\n` +
          `- Request limit: ${(tui.config.maxRequestChars ?? COMPACT_DEFAULTS.compactAtChars).toLocaleString()} chars\n` +
          `- Turns: ${turns}\n` +
          `- Limits: ${tui.config.maxSteps ?? 100} model steps, ${tui.config.maxRetries ?? 2} retries, ` +
          `${tui.config.requestTimeoutMs ?? 600_000}ms/request, ` +
          `${(tui.config.maxToolResultChars ?? 50_000).toLocaleString()} chars/tool result, ` +
          `${(tui.config.maxTurnToolResultChars ?? 400_000).toLocaleString()} chars/turn`,
      });
    },
  },
  {
    name: "/resolve",
    args: "<retry|abandon>",
    description: "record how to handle an uncertain tool attempt after a crash",
    async run(tui, args) {
      if (args.length !== 1 || !["retry", "abandon"].includes(args[0])) {
        tui.pushBlock({ kind: "error", text: "usage: /resolve <retry|abandon>" });
        return;
      }
      await tui.withLocalTask(async () => {
        const runId = await tui.conversation.resolve(args[0]);
        tui.pushBlock({ kind: "result", ok: true, summary: `recorded ${args[0]} for run ${runId}; use /continue to proceed` });
      });
    },
  },
  {
    name: "/steer",
    args: "<text|list|cancel ID>",
    description: "queue a correction during a run; inspect or cancel queued corrections",
    async run(tui, args) {
      await handleSteeringInput(tui, args.join(" "), false);
    },
  },
  checkCommand(false),
  checkCommand(true),
  {
    name: "/continue",
    description: "resume unfinished work or retry unmet verification",
    async run(tui, args) {
      if (args.length) {
        tui.pushBlock({ kind: "error", text: "/continue does not take arguments" });
        return;
      }
      const target = tui.conversation.continuation;
      if (!target?.runId) {
        tui.pushBlock({ kind: "error", text: "no unfinished run to continue" });
        return;
      }
      if (target.uncertainCalls?.length && !target.resolution) {
        tui.pushBlock({ kind: "error", text: `run ${target.runId} has uncertain tool effects; inspect them, then use /resolve retry or /resolve abandon` });
        return;
      }
      await tui.submit({ continueRun: true });
    },
  },
  {
    name: "/show",
    args: "<n>",
    description: "print transcript block n in full (tool results and read previews)",
    run(tui, args) {
      if (args.length !== 1) {
        tui.pushBlock({ kind: "error", text: "usage: /show <n> — print transcript block n in full" });
        return;
      }
      const n = Number(args[0]);
      if (!Number.isInteger(n) || n < 1) {
        tui.pushBlock({ kind: "error", text: "usage: /show <n> — n must be a whole number (1 = first block)" });
        return;
      }
      const block = tui.blocks[n - 1];
      if (!block) {
        const count = tui.blocks.length;
        tui.pushBlock({ kind: "error", text: `no block ${n}: the transcript has ${count} block${count === 1 ? "" : "s"}` });
        return;
      }
      tui.pushBlock({ kind: "assistant", text: formatBlock(tui, n, block) });
    },
  },
  {
    name: "/model",
    args: "<name>",
    description: "show or switch the model (e.g. /model gpt-6.3-astra)",
    async run(tui, args) {
      if (args.length === 0) {
        tui.pushBlock({
          kind: "assistant",
          text:
            `## Model\n\nCurrent model: \`${tui.config.model}\`\n` +
            `Use \`/model <name>\` to switch. The override is saved with this session ` +
            `and restored on resume; \`/new\` resets to \`${tui.defaultModel}\`.`,
        });
      } else if (args.length > 1) {
        tui.pushBlock({ kind: "error", text: "usage: /model <name>" });
      } else {
        const model = args[0].trim();
        if (!model) {
          tui.pushBlock({ kind: "error", text: "usage: /model <name>" });
        } else if (model === tui.config.model) {
          tui.pushBlock({ kind: "result", ok: true, summary: `model is already ${model}` });
        } else {
          await tui.withLocalTask(async () => {
            await tui.conversation.setModel(model);
            tui.pushBlock({ kind: "result", ok: true, summary: `model switched to ${model}` });
          });
        }
      }
    },
  },
  {
    name: "/sessions", changesSession: true,
    description: "browse saved conversations",
    async run(tui, args) {
      if (args.length) {
        tui.pushBlock({ kind: "error", text: "/sessions does not take arguments" });
      } else if (tui.tabs) {
        tui.tabs.picker(true);
      } else if (!tui.listSessions) {
        tui.pushBlock({ kind: "error", text: "session listing is unavailable in this frontend" });
      } else {
        await tui.withLocalTask(async () => {
          const sessions = await tui.listSessions();
          const lines = sessions.map((item) => {
            const active = item.name === tui.sessionName ? "→" : "-";
            if (item.error) return `${active} \`${item.name}\` — unavailable: ${item.error}`;
            const date = new Date(item.mtime).toLocaleString();
            const project = item.cwd ? " · " + item.cwd : "";
            const size = item.size != null ? ` · ${formatChars(item.size)}B` : "";
            const prompt = item.lastPrompt
              ? ` — ${prefix(item.lastPrompt.replace(/`/g, "'"), 80)}${item.lastPrompt.length > 80 ? "…" : ""}`
              : "";
            return `${active} \`${item.name}\` — ${item.turns} turn${item.turns === 1 ? "" : "s"}, ${date}${project}${size}${prompt}`;
          });
          tui.pushBlock({
            kind: "assistant",
            text: `## Recent sessions\n\n${lines.length ? lines.join("\n") : "No saved sessions yet."}\n\nUse \`/resume <name>\` to switch.`,
          });
        });
      }
    },
  },
  {
    name: "/delete",
    args: "<name>",
    description: "permanently delete a saved, inactive session",
    async run(tui, args) {
      if (args.length !== 1) {
        tui.pushBlock({ kind: "error", text: "usage: /delete <name>" });
      } else if (!tui.deleteSession) {
        tui.pushBlock({ kind: "error", text: "session deletion is unavailable in this frontend" });
      } else if (tui.tabs?.find(args[0]) && args[0] !== tui.sessionName) {
        tui.pushBlock({ kind: "error", text: "Close the other tab before deleting its session." });
      } else if (args[0] === tui.sessionName) {
        tui.pushBlock({ kind: "error", text: `cannot delete the active session: ${tui.sessionName}` });
      } else {
        await tui.withLocalTask(async () => {
          const target = args[0];
          if (await tui.tabs?.matching(target)) throw new Error("Close that tab before deleting its session.");
          const expected = await tui.deletionStamp?.(target);
          const approved = await tui.confirm({
            tool: "session delete",
            args: { command: target },
            risk: "destructive",
            reason: `permanently deletes saved session ${target}; this cannot be undone`,
          });
          if (!approved) {
            tui.pushBlock({ kind: "result", ok: false, summary: `session deletion cancelled: ${target}` });
            return;
          }
          if (tui.tabs?.find(target)) throw new Error("Session opened in another tab. Deletion cancelled.");
          const deleted = await tui.deleteSession(target, tui.sessionName, expected);
          await tui.refreshSessionNames();
          tui.pushBlock({ kind: "result", ok: true, summary: `deleted session ${deleted}; it cannot be recovered` });
        });
      }
    },
  },
  {
    name: "/resume", changesSession: true,
    args: "[name]",
    description: "pick a conversation or reload a name",
    async run(tui, args) {
      if (!args.length && tui.tabs) return tui.tabs.picker(true);
      if (args.length !== 1) {
        tui.pushBlock({ kind: "error", text: "usage: /resume <name>" });
      } else if (!tui.resumeSession) {
        tui.pushBlock({ kind: "error", text: "session switching is unavailable in this frontend" });
      } else {
        await tui.withLocalTask(async () => {
          const open = await tui.tabs?.matching(args[0]);
          if (open && open !== tui) {
            if (tui.config.readOnlyRoot && !open.config.readOnlyRoot) {
              throw new Error("This tab allows changes. Use Ctrl+T to switch explicitly.");
            }
            return tui.tabs.focus(open);
          }
          const next = await tui.resumeSession(args[0]);
          if (tui.unsent && (next.sessionName !== tui.sessionName || next.cwd !== tui.cwd)) {
            throw new Error("Unsent draft belongs to " + tui.cwd + ". Use /open to keep it separate.");
          }
          tui.applySession(next, `resumed session ${next.sessionName}`);
          tui.refreshSessionNames();
        });
      }
    },
  },
  {
    name: "/name",
    args: "<name>",
    description: "rename the current session",
    async run(tui, args) {
      if (!args.length) {
        tui.pushBlock({ kind: "error", text: "usage: /name <name> — rename the current session" });
      } else if (!tui.renameSession) {
        tui.pushBlock({ kind: "error", text: "session renaming is unavailable in this frontend" });
      } else if (!tui.sessionName) {
        tui.pushBlock({ kind: "error", text: "no active session to rename" });
      } else {
        // Join the whitespace-split words (like /new) so a multi-word name is
        // rejected as an invalid name with the reason, not as a usage mistake.
        const nextName = args.join(" ").trim();
        if (nextName !== tui.sessionName && tui.tabs?.find(nextName)) {
          tui.pushBlock({ kind: "error", text: "That name is in use in another tab." });
        } else if (nextName === tui.sessionName) {
          tui.pushBlock({ kind: "result", ok: true, summary: `already named ${tui.sessionName}` });
        } else {
          await tui.withLocalTask(async () => {
            const safe = await tui.renameSession(tui.sessionName, nextName, tui.session);
            // Defensive repoint for frontends whose renameSession ignores the
            // handle argument; idempotent when the store already repointed it.
            if (tui.session && typeof tui.session.renameTo === "function") tui.session.renameTo(safe);
            tui.sessionName = safe;
            tui.pushBlock({ kind: "result", ok: true, summary: `session renamed to ${safe}` });
            tui.refreshSessionNames();
          });
        }
      }
    },
  },
  {
    name: "/new", changesSession: true,
    args: "[<name>]",
    description: "start a fresh session (optionally named)",
    async run(tui, args) {
      if (!tui.newSession) {
        tui.pushBlock({ kind: "error", text: "starting a new session is unavailable in this frontend" });
        return;
      }
      const name = args.length ? args.join(" ") : undefined;
      try {
        if (name && tui.tabs?.find(name)) throw new Error("This session is open. Use Ctrl+T.");
        const next = await tui.newSession(name, tui.cwd);
        tui.applySession({ ...next, blocks: [], history: [] }, `started session ${next.sessionName}`, { carryUnsent: true });
        tui.refreshSessionNames();
      } catch (err) {
        tui.pushBlock({ kind: "error", text: err.message });
      }
    },
  },
  ...tabCommands,
  {
    name: "/rewind",
    description: "return to an earlier prompt without changing files (Esc twice)",
    run(tui) { openRewind(tui); },
  },
  ...reviewCommands,
  {
    name: "/view",
    args: "[compact|full]",
    description: "toggle tool details (Ctrl-O)",
    run(tui, args) {
      if (args.length > 1 || (args.length && !["compact", "full"].includes(args[0]))) {
        tui.pushBlock({ kind: "error", text: "usage: /view [compact|full]" });
        return;
      }
      tui.setFullView(args.length ? args[0] === "full" : !tui.fullView);
    },
  },
  {
    name: "/theme",
    args: "[auto|dark|light|mono]",
    description: "select a terminal palette",
    run(tui, args) {
      if (!args.length) {
        tui.pushBlock({ kind: "local", text: `Theme: ${tui.themeMode}\n/theme auto | dark | light | mono` });
        return;
      }
      if (args.length !== 1 || !["auto", "dark", "light", "mono"].includes(args[0])) {
        tui.pushBlock({ kind: "error", text: "usage: /theme [auto|dark|light|mono]" });
        return;
      }
      tui.themeMode = args[0];
      for (const tab of tui.tabs?.items ?? []) tab.themeMode = tui.themeMode;
      setTheme(tui.themeMode === "auto" ? tui.background : tui.themeMode);
    },
  },
  {
    name: "/exit",
    description: "quit Argus",
    run(tui) {
      tui.stop();
    },
  },
  {
    name: "/quit",
    description: "quit Argus (same as /exit)",
    run(tui) {
      tui.stop();
    },
  },
];

/**
 * Render one transcript block in full for /show. Older saved blocks may carry
 * raw `args` instead of a `label`; both are handled,
 * and when the block links to a stored tool message (`block.id`), that full
 * result is included too — it lives in the session record whether the turn is
 * live or resumed.
 */
function formatBlock(tui, n, block) {
  const title = (t) => `## Block ${n} — ${t}\n\n`;
  switch (block.kind) {
    case "user":
    case "thinking":
    case "assistant":
      return title(block.kind) + block.text;
    case "confirm":
      return title("confirmation") + block.text;
    case "error":
      return title("error") + block.text;
    case "timing":
      return title("timing") + block.summary;
    case "tool": {
      const label = block.label ?? toolLabel(block.name ?? "", block.args ?? {});
      let out = title("tool call") + `- **call**: ${label}`;
      if (block.args) out += `\n- **arguments:**\n\n\`\`\`json\n${JSON.stringify(block.args, null, 2)}\n\`\`\``;
      return out + storedResult(tui, block.id);
    }
    case "result": {
      const status = block.ok ? "ok" : "failed";
      const timing = block.durationMs == null ? "" : ` · ${formatDuration(block.durationMs)}`;
      let out = title("tool result") + `- **${status}**: ${block.summary}${timing}`;
      if (block.detail) out += `\n\n### Preview\n\n${block.detail}`;
      return out + storedResult(tui, block.id);
    }
    default:
      return title(block.kind) + JSON.stringify(block, null, 2);
  }
}

/** The full stored tool message a block links to, when one was recorded. */
function storedResult(tui, id) {
  if (!id) return "";
  const message = tui.history.find((m) => m.role === "tool" && m.tool_call_id === id);
  if (!message) return "";
  return `\n\n### Stored result (from the session record)\n\n\`\`\`json\n${message.content}\n\`\`\``;
}

/** Name/args/description metadata for the suggestion popup and /help. */
export const SLASH_COMMANDS = COMMANDS.map(({ name, args, description, requiresShell }) =>
  ({ name, args, description, requiresShell }));

export const COMMAND_HELP = `## Local commands

${SLASH_COMMANDS.map((c) => `- ${c.name}${c.args ? ` ${c.args}` : ""} — ${c.description}`).join("\n")}`;

export const HELP_TEXT = `${COMMAND_HELP}\n\n${KEY_HELP}`;
