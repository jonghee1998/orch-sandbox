import { test } from 'node:test';
import assert from 'node:assert/strict';
import { reverseWords } from '../src/words.mjs';

test('reverseWords: 낱말 순서를 거꾸로 이어 붙인다', () => {
  for (const [input, want] of [
    ['a b c', 'c b a'],
    ['나는 밥을 먹는다', '먹는다 밥을 나는'],
    ['hello', 'hello'],
    ['abc def', 'def abc'], // 낱말 안 글자 순서는 그대로
    ['안녕, 👋🏽 world!', 'world! 👋🏽 안녕,'],
  ]) {
    assert.equal(reverseWords(input), want, JSON.stringify(input));
  }
});

test('reverseWords: 앞뒤 빈칸은 없애고 이어진 빈칸·탭·줄바꿈은 빈칸 하나로 본다', () => {
  for (const [input, want] of [
    ['  a   b  ', 'b a'],
    ['a\tb\nc', 'c b a'],
    ['', ''],
    [' \t\n ', ''],
  ]) {
    assert.equal(reverseWords(input), want, JSON.stringify(input));
  }
});

test('reverseWords: 글이 아니면 null', () => {
  for (const input of [undefined, null, 0, 12, NaN, true, ['a', 'b'], {}, () => 'a b', Symbol('a'), new String('a b')]) {
    assert.equal(reverseWords(input), null, typeof input);
  }
});
