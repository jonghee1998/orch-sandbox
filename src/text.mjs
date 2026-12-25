// S9c: 오케스트레이터 시험용 텍스트 도구.

/** Count words separated by whitespace. */
export function wordCount(text) {
  const t = String(text ?? "").trim();
  return t ? t.split(/\s+/).length : 0;
}

/** Count characters by Unicode code point. Non-strings return 0. */
export function charCount(text, { ignoreSpaces = false } = {}) {
  if (typeof text !== "string") return 0;
  const s = ignoreSpaces ? text.replace(/\s+/gu, "") : text;
  return Array.from(s).length;
}

/** Trim ends and collapse inner whitespace runs to one space. Non-strings return null. */
export function squashSpaces(s) {
  if (typeof s !== "string") return null;
  return s.trim().replace(/\s+/g, " ");
}

/** Truncate by code points to at most max chars, ending with "…" when cut. Invalid input returns null. */
export function truncateText(s, max) {
  if (typeof s !== "string") return null;
  if (!Number.isInteger(max) || max < 0) return null;
  const chars = Array.from(s);
  if (chars.length <= max) return s;
  if (max === 0) return "";
  return chars.slice(0, max - 1).join("") + "…";
}

/** Reverse by code points (one emoji stays one char). Non-strings return null. */
export function reverseText(s) {
  if (typeof s !== "string") return null;
  return Array.from(s).reverse().join("");
}

/** Count non-empty pieces split by space, tab, or newline. Non-strings return null. */
export function countWords(s) {
  if (typeof s !== "string") return null;
  return s.split(/[ \t\r\n]+/).filter((p) => p !== "").length;
}

/** Count sentences ended by . ! ? … (plus closing marks) before whitespace or end. Non-strings return null. */
export function sentenceCount(s) {
  if (typeof s !== "string") return null;
  let count = 0;
  let hasContent = false;
  for (const piece of s.split(/\s+/)) {
    if (piece === "") continue;
    if (/[\p{L}\p{N}]/u.test(piece)) hasContent = true;
    if (/[.!?…]["'”’)\]]*$/u.test(piece) && hasContent) {
      count++;
      hasContent = false;
    }
  }
  if (hasContent) count++;
  return count;
}

/** Top n most frequent words (lowercased, punctuation stripped; ' or ’ between letters/digits stays, normalized to '; combining marks after a letter/digit stay in the word, not normalized). Ties sorted alphabetically. */
export function topWords(text, n = 3) {
  if (!Number.isInteger(n) || n <= 0) return [];
  if (typeof text !== "string") return [];
  const words = text.toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}\p{M}]*(?:['’][\p{L}\p{N}][\p{L}\p{N}\p{M}]*)*/gu) ?? [];
  const counts = new Map();
  for (const raw of words) {
    const w = raw.replace(/’/g, "'");
    counts.set(w, (counts.get(w) ?? 0) + 1);
  }
  return [...counts]
    .map(([word, count]) => ({ word, count }))
    .sort((a, b) => b.count - a.count || (a.word < b.word ? -1 : a.word > b.word ? 1 : 0))
    .slice(0, n);
}

/** Truncate by code points to at most max chars, replacing the middle with "…" when cut (front keeps the odd extra char). Invalid input returns null. */
export function truncateMiddle(s, max) {
  if (typeof s !== "string") return null;
  if (!Number.isInteger(max) || max < 0) return null;
  const chars = Array.from(s);
  if (chars.length <= max) return s;
  if (max === 0) return "";
  const head = Math.ceil((max - 1) / 2);
  const tail = max - 1 - head;
  return chars.slice(0, head).join("") + "…" + chars.slice(chars.length - tail).join("");
}

/** Repeat text n times. Non-strings or a bad count return null. */
export function repeatText(s, n) {
  if (typeof s !== "string" || !Number.isInteger(n) || n < 0) return null;
  return s.repeat(n);
}

/** Put n spaces before every non-empty line (a line of only spaces is not empty; line ends are kept). Non-strings or a bad n return null. */
export function indentLines(s, n) {
  if (typeof s !== "string" || !Number.isInteger(n) || n < 0) return null;
  return s.replace(/^(?=.)/gm, " ".repeat(n));
}

/** Split into [line, end, line, end, ..., line]; same line ends as indentLines. Text after a final line end is an empty line. */
const splitLines = (text) => text.split(/(\r\n|[\n\r\u2028\u2029])/);

/** Collapse runs of blank lines (empty or whitespace-only) to one empty line and drop them at both ends, along with the final line end. Other line ends are kept. Non-strings return "". */
export function squeezeBlank(text) {
  if (typeof text !== "string") return "";
  const parts = splitLines(text);
  let out = "";
  let end = ""; // line end of the last kept line
  let blank = ""; // line end of the first blank line since then
  for (let i = 0; i < parts.length; i += 2) {
    const lineEnd = parts[i + 1] ?? "";
    if (parts[i].trim() === "") {
      blank ||= lineEnd;
      continue;
    }
    out += (out && end + blank) + parts[i];
    end = lineEnd;
    blank = "";
  }
  return out;
}

/** Put "number. " before every line (blank ones too), right-aligning the numbers; line ends are kept. A non-integer start counts as 1. Non-strings and "" return "". */
export function numberLines(text, start = 1) {
  if (typeof text !== "string" || text === "") return "";
  const parts = splitLines(text);
  const first = BigInt(Number.isInteger(start) ? start : 1); // BigInt: no repeated numbers past 2 ** 53
  const last = first + BigInt((parts.length - 1) / 2);
  const width = Math.max(String(first).length, String(last).length);
  return parts.map((p, i) => (i % 2 ? p : `${String(first + BigInt(i / 2)).padStart(width)}. ${p}`)).join("");
}
