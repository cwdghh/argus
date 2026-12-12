/** UTF-16 offsets for editing and bounded display previews. */
const segmenter = new Intl.Segmenter("und", { granularity: "grapheme" });
const simple = /^[\x20-\x7e\u3000-\u3029\u3400-\u9fff\uff01-\uff60]*$/u;

/** Common single-unit ASCII and Han runs need no ICU calls. */
export function* graphemes(text) {
  if (simple.test(text)) yield* text;
  else for (const { segment } of segmenter.segment(text)) yield segment;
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

/** Cut only between visible characters, without exceeding the storage budget. */
export function prefix(text, limit) {
  if (limit <= 0) return "";
  if (text.length <= limit) return text;
  return text.slice(0, previousCharIndex(text, limit + 1));
}

export function suffix(text, limit) {
  if (limit <= 0) return "";
  if (text.length <= limit) return text;
  return text.slice(nextCharIndex(text, text.length - limit - 1));
}
