/** Local history commands. No chat messages or model requests. */
import { formatUsage } from "../usage-report.mjs";
import { readUsage, currentReview, formatTrail, readReview, readTrail } from "../history.mjs";
import { formatReview, turnReview } from "../review.mjs";
import { workspaceDiff } from "./git.mjs";

function show(tui, text, warnings = []) {
  for (const warning of warnings) tui.pushBlock({ kind: "error", text: warning });
  tui.pushBlock({ kind: "local", text });
}

export const reviewCommands = [
  {
    name: "/review",
    args: "[turn] [now]",
    description: "review a turn, optionally compare its checks with the current project",
    async run(tui, args) {
      const now = args.at(-1) === "now";
      const rest = now ? args.slice(0, -1) : args;
      const number = rest.length ? Number(rest[0]) : null;
      if (rest.length && (rest.length > 1 || !/^[1-9]\d*$/.test(rest[0]) || !Number.isSafeInteger(number))) {
        tui.pushBlock({ kind: "error", text: "usage: /review [turn] [now]" });
        return;
      }
      await tui.withLocalTask(async () => {
        if (number || (tui.session?.name && (now || tui.conversation?.lastTurn?.parentRunId))) {
          if (!tui.session?.name) throw new Error("Numbered reviews require a saved session.");
          const { report, warnings } = await readReview(tui.session.name, { number, cwd: now ? tui.cwd : undefined });
          return show(tui, formatReview(report, tui.cwd), warnings);
        }
        if (tui.recoveryRequired || tui.unfinishedRuns.some((run) => run.resolution !== "continued")) {
          throw new Error("Unfinished run. Inspect the recovered transcript before continuing.");
        }
        const timing = tui.blocks.findLast((block) => block.kind === "timing");
        if (!timing) throw new Error("No completed turn to review yet.");
        const report = turnReview(timing);
        show(tui, formatReview(now ? await currentReview(report, timing, tui.cwd) : report, tui.cwd));
      });
    },
  },
  {
    name: "/usage",
    args: "[turn]",
    description: "inspect tokens, cache reuse and estimated cost locally",
    async run(tui, args) {
      await tui.withLocalTask(async () => {
        if (args.length > 1 || (args.length && (!/^[1-9]\d*$/.test(args[0]) || !Number.isSafeInteger(Number(args[0]))))) {
          throw new Error("usage: /usage [turn]");
        }
        if (!tui.session?.name) throw new Error("No saved session here.");
        const { report, warnings } = await readUsage(tui.session.name, args.length ? Number(args[0]) : null);
        show(tui, formatUsage(report), warnings);
      });
    },
  },
  {
    name: "/trail",
    description: "list saved turns, continuations, checks and token counts",
    async run(tui, args) {
      await tui.withLocalTask(async () => {
        if (args.length) throw new Error("Use /trail to list turns, then /review <turn>.");
        if (!tui.session?.name) throw new Error("No saved session here.");
        const trail = await readTrail(tui.session.name);
        show(tui, formatTrail(trail) + "\n/review <turn>  ·  /review <turn> now", trail.warnings);
      });
    },
  },
  {
    name: "/diff",
    args: "[path]",
    description: "inspect local Git changes, including prior edits",
    async run(tui, args, raw = args.join(" ")) {
      await tui.withLocalTask(async () => {
        tui.pushBlock({ kind: "diff", text: await workspaceDiff(tui.cwd, raw) });
      });
    },
  },
];
