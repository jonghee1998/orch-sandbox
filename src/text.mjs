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

/** Palindrome check over letters and numbers only, by code point, ignoring case. Non-strings return null. */
export function isPalindrome(s) {
  if (typeof s !== "string") return null;
  const kept = s.replace(/[^\p{L}\p{N}]/gu, "");
  // Fold one code point at a time so context rules (Greek final sigma) don't apply.
  const chars = Array.from(kept, (c) => c.toLowerCase().toUpperCase());
  return chars.length > 0 && chars.every((c, i) => c === chars[chars.length - 1 - i]);
}

/** Count non-empty pieces split by space, tab, or newline. Non-strings return null. */
export function countWords(s) {
  if (typeof s !== "string") return null;
  return s.split(/[ \t\r\n]+/).filter((p) => p !== "").length;
}

/** Top n most frequent words (lowercased, punctuation stripped). Ties sorted alphabetically. */
export function topWords(text, n = 3) {
  if (!Number.isInteger(n) || n <= 0) return [];
  if (typeof text !== "string") return [];
  const words = text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  const counts = new Map();
  for (const w of words) counts.set(w, (counts.get(w) ?? 0) + 1);
  return [...counts]
    .map(([word, count]) => ({ word, count }))
    .sort((a, b) => b.count - a.count || (a.word < b.word ? -1 : a.word > b.word ? 1 : 0))
    .slice(0, n);
}
