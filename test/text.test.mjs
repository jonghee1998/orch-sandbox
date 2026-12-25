import test from "node:test";
import assert from "node:assert/strict";
import { wordCount, charCount, topWords, squashSpaces, truncateText, reverseText, countWords, sentenceCount } from "../src/text.mjs";

const table = (fn, rows) => {
  for (const [input, expected] of rows) assert.equal(fn(input), expected, JSON.stringify(input));
};

test("sentenceCount non-string", () => {
  table(sentenceCount, [[null, null], [undefined, null], [123, null], [["a"], null]]);
});

test("sentenceCount no content", () => {
  table(sentenceCount, [["", 0], ["   ", 0], [" \t\n ", 0], ["...", 0], ["?! …", 0], ["😀", 0]]);
});

test("sentenceCount basics", () => {
  table(sentenceCount, [
    ["안녕하세요", 1], ["안녕하세요.", 1], ["Hi. Bye!", 2],
    ["안녕하세요. 반가워요! 잘 지내요?", 3], ["끝났다. 다음", 2],
  ]);
});

test("sentenceCount consecutive punctuation", () => {
  table(sentenceCount, [
    ["정말?! 네.", 2], ["음... 그래.", 2], ["음… 그래.", 2],
    ["안녕 ...", 1], ["안녕. ... 잘 가.", 2], ["안녕. 😀", 1],
  ]);
});

test("sentenceCount newlines", () => {
  table(sentenceCount, [["첫 줄.\n둘째 줄.", 2], ["첫 줄.\r\n\r\n둘째 줄.", 2], ["첫 줄\n둘째 줄", 1]]);
});

test("sentenceCount closing marks", () => {
  table(sentenceCount, [
    ['"안녕." 그가 말했다.', 2], ["“안녕.” 그가 말했다.", 2], ["‘안녕.’ 그가 말했다.", 2],
    ["(괜찮다.) 네.", 2], ["[끝.] 네.", 2], ['그는 "가자."라고 말했다.', 1],
    ["'안녕.' 그가 말했다.", 2],
  ]);
});

test("sentenceCount inner dots", () => {
  table(sentenceCount, [["버전 3.14 입니다.", 1], ["example.com 참고", 1]]);
});

test("sentenceCount unsupported cases", () => {
  table(sentenceCount, [
    ["Mr. Kim came.", 2], ["1. 사과", 2], ["끝.다음.", 1], ["안녕。 잘 가。", 1], ["안녕.」 네.", 1],
  ]);
});

test("sentenceCount long text", () => {
  assert.equal(sentenceCount("a. ".repeat(100000)), 100000);
});

test("countWords non-string", () => {
  assert.equal(countWords(null), null);
  assert.equal(countWords(undefined), null);
  assert.equal(countWords(123), null);
  assert.equal(countWords(["a"]), null);
});

test("countWords empty and whitespace-only", () => {
  assert.equal(countWords(""), 0);
  assert.equal(countWords("   "), 0);
  assert.equal(countWords(" \t\n "), 0);
});

test("countWords spaces", () => {
  assert.equal(countWords("a"), 1);
  assert.equal(countWords("  a   b  "), 2);
});

test("countWords tabs and newlines", () => {
  assert.equal(countWords("a\tb\nc"), 3);
  assert.equal(countWords("a\n\n\tb\r\n"), 2);
});

test("countWords korean", () => {
  assert.equal(countWords("안녕 하세요  세계"), 3);
  assert.equal(countWords("안녕하세요"), 1);
});

test("reverseText non-string", () => {
  assert.equal(reverseText(null), null);
  assert.equal(reverseText(undefined), null);
  assert.equal(reverseText(123), null);
  assert.equal(reverseText(["a"]), null);
});

test("reverseText empty and whitespace-only", () => {
  assert.equal(reverseText(""), "");
  assert.equal(reverseText("  "), "  ");
  assert.equal(reverseText(" a"), "a ");
});

test("reverseText single char", () => {
  assert.equal(reverseText("a"), "a");
});

test("reverseText korean", () => {
  assert.equal(reverseText("안녕하세요"), "요세하녕안");
});

test("reverseText emoji", () => {
  assert.equal(reverseText("a😀b"), "b😀a");
  assert.equal(reverseText("😀😎"), "😎😀");
});

test("reverseText twice restores", () => {
  assert.equal(reverseText(reverseText("한글😀abc")), "한글😀abc");
});

test("truncateText non-string", () => {
  assert.equal(truncateText(null, 3), null);
  assert.equal(truncateText(undefined, 3), null);
  assert.equal(truncateText(123, 3), null);
});

test("truncateText invalid max", () => {
  assert.equal(truncateText("abc"), null);
  assert.equal(truncateText("abc", -1), null);
  assert.equal(truncateText("abc", 1.5), null);
  assert.equal(truncateText("abc", NaN), null);
  assert.equal(truncateText("abc", Infinity), null);
  assert.equal(truncateText("abc", "2"), null);
});

test("truncateText empty and whitespace-only", () => {
  assert.equal(truncateText("", 3), "");
  assert.equal(truncateText("   ", 3), "   ");
  assert.equal(truncateText("", 0), "");
});

test("truncateText max 0 and 1", () => {
  assert.equal(truncateText("abc", 0), "");
  assert.equal(truncateText("abc", 1), "…");
  assert.equal(truncateText("a", 1), "a");
});

test("truncateText exactly max", () => {
  assert.equal(truncateText("abc", 3), "abc");
  assert.equal(truncateText("abc", Number.MAX_SAFE_INTEGER), "abc");
});

test("truncateText over max", () => {
  assert.equal(truncateText("abcdef", 4), "abc…");
  assert.equal(truncateText("abcd", 3), "ab…");
});

test("truncateText emoji", () => {
  assert.equal(truncateText("😀😀😀", 3), "😀😀😀");
  assert.equal(truncateText("😀😀😀😀", 3), "😀😀…");
  assert.equal(truncateText("😀😀", 1), "…");
});

test("squashSpaces non-string", () => {
  assert.equal(squashSpaces(null), null);
  assert.equal(squashSpaces(undefined), null);
  assert.equal(squashSpaces(123), null);
});

test("squashSpaces empty and whitespace-only", () => {
  assert.equal(squashSpaces(""), "");
  assert.equal(squashSpaces("   "), "");
  assert.equal(squashSpaces(" \t\n "), "");
});

test("squashSpaces tabs and newlines", () => {
  assert.equal(squashSpaces("\ta\t\tb\n\nc \n"), "a b c");
  assert.equal(squashSpaces("a \t\n b"), "a b");
});

test("squashSpaces already clean", () => {
  assert.equal(squashSpaces("a b c"), "a b c");
  assert.equal(squashSpaces(squashSpaces("  a   b ")), "a b");
});

test("wordCount", () => {
  assert.equal(wordCount(""), 0);
  assert.equal(wordCount("  hello   world "), 2);
  assert.equal(wordCount(null), 0);
});

test("charCount", () => {
  assert.equal(charCount("abc"), 3);
  assert.equal(charCount("a b"), 3);
  assert.equal(charCount("a b", { ignoreSpaces: true }), 2);
  assert.equal(charCount(null), 0);
  assert.equal(charCount(undefined), 0);
  assert.equal(charCount(123), 0);
  assert.equal(charCount("한글😀"), 3);
});

test("topWords", () => {
  assert.deepEqual(topWords("b a B, c a b", 2), [
    { word: "b", count: 3 },
    { word: "a", count: 2 },
  ]);
  // ties sorted alphabetically, default n = 3
  assert.deepEqual(topWords("d c b a"), [
    { word: "a", count: 1 },
    { word: "b", count: 1 },
    { word: "c", count: 1 },
  ]);
  assert.deepEqual(topWords(""), []);
  assert.deepEqual(topWords("a b", 0), []);
  assert.deepEqual(topWords("a b", -1), []);
  assert.deepEqual(topWords("a b", 1.5), []);
  assert.deepEqual(topWords(null), []);
});

test("topWords apostrophes", () => {
  assert.deepEqual(topWords("don't Don't"), [{ word: "don't", count: 2 }]);
  assert.deepEqual(topWords("'hello' hello"), [{ word: "hello", count: 2 }]);
  assert.deepEqual(topWords("dogs' dogs"), [{ word: "dogs", count: 2 }]);
  assert.deepEqual(topWords("' ' a"), [{ word: "a", count: 1 }]);
  assert.deepEqual(topWords("don’t don't"), [{ word: "don't", count: 2 }]);
});

test("topWords combining marks", () => {
  // word end + case folding
  assert.deepEqual(topWords("CAFE\u0301 cafe\u0301"), [{ word: "cafe\u0301", count: 2 }]);
  // mid-word, several in a row, Mc (Hindi)
  assert.deepEqual(topWords("re\u0301sume\u0301"), [{ word: "re\u0301sume\u0301", count: 1 }]);
  assert.deepEqual(topWords("a\u0323\u0302b"), [{ word: "a\u0323\u0302b", count: 1 }]);
  assert.deepEqual(topWords("\u0939\u093f\u0928\u094d\u0926\u0940"), [
    { word: "\u0939\u093f\u0928\u094d\u0926\u0940", count: 1 },
  ]);
  // toLowerCase() itself produces a combining mark
  assert.deepEqual(topWords("\u0130stanbul"), [{ word: "i\u0307stanbul", count: 1 }]);
  // with apostrophes and quotes
  assert.deepEqual(topWords("l'e\u0301te\u0301 l’e\u0301te\u0301"), [{ word: "l'e\u0301te\u0301", count: 2 }]);
  assert.deepEqual(topWords("cafe\u0301's"), [{ word: "cafe\u0301's", count: 1 }]);
  assert.deepEqual(topWords("'cafe\u0301' cafe\u0301"), [{ word: "cafe\u0301", count: 2 }]);
  // marks without a preceding letter/digit are not part of a word
  assert.deepEqual(topWords("\u0301"), []);
  assert.deepEqual(topWords("\u0301a"), [{ word: "a", count: 1 }]);
  assert.deepEqual(topWords("a \u0301b"), [{ word: "a", count: 1 }, { word: "b", count: 1 }]);
  assert.deepEqual(topWords("\u2764\uFE0F a"), [{ word: "a", count: 1 }]);
  assert.deepEqual(topWords("a'\u0301b"), [{ word: "a", count: 1 }, { word: "b", count: 1 }]);
  // no exception for emoji marks (Mn U+FE0F, Me U+20E3) after a digit
  assert.deepEqual(topWords("1\uFE0F\u20E3 1"), [
    { word: "1", count: 1 },
    { word: "1\uFE0F\u20E3", count: 1 },
  ]);
  // no normalization: precomposed and decomposed forms stay separate
  assert.deepEqual(topWords("\u00E9 e\u0301"), [
    { word: "e\u0301", count: 1 },
    { word: "\u00E9", count: 1 },
  ]);
});

test("topWords combining marks variants", () => {
  // one word whose text comes back unchanged
  for (const w of [
    "1\u0301a", // digit + mark, then a letter
    "a\u0301\u0323\u0302\u0308b\u0301", // long run, then another marked letter
    "a\u20DDb", // Me mid-word
    "\u0E17\u0E35\u0E48", // Thai
    "\u05E9\u05C1\u05B8\u05DC\u05D5\u05B9\u05DD", // Hebrew points
    "\u0643\u064E\u062A\u064E\u0628\u064E", // Arabic vowels
    "\u{1D4B6}\u0301b", // astral letter
    "a\u{E0100}b", // astral mark
    "rock'n\u0303'roll\u0301", // several apostrophes
    "1\u0301'2\u0301", // digits on both sides
  ]) assert.deepEqual(topWords(w), [{ word: w, count: 1 }], JSON.stringify(w));
  // mark right before a curly apostrophe
  assert.deepEqual(topWords("CAFE\u0301\u2019S cafe\u0301's"), [{ word: "cafe\u0301's", count: 2 }]);
  // marks after punctuation, line breaks, emoji or a trailing apostrophe stay out
  for (const s of ["a-\u0301", "a\n\u0301", "a.\u0301\u0302", "a \u{1F600}\u0301", "a'\u0301", "a\u2019\u0301", "'\u0301a", "a \u0301'\u0301"]) {
    assert.deepEqual(topWords(s), [{ word: "a", count: 1 }], JSON.stringify(s));
  }
  // same marks in another order are another word; ties and n still apply
  assert.deepEqual(topWords("a\u0323\u0302 a\u0302\u0323 a a", 2), [
    { word: "a", count: 2 },
    { word: "a\u0302\u0323", count: 1 },
  ]);
});
