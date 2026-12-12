/**
 * Pure text + ANSI rendering helpers for the TUI.
 *
 * Everything here is a string-in/string-out function over plain text, theme
 * tokens, and terminal display widths — zero coupling to the controller.
 *
 * Sibling modules build on these primitives:
 *   - src/tui/markdown.mjs  — markdown/table rendering (uses these helpers)
 *   - src/tui/blocks.mjs    — transcript block -> lines (uses markdown)
 *   - src/format.mjs        — neutral value formatting (duration/tokens/summaries)
 */
import { monochrome } from "../theme.mjs";

const ESC = "\x1b";
const RESET = `${ESC}[0m`;

// ---------------------------------------------------------------------------
// ANSI + text helpers
// ---------------------------------------------------------------------------

function rgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function styleText(text, { fg, bg, bold, dim, italic, underline, strike } = {}) {
  // Never let model/tool/file content inject terminal control sequences.
  text = String(text).replace(/[\x00-\x1f\x7f-\x9f]/g, "");
  if (monochrome) return text;
  const codes = [];
  if (fg) codes.push(typeof fg === "number" ? fg : `38;2;${rgb(fg).join(";")}`);
  if (bg) codes.push(`48;2;${rgb(bg).join(";")}`);
  if (bold) codes.push("1");
  if (dim) codes.push("2");
  if (italic) codes.push("3");
  if (underline) codes.push("4");
  if (strike) codes.push("9");
  if (!codes.length) return text;
  return `${ESC}[${codes.join(";")}m${text}${RESET}`;
}

export function stripAnsi(text) {
  return text.replace(/\x1b\[[0-9;]*m/g, "");
}

const segmenter = new Intl.Segmenter("und", { granularity: "grapheme" });
const simple = /^[\x20-\x7e\u3000-\u3029\u3400-\u9fff\uff01-\uff60]*$/u;

/** Common single-unit ASCII and Han runs need no ICU calls. */
export function* graphemes(text) {
  if (simple.test(text)) yield* text;
  else for (const { segment } of segmenter.segment(text)) yield segment;
}

export function wrap(text, width) {
  width = Math.max(1, width);
  const out = [];
  let line = "";
  let columns = 0;
  for (const ch of graphemes(text)) {
    const cw = charWidth(ch);
    if (columns && columns + cw > width) {
      out.push(line);
      line = "";
      columns = 0;
    }
    line += ch;
    columns += cw;
  }
  if (line) out.push(line);
  return out.length ? out : [""];
}

export function previousCharIndex(text, index) {
  if (index <= 0) return 0;
  if (simple.test(text)) return index - 1;
  return segmenter.segment(text).containing(index - 1).index;
}

export function nextCharIndex(text, index) {
  if (index >= text.length) return text.length;
  if (simple.test(text)) return index + 1;
  const item = segmenter.segment(text).containing(index);
  return item.index + item.segment.length;
}

export function previousWordIndex(text, index) {
  let end = index;
  while (end && /\s/u.test(text[end - 1])) end--;
  while (end && !/\s/u.test(text[end - 1])) end--;
  return end > 0 && end < index ? previousCharIndex(text, end + 1) : end;
}

export function truncateMiddle(text, max) {
  if (max <= 0) return "";
  if (dispWidth(text) <= max) return text;
  if (max === 1) return "…";

  const chars = [...graphemes(text)];
  const leftBudget = Math.ceil((max - 1) / 2);
  const rightBudget = Math.floor((max - 1) / 2);
  let left = "";
  let leftWidth = 0;
  for (const ch of chars) {
    const width = charWidth(ch);
    if (leftWidth + width > leftBudget) break;
    left += ch;
    leftWidth += width;
  }
  let right = "";
  let rightWidth = 0;
  for (let i = chars.length - 1; i >= 0; i--) {
    const width = charWidth(chars[i]);
    if (rightWidth + width > rightBudget) break;
    right = chars[i] + right;
    rightWidth += width;
  }
  return `${left}…${right}`;
}

export function truncateEnd(text, max) {
  if (max <= 0) return "";
  if (dispWidth(text) <= max) return text;
  if (max === 1) return "…";
  let out = "";
  let width = 0;
  for (const ch of graphemes(text)) {
    const charColumns = charWidth(ch);
    if (width + charColumns > max - 1) break;
    out += ch;
    width += charColumns;
  }
  return `${out}…`;
}

export function charWidth(ch) {
  const cp = ch.codePointAt(0);
  if (cp < 128 && ch.length === 1) return 1;
  if (/^[\p{Mn}\p{Me}\p{Cf}\p{Emoji_Modifier}]$/u.test(String.fromCodePoint(cp)) ||
      (cp >= 0x1160 && cp <= 0x11ff)) return 0;
  if (/^\p{Regional_Indicator}$/u.test(ch)) return 1;
  if (/\p{Emoji_Presentation}/u.test(ch) || /\p{Emoji}\ufe0f|\u20e3/u.test(ch)) return 2;
  return isWideCp(cp) ? 2 : 1;
}

/** Code points rendered two columns wide (East Asian wide + emoji). */
function isWideCp(cp) {
  return (
    (0x1100 <= cp && cp <= 0x115f) || // Hangul Jamo init. consonants
    cp === 0x2329 || cp === 0x232a || // CJK angle brackets
    (0x2e80 <= cp && cp <= 0x303e) || // CJK Radicals .. CJK Symbols
    (0x3041 <= cp && cp <= 0x33ff) || // Hiragana .. CJK Compatibility
    (0x3400 <= cp && cp <= 0x4dbf) || // CJK Ext A
    (0x4e00 <= cp && cp <= 0x9fff) || // CJK Unified Ideographs
    (0xa000 <= cp && cp <= 0xa4cf) || // Yi Syllables
    (0xac00 <= cp && cp <= 0xd7a3) || // Hangul Syllables
    (0xf900 <= cp && cp <= 0xfaff) || // CJK Compatibility Ideographs
    (0xfe10 <= cp && cp <= 0xfe19) || // Vertical Forms
    (0xfe30 <= cp && cp <= 0xfe6f) || // CJK Compatibility Forms
    (0xff00 <= cp && cp <= 0xff60) || // Fullwidth Forms
    (0xffe0 <= cp && cp <= 0xffe6) || // Fullwidth Signs
    (0x20000 <= cp && cp <= 0x2fffd) || // CJK Ext B+
    (0x30000 <= cp && cp <= 0x3fffd) || // CJK Ext G+
    (0x1f200 <= cp && cp <= 0x1f251) // enclosed ideographs
  );
}

/** Approximate terminal display width of a string. */
export function dispWidth(text) {
  if (/^[\x20-\x7e]*$/.test(text)) return text.length;
  let w = 0;
  for (const ch of graphemes(text)) w += charWidth(ch);
  return w;
}
