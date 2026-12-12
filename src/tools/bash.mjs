/** Shell policy and execution; cwd is reported by the shell itself. */
import { runShell } from "./shell-process.mjs";
import { shellApproval } from "./approval.mjs";

export const bashTool = {
    name: "bash",
    risk: "shell",
    description:
      "Run one shell command for search, listing, environment inspection, builds, tests, or other CLI work. " +
      "Do not use shell commands to read, create, or edit text files when read/write/edit applies. " +
      "Run requested checks verbatim, even when noisy. Argus limits output and saves diagnostics, so avoid piping " +
      "or redirecting checks just to shorten them. Returns bounded stdout/stderr and a separate exit status. " +
      "A reported final cwd becomes the working directory for later tools. The timeout is 60 seconds. " +
      "A best-effort destructive-command backstop requires approval.",
    parameters: {
      type: "object",
      properties: {
        command: { type: "string", minLength: 1, description: "The shell command to run" },
      },
      required: ["command"],
      additionalProperties: false,
    },
    validate({ command }) {
      return command.trim() ? null : "bash argument command must not be blank";
    },
    approval: shellApproval,
    async execute({ command }, ctx = {}) {
      const cwd = ctx.cwd || process.cwd();
      const cmd = String(command).trim();

      const reason = shellApproval({ command });
      if (reason && !ctx.approved) {
        const request = {
          tool: "bash",
          args: { command },
          cwd,
          risk: "shell",
          reason,
        };
        if (ctx.authorize) {
          const ok = await ctx.authorize(request);
          if (!ok) return { error: true, message: `denied: command not approved: ${cmd.slice(0, 80)}` };
        } else if (ctx.confirm) {
          const ok = await ctx.confirm(command);
          if (!ok) return { error: true, message: `denied: command not approved: ${cmd.slice(0, 80)}` };
        } else {
          return { error: true, message: `blocked: command requires approval: ${cmd.slice(0, 80)}` };
        }
      }

      // A shell command can mutate any path even when it exits non-zero. Once
      // execution is authorized, conservatively invalidate every read stamp.
      ctx.toolState?.invalidateAll();

      return runShell(command, { cwd, signal: ctx.signal, timeoutMs: ctx.timeoutMs ?? 60_000,
        onOutput: ctx.onOutput, artifactDir: ctx.artifactDir });
    },
  };
