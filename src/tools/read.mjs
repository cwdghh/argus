/** One bounded inspection, with independent protection and coverage for each path. */
import { resolve } from "node:path";
import { formatBytes, readFileWindow } from "../read-bounds.mjs";
import { fileApproval } from "./approval.mjs";
import { directoryPage, inspectPath } from "./inspection.mjs";

function fitReadResult({ file, lines, startDisplay, totalLines, endsWithNewline, maxChars = 50_000 }) {
  const gutter = String(Math.max(1, totalLines)).length;
  const build = (count) => {
    const endDisplay = startDisplay + count - 1;
    const hasMore = startDisplay - 1 + count < totalLines;
    let numberedText = lines
      .slice(0, count)
      .map((line, i) => String(startDisplay + i).padStart(gutter) + " │ " + line)
      .join("\n");
    if (hasMore) {
      numberedText +=
        `\n\n[Showing lines ${startDisplay}-${endDisplay} of ${totalLines}. Use offset=${endDisplay + 1} to continue.]`;
    } else if (endsWithNewline && count > 0) {
      numberedText += "\n";
    }
    return {
      path: file,
      numberedText,
      startLine: startDisplay,
      endLine: endDisplay,
      totalLines,
      ...(hasMore ? { truncated: true, nextOffset: endDisplay + 1 } : {}),
    };
  };

  let low = 1;
  let high = lines.length;
  let best = null;
  while (low <= high) {
    const middle = Math.floor((low + high) / 2);
    const candidate = middle > 0 ? build(middle) : null;
    if (candidate && JSON.stringify(candidate).length <= maxChars) {
      best = candidate;
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }
  return best ?? {
    error: true,
    path: file,
    message: `line ${startDisplay} cannot fit within the ${maxChars}-character tool-result limit; use bash to inspect a byte range`,
  };
}

async function readOne({ path, offset, limit }, ctx, record) {
  const file = resolve(ctx.cwd || process.cwd(), path);
  let window;
  try {
    const target = await inspectPath(file, ctx.readOnlyRoot);
    if (target.directory) {
      return await directoryPage(target.file, {
        offset, limit, maxChars: ctx.maxResultChars, readOnly: !!ctx.readOnlyRoot,
      });
    }
    window = await readFileWindow(target.file, { offset, limit });
  } catch (err) {
    return { error: true, path: file, message: `cannot read ${file}: ${err.message}`, ...(err.code ? { code: err.code } : {}) };
  }
  const totalLines = window.totalLines;
  if (totalLines === 0) {
    record(file, window.hash, 0, 0, 0);
    return { path: file, numberedText: "", startLine: 0, endLine: 0, totalLines: 0 };
  }

  const startDisplay = offset ?? 1;
  if (startDisplay > totalLines) {
    return { error: true, path: file, message: "offset " + offset + " is beyond the end of the file (" + totalLines + " lines)" };
  }
  if (window.firstLineExceedsLimit) {
    return {
      error: true,
      path: file,
      message:
        `line ${startDisplay} is ${formatBytes(window.firstLineBytes)}, ` +
        "over the 50KB line limit; use bash with a safely quoted path to inspect byte ranges",
    };
  }
  const result = fitReadResult({
    file,
    lines: window.lines,
    startDisplay,
    totalLines,
    endsWithNewline: window.endsWithNewline,
    maxChars: ctx.maxResultChars,
  });
  if (!result.error) {
    record(file, window.hash, result.startLine, result.endLine, result.totalLines);
  }
  return result;
}

async function batchMember(args, ctx, record) {
  try {
    if (await fileApproval(args, ctx)) {
      return { error: true, path: args.path, message: "protected path, request separately for approval" };
    }
    return await readOne(args, ctx, record);
  } catch (error) {
    return { error: true, path: args.path, message: error.message };
  }
}

export async function readPaths(args, ctx = {}) {
  const { path, also, offset, limit } = args;
  if (!also) return readOne(args, ctx, (...stamp) => ctx.toolState?.recordReadHash(...stamp));

  const paths = [path, ...also];
  const files = [];
  const stamps = [];
  // Reserve JSON punctuation and the failure flag. Short pages donate space
  // to later paths. Never issue edit coverage for a discarded envelope.
  let remaining = (ctx.maxResultChars ?? 50_000) - JSON.stringify({ files, error: true }).length - also.length;
  for (const member of paths) {
    if (ctx.signal?.aborted) return { error: true, aborted: true, message: "read cancelled" };
    const maxResultChars = Math.floor(remaining / (paths.length - files.length));
    const result = await batchMember({ path: member, offset, limit }, { ...ctx, maxResultChars },
      (...stamp) => stamps.push(stamp));
    remaining -= JSON.stringify(result).length;
    if (remaining < 0) return { error: true, message: "read fewer paths to fit the tool-result limit" };
    files.push(result);
  }
  for (const stamp of stamps) ctx.toolState?.recordReadHash(...stamp);
  return files.some((file) => file.error) ? { files, error: true } : { files };
}
