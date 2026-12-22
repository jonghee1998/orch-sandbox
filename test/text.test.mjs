import test from "node:test";
import assert from "node:assert/strict";
import { wordCount, charCount, topWords, squashSpaces, truncateText, reverseText, countWords, isPalindrome } from "../src/text.mjs";

test("isPalindrome non-string", () => {
  assert.equal(isPalindrome(null), null);
  assert.equal(isPalindrome(undefined), null);
  assert.equal(isPalindrome(121), null);
  assert.equal(isPalindrome(["a"]), null);
  assert.equal(isPalindrome({}), null);
  assert.equal(isPalindrome(new String("aba")), null);
});

test("isPalindrome empty string", () => {
  assert.equal(isPalindrome(""), false);
});

test("isPalindrome whitespace-only", () => {
  assert.equal(isPalindrome("   "), false);
  assert.equal(isPalindrome(" \t\n "), false);
});

test("isPalindrome nothing left after removal", () => {
  assert.equal(isPalindrome("!?.,-"), false);
  assert.equal(isPalindrome("😀"), false);
  assert.equal(isPalindrome("😀 😀!"), false);
});

test("isPalindrome single char", () => {
  assert.equal(isPalindrome("a"), true);
  assert.equal(isPalindrome("가"), true);
  assert.equal(isPalindrome("7"), true);
});

test("isPalindrome even and odd length", () => {
  assert.equal(isPalindrome("abba"), true);
  assert.equal(isPalindrome("abcba"), true);
  assert.equal(isPalindrome("ab"), false);
  assert.equal(isPalindrome("abca"), false);
  assert.equal(isPalindrome("abcdba"), false);
});

test("isPalindrome mixed case", () => {
  assert.equal(isPalindrome("Level"), true);
  assert.equal(isPalindrome("AbBa"), true);
});

test("isPalindrome special case mappings", () => {
  assert.equal(isPalindrome("ΣΑΣ"), true);
  assert.equal(isPalindrome("σας"), true);
  assert.equal(isPalindrome("İaİ"), true);
  assert.equal(isPalindrome("ẞaß"), true);
  assert.equal(isPalindrome("sß"), false);
});

test("isPalindrome punctuation and spaces ignored", () => {
  assert.equal(isPalindrome("A man, a plan, a canal: Panama"), true);
  assert.equal(isPalindrome("No 'x' in Nixon."), true);
  assert.equal(isPalindrome("12-2 1"), true);
  assert.equal(isPalindrome("1, 2, 3"), false);
});

test("isPalindrome korean", () => {
  assert.equal(isPalindrome("토마토"), true);
  assert.equal(isPalindrome("다시 합창합시다!"), true);
  assert.equal(isPalindrome("안녕"), false);
});

test("isPalindrome emoji removed as non-letter", () => {
  assert.equal(isPalindrome("😀a😎"), true);
  assert.equal(isPalindrome("a😀b😎a"), true);
  assert.equal(isPalindrome("ab😀"), false);
});

test("isPalindrome compares by code point", () => {
  assert.equal(isPalindrome("𠮷a𠮷"), true);
  assert.equal(isPalindrome("𠮷𠀋"), false);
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
