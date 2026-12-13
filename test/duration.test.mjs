import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseDuration } from '../src/duration.mjs';

const supported = [
  ['1시간 30분', 90], ['1시간30분', 90], ['1 시간 30 분', 90], ['2시간', 120],
  ['90분', 90], ['90 분', 90], ['0분', 0], ['1h30m', 90], ['1h 30m', 90],
  ['1H30M', 90], ['2h', 120], ['45m', 45], ['0h0m', 0], ['1시간 30m', 90],
  ['1시간 90분', 150], ['90', 90], ['0', 0], ['01h', 60], ['  1h30m  ', 90],
  ['9999분', 9999],
];

const unsupported = [
  null, undefined, 90, {}, '', '   ', 'abc', '시간', 'h', '-30분', '1.5시간',
  '1.5h', '1시간 반', '1:30', '30초', '1일', '30분 1시간', '1h 2h', '1 30분',
  '90분 정도', '１시간', '10000분', '1hour', '30min', '1'.repeat(51),
];

test('parseDuration: 지원하는 입력', () => {
  for (const [input, expected] of supported) {
    assert.equal(parseDuration(input), expected, JSON.stringify(input));
  }
});

test('parseDuration: 지원 안 하는 입력은 null', () => {
  for (const input of unsupported) {
    assert.equal(parseDuration(input), null, String(input));
  }
});

test('parseDuration: 같은 입력은 같은 결과', () => {
  assert.equal(parseDuration('1h30m'), 90);
  assert.equal(parseDuration('1h30m'), 90);
});
