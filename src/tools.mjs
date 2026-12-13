/**
 * The model-visible four-tool registry. Schemas and descriptions live here;
 * pure editing/reading engines and filesystem/shell adapters own execution.
 * See docs/tools.md for the contract and docs/tool-surface.md for rationale.
 */
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { applyEditsToContent, detectLineEnding, normalizeLineEndings, restoreLineEndings } from "./edit-engine.mjs";
import { readPaths } from "./tools/read.mjs";
import { atomicWriteFile } from "./tools/atomic-write.mjs";
import { bashTool } from "./tools/bash.mjs";
import { fileApproval } from "./tools/approval.mjs";
export { validateToolArgs } from "./tools/validate.mjs";

export const tools = [
  {
    name: "read",
    approval: (args, ctx) => args.also ? null : fileApproval(args, ctx),
    risk: "read-only",
    description:
      "Read a UTF-8 text file with 1-indexed line numbers, or list a directory (start at '.', / marks folders, @ symlinks). " +
      "Inspect related files together via also. The line-number gutter is not file content. " +
      "Use offset/limit to page; a partial result gives nextOffset. Relative paths use the current working directory. " +
      "Use read instead of bash for ordinary text-file inspection.",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", minLength: 1, description: "Path to the file or directory" },
        also: { type: "array", minItems: 1, maxItems: 4, items: { type: "string", minLength: 1 },
          description: "Up to four more paths, same offset/limit per path, shared result budget" },
        offset: { type: "integer", minimum: 1, description: "1-indexed first line or entry (default 1)" },
        limit: { type: "integer", minimum: 1, description: "Maximum number of lines or entries" },
      },
      required: ["path"],
      additionalProperties: false,
    },
    validate({ path, also = [] }) {
      const paths = [path, ...also];
      if (paths.some((value) => !value.trim())) return "read argument path must not be blank";
      return new Set(paths).size === paths.length ? null : "read paths must be distinct";
    },
    execute: readPaths,
  },
  {
    name: "write",
    approval: fileApproval,
    risk: "filesystem-write",
    description:
      "Create a complete text file. Existing files are protected unless overwrite=true. " +
      "Set ensureFinalNewline=true to append LF when needed; false preserves content exactly. " +
      "Use edit for targeted changes to an existing file; do not use bash redirection for text files.",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", minLength: 1, description: "Path of the file to write" },
        content: {
          type: "string",
          description: "Complete file text; final-newline policy is controlled separately",
        },
        ensureFinalNewline: { type: "boolean", description: "Append LF if content has no final line break" },
        overwrite: { type: "boolean", description: "Allow replacing an existing file (default: false)" },
      },
      required: ["path", "content", "ensureFinalNewline"],
      additionalProperties: false,
    },
    validate({ path }) {
      return path.trim() ? null : "write argument path must not be blank";
    },
    async execute({ path, content, ensureFinalNewline, overwrite = false }, ctx = {}) {
      const file = resolve(ctx.cwd || process.cwd(), path);
      const output = ensureFinalNewline && !content.endsWith("\n") ? content + "\n" : content;
      try {
        const { skipped } = await atomicWriteFile(file, output, { noOverwrite: !overwrite });
        if (skipped) {
          return { error: true, message: `file already exists: ${file}; use edit or set overwrite=true` };
        }
      } catch (err) {
        return { error: true, path: file, message: `cannot write ${file}: ${err.message}`, ...(err.code ? { code: err.code } : {}) };
      }
      ctx.toolState?.recordMutation(file);
      return {
        ok: true,
        path: file,
        bytes: Buffer.byteLength(output),
        finalNewline: output.endsWith("\n"),
        newlineAdded: output !== content,
      };
    },
  },
  {
    name: "edit",
    approval: fileApproval,
    risk: "filesystem-write",
    description:
      "Edit an existing text file atomically. Each edits[] item is either {old,new} for unique text " +
      "replacement, or {startLine,endLine?,new} for whole-line replacement after reading those lines " +
      "in this turn. For insertion, set endLine=startLine-1; new='' deletes selected lines. " +
      "all=true applies only to {old,new} and replaces every match. old may include read's line-number " +
      "gutter; new must be plain file text. Use edit instead of bash for text changes.",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", minLength: 1, description: "Path of the file to edit" },
        edits: {
          type: "array",
          description: "One or more targeted replacements, applied atomically in one call (content and/or range form)",
          items: {
            type: "object",
            properties: {
              old: { type: "string", minLength: 1, description: "File text to find; numberedText prefixes copied from read are accepted" },
              new: { type: "string", description: "Replacement file text only; never include read's line-number prefixes" },
              startLine: { type: "integer", minimum: 1, description: "Range form: first line to replace (1-indexed, from a read)" },
              endLine: { type: "integer", minimum: 0, description: "Range form: last line to replace (default startLine; startLine-1 inserts before startLine)" },
            },
            required: ["new"],
            additionalProperties: false,
          },
          minItems: 1,
        },
        all: { type: "boolean", description: "For content edits only: replace every occurrence of old (default: false)" },
      },
      required: ["path", "edits"],
      additionalProperties: false,
    },
    validate(args) {
      if (!args.path.trim()) return "edit argument path must not be blank";
      for (let i = 0; i < args.edits.length; i++) {
        const item = args.edits[i];
        const hasOld = Object.hasOwn(item, "old");
        const hasStart = Object.hasOwn(item, "startLine");
        if (hasOld === hasStart) return `edit argument edits[${i}] must provide exactly one of old or startLine`;
        if (!Object.hasOwn(item, "new")) return `edit argument edits[${i}] is missing required argument: new`;
        if (!hasStart && Object.hasOwn(item, "endLine")) return `edit argument edits[${i}].endLine requires startLine`;
        if (hasStart && args.all === true) return "edit argument all=true requires content edits only";
        if (hasStart && item.endLine !== undefined && item.endLine !== item.startLine - 1 && item.endLine < item.startLine) {
          return `edit argument edits[${i}].endLine must be startLine - 1 (insert) or >= startLine`;
        }
      }
      return null;
    },
    async execute(args, ctx = {}) {
      const file = resolve(ctx.cwd || process.cwd(), args.path);
      const edits = args.edits.map((item) => ({ ...item }));
      let raw;
      try {
        raw = await readFile(file, "utf8");
      } catch (err) {
        return { error: true, path: file, message: "cannot read " + file + ": " + err.message, ...(err.code ? { code: err.code } : {}) };
      }
      const bom = raw.startsWith("\uFEFF") ? "\uFEFF" : "";
      const body = bom ? raw.slice(1) : raw;
      const ending = detectLineEnding(body);
      const freshnessError = ctx.toolState?.validateRangeEdit(file, raw, edits);
      if (freshnessError) return { error: true, path: file, message: freshnessError };
      const result = applyEditsToContent(normalizeLineEndings(body), edits, args.all === true);
      if (result.error) {
        return { error: true, path: file, message: "edit failed in " + file + ": " + result.error };
      }
      try {
        await atomicWriteFile(file, bom + restoreLineEndings(result.newContent, ending));
      } catch (err) {
        return { error: true, path: file, message: "cannot write " + file + ": " + err.message, ...(err.code ? { code: err.code } : {}) };
      }
      ctx.toolState?.recordMutation(file);
      const out = { ok: true, path: file, replacements: result.replacements };
      if (result.usedFuzzy) out.fuzzy = true;
      return out;
    },
  },
  bashTool,
];

/**
 * Look up a tool by name.
 * @param {string} name
 * @returns {object | undefined}
 */
export function findTool(name) {
  return tools.find((t) => t.name === name);
}

/** Both dispatch and the provider schema use this same allowlist. */
export function toolsFor(config) {
  return config?.readOnlyRoot ? tools.filter((tool) => tool.name === "read") : tools;
}
