/** The mark appears only on an empty, roomy terminal. Each cell is one column. */
import { dispWidth, styleText, truncateEnd } from "./renderers.mjs";
import { theme } from "../theme.mjs";

function mark() {
  const ink = (text) => styleText(text, { fg: theme.accent });
  const word = (text) => styleText(text, { fg: theme.text });
  return [
    ink("  ▄█████▄  ") + word("   ┏━┓  ┏━┓  ┏━╸  ╻ ╻  ┏━╸"),
    ink("▄█▀  ") + styleText("●", { fg: theme.warning }) + ink("  ▀█▄") + word("   ┣━┫  ┣┳┛  ┃╺┓  ┃ ┃  ┗━┓"),
    ink("  ▀█████▀  ") + word("   ╹ ╹  ╹┗╸  ┗━┛  ┗━┛  ╺━┛"),
  ];
}

export function welcomeRows(width, height, readOnly) {
  const title = readOnly ? "What would you like to inspect?" : "What would you like to build?";
  const centered = (text, fg, bold = false) => {
    const label = truncateEnd(text, width);
    const pad = Math.max(0, Math.floor((width - dispWidth(label)) / 2));
    return " ".repeat(pad) + styleText(label, { fg, bold });
  };
  const rows = [];
  if (width >= 45 && height >= 13) {
    const pad = " ".repeat(Math.floor((width - 37) / 2));
    rows.push(...mark().map((row) => pad + row), "");
  }
  rows.push(centered(title, theme.text, true));
  if (width >= 40 && height >= 7) {
    const hints = readOnly ? [
      ["@path", "Reference a file"],
      ["/diff", "Inspect local changes"],
      ["/trail", "Browse saved turns"],
    ] : [
      ["@path", "Reference a file"],
      ["/verify", "Require a check"],
      ["/resume", "Pick up a session"],
    ];
    const pad = " ".repeat(Math.max(0, Math.floor((width - (readOnly ? 32 : 28)) / 2)));
    rows.push("");
    for (const [key, label] of hints) {
      rows.push(pad + styleText(key.padEnd(11), { fg: theme.accent, bold: true }) + styleText(label, { fg: theme.dim }));
    }
    if (readOnly && height >= rows.length + 2) rows.push("", centered("No model edits or shell calls", theme.warning));
  } else if (height >= 3) {
    rows.push(centered("@path  ·  /help", theme.dim));
  }
  return rows;
}
