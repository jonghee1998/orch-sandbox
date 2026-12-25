import test from "node:test";
import assert from "node:assert/strict";
import { wordCount, charCount, topWords, squashSpaces, truncateText, reverseText, countWords, sentenceCount, truncateMiddle, repeatText, indentLines, squeezeBlank, numberLines } from "../src/text.mjs";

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
  assert.deepEqual(topWords("CAFE\u0301 cafe\u0301"), [{ word: "cafe\u0301", count: 2 }]);
  assert.deepEqual(topWords("re\u0301sume\u0301"), [{ word: "re\u0301sume\u0301", count: 1 }]);
  assert.deepEqual(topWords("a\u0323\u0302b"), [{ word: "a\u0323\u0302b", count: 1 }]);
  assert.deepEqual(topWords("\u0939\u093f\u0928\u094d\u0926\u0940"), [
    { word: "\u0939\u093f\u0928\u094d\u0926\u0940", count: 1 },
  ]);
  assert.deepEqual(topWords("\u0130stanbul"), [{ word: "i\u0307stanbul", count: 1 }]);
  assert.deepEqual(topWords("l'e\u0301te\u0301 l\u2019e\u0301te\u0301"), [{ word: "l'e\u0301te\u0301", count: 2 }]);
  assert.deepEqual(topWords("cafe\u0301's"), [{ word: "cafe\u0301's", count: 1 }]);
  assert.deepEqual(topWords("'cafe\u0301' cafe\u0301"), [{ word: "cafe\u0301", count: 2 }]);
  assert.deepEqual(topWords("\u0301"), []);
  assert.deepEqual(topWords("\u0301a"), [{ word: "a", count: 1 }]);
  assert.deepEqual(topWords("\u2764\uFE0F a"), [{ word: "a", count: 1 }]);
  assert.deepEqual(topWords("a'\u0301b"), [
    { word: "a", count: 1 },
    { word: "b", count: 1 },
  ]);
  // precomposed é and e + U+0301 stay different words (no normalization)
  assert.deepEqual(topWords("\u00e9 e\u0301"), [
    { word: "e\u0301", count: 1 },
    { word: "\u00e9", count: 1 },
  ]);
});

test("truncateMiddle non-string", () => {
  for (const s of [null, undefined, 123, ["a"], {}]) assert.equal(truncateMiddle(s, 3), null);
});

test("truncateMiddle invalid max", () => {
  for (const max of [undefined, null, -1, 1.5, NaN, Infinity, "2"]) {
    assert.equal(truncateMiddle("abc", max), null, String(max));
    // invalid max is null even when there is nothing to cut
    assert.equal(truncateMiddle("", max), null, String(max));
  }
});

test("truncateMiddle shorter than max", () => {
  assert.equal(truncateMiddle("", 0), "");
  assert.equal(truncateMiddle("", 3), "");
  assert.equal(truncateMiddle("ab", 3), "ab");
  assert.equal(truncateMiddle(" a ", 5), " a ");
  assert.equal(truncateMiddle("  ", 3), "  ");
  assert.equal(truncateMiddle("abc", Number.MAX_SAFE_INTEGER), "abc");
});

test("truncateMiddle exactly max", () => {
  assert.equal(truncateMiddle("a", 1), "a");
  assert.equal(truncateMiddle("abcd", 4), "abcd");
  assert.equal(truncateMiddle("abcde", 5), "abcde");
});

test("truncateMiddle even number of kept chars", () => {
  assert.equal(truncateMiddle("abcdef", 5), "ab…ef");
  assert.equal(truncateMiddle("abcdefghij", 5), "ab…ij");
  assert.equal(truncateMiddle("abcd", 3), "a…d");
  assert.equal(truncateMiddle("가나다라마바사", 5), "가나…바사");
});

test("truncateMiddle odd number of kept chars keeps one more in front", () => {
  assert.equal(truncateMiddle("abcdef", 4), "ab…f");
  assert.equal(truncateMiddle("abcdefghij", 6), "abc…ij");
  assert.equal(truncateMiddle("가나다라마바사", 4), "가나…사");
});

test("truncateMiddle max 0, 1 and 2", () => {
  assert.equal(truncateMiddle("abc", 0), "");
  assert.equal(truncateMiddle("abc", 1), "…");
  assert.equal(truncateMiddle("abc", 2), "a…");
});

test("truncateMiddle emoji", () => {
  assert.equal(truncateMiddle("😀😎😀", 3), "😀😎😀");
  assert.equal(truncateMiddle("😀😎🎉🚀", 3), "😀…🚀");
  assert.equal(truncateMiddle("😀😎🎉🚀🌙", 4), "😀😎…🌙");
});

test("truncateMiddle result length is exactly max when cut", () => {
  const s = "가a😀나b😎다c🎉";
  for (let max = 0; max < charCount(s); max++) assert.equal(charCount(truncateMiddle(s, max)), max, String(max));
});

test("repeatText", () => {
  table((x) => repeatText(...x), [[["ab", 2], "abab"], [["ab", 0], ""], [[1, 2], null], [["a", -1], null]]);
});

test("indentLines", () => {
  table((x) => indentLines(...x), [
    // one line, many lines, existing indent kept
    [["a", 2], "  a"],
    [["a\nb\nc", 2], "  a\n  b\n  c"],
    [["a\n  b", 1], " a\n   b"],
    [["가\n😀", 3], "   가\n   😀"],
    // empty lines stay empty (start, middle, end)
    [["", 2], ""],
    [["\n\n", 2], "\n\n"],
    [["\na\n\n\nb\n", 2], "\n  a\n\n\n  b\n"],
    // a line of only spaces is not empty
    [["a\n \nb", 2], "  a\n   \n  b"],
    // CRLF and CR line ends are kept, and their empty lines stay empty
    [["a\r\n\r\nb\r\n", 2], "  a\r\n\r\n  b\r\n"],
    [["a\r\rb", 2], "  a\r\r  b"],
    // zero
    [["a\n\n b", 0], "a\n\n b"],
  ]);
});

test("indentLines invalid input", () => {
  for (const s of [null, undefined, 123, ["a"], {}]) assert.equal(indentLines(s, 2), null, String(s));
  for (const n of [undefined, null, -1, 1.5, NaN, Infinity, "2"]) {
    assert.equal(indentLines("a", n), null, String(n));
    // a bad n is null even when there is nothing to indent
    assert.equal(indentLines("", n), null, String(n));
  }
});

test("squeezeBlank", () => {
  table(squeezeBlank, [
    // runs become one blank line, single ones and other lines stay
    ["a\n\n\n\nb", "a\n\nb"],
    ["a\n\nb\nc", "a\n\nb\nc"],
    ["a\n\n\nb\n\n\nc", "a\n\nb\n\nc"],
    ["  a  \n\n\n\tb ", "  a  \n\n\tb "],
    // whitespace-only lines are blank and come out empty
    ["a\n \n\t\n\u3000\nb", "a\n\nb"],
    ["a\n  \nb", "a\n\nb"],
    // blank lines at both ends go away, including the one after a final line end
    ["\n \n  a\n\n \n", "  a"],
    ["a\n", "a"],
    // nothing but blank lines
    ["", ""], ["  ", ""], ["\n \n\n", ""],
    // CRLF and CR line ends are kept
    ["\r\na\r\n\r\n \r\nb\r\nc\r\n", "a\r\n\r\nb\r\nc"],
    ["a\r\r\rb", "a\r\rb"],
    ["a\u2028\u2028\u2028b", "a\u2028\u2028b"],
    // non-strings
    [null, ""], [undefined, ""], [123, ""], [["a"], ""], [{}, ""],
  ]);
});

test("numberLines", () => {
  table((x) => numberLines(...x), [
    [["a"], "1. a"],
    [["a\nb"], "1. a\n2. b"],
    // numbers are right-aligned when digit counts differ
    [["a\nb", 9], " 9. a\n10. b"],
    [["a\nb\nc", 98], " 98. a\n 99. b\n100. c"],
    [["a\nb", 10], "10. a\n11. b"],
    [["a\nb\nc", -1], "-1. a\n 0. b\n 1. c"],
    // blank lines and the one after a final line end are numbered, indent is kept
    [["a\n\n  b\n"], "1. a\n2. \n3.   b\n4. "],
    [[" "], "1.  "],
    // CRLF and CR line ends are kept
    [["a\r\nb\rc"], "1. a\r\n2. b\r3. c"],
    // huge starts do not repeat a number
    [["a\nb", 2 ** 53], "9007199254740992. a\n9007199254740993. b"],
    // a start that is not an integer is 1
    ...[undefined, null, 1.5, NaN, Infinity, "5"].map((start) => [["a\nb", start], "1. a\n2. b"]),
    // empty or non-string text
    ...["", null, undefined, 123, ["a"], {}].map((s) => [[s, 5], ""]),
  ]);
});
