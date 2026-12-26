import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseDuration, parseHms, formatMinutes, formatHms, addHms } from '../src/duration.mjs';

test('addHms: 올림 경계', () => {
  assert.equal(addHms('0:59:59', '0:00:02'), '1:00:01');
  assert.equal(addHms('23:59:59', '0:00:01'), '24:00:00');
  assert.equal(addHms('9999:59:59', '9999:59:59'), '19999:59:58');
});

test('addHms: 잘못된 앞·뒤는 null', () => {
  for (const bad of [null, undefined, '', '   ', 'abc', '00:60:00', 3600]) {
    assert.equal(addHms(bad, '0:00:01'), null, `앞 ${String(bad)}`);
    assert.equal(addHms('0:00:01', bad), null, `뒤 ${String(bad)}`);
  }
  assert.equal(addHms('x', 'y'), null);
});

test('addHms: 같은 입력은 같은 결과', () => {
  assert.equal(addHms('0:00:01', '0:00:02'), '0:00:03');
  assert.equal(addHms('0:00:01', '0:00:02'), '0:00:03');
});

test('roadmap: 단계 2는 done', () => {
  const road = JSON.parse(readFileSync(new URL('../docs/roadmap.json', import.meta.url), 'utf8'));
  assert.equal(road.phases.find((p) => p.id === '2').status, 'done');
});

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

const hmsSupported = [
  ['00:00:00', 0], ['0:00:00', 0], ['01:02:03', 3723], ['1:02:03', 3723],
  ['00:59:59', 3599], ['23:59:59', 86399], ['24:00:00', 86400],
  ['100:00:00', 360000], ['0001:00:00', 3600], ['9999:59:59', 35999999],
  [' 01:02:03 ', 3723],
];

const hmsUnsupported = [
  null, undefined, 3723, {}, '', '   ', 'abc', '1:30', '01:02', '00:60:00',
  '00:00:60', '-1:00:00', '1:2:3', '01:02:3', '01:02:03.5', '01:02:03:04',
  '10000:00:00', '01 : 02 : 03', '01-02-03', '１:02:03', '1h02m03s',
  ' '.repeat(45) + '1:00:00',
];

test('parseHms: 지원하는 입력', () => {
  for (const [input, expected] of hmsSupported) {
    assert.equal(parseHms(input), expected, JSON.stringify(input));
  }
});

test('parseHms: 지원 안 하는 입력은 null', () => {
  for (const input of hmsUnsupported) {
    assert.equal(parseHms(input), null, String(input));
  }
});

test('parseHms: 길이 상한 경계(50자 허용, 51자 null)', () => {
  assert.equal(parseHms(' '.repeat(43) + '1:00:00'), 3600);
  assert.equal(parseHms(' '.repeat(44) + '1:00:00'), null);
});

test('parseHms: 같은 입력은 같은 결과', () => {
  assert.equal(parseHms('01:02:03'), 3723);
  assert.equal(parseHms('01:02:03'), 3723);
});

test('formatMinutes: 정수가 아니면 null', () => {
  for (const v of [-1, 1.5, '90', '', null, undefined, NaN, Infinity, {}]) {
    assert.equal(formatMinutes(v), null, String(v));
  }
});

test('formatMinutes: 분 단위 변환', () => {
  const cases = [[0, '0분'], [59, '59분'], [60, '1시간'], [61, '1시간 1분'], [125, '2시간 5분'], [120, '2시간']];
  for (const [n, expected] of cases) assert.equal(formatMinutes(n), expected, String(n));
});

test('formatMinutes: 같은 입력은 같은 결과', () => {
  assert.equal(formatMinutes(125), '2시간 5분');
  assert.equal(formatMinutes(125), '2시간 5분');
});

test('formatHms: 잘못된 입력은 빈 문자열', () => {
  for (const v of ['90', '', null, undefined, NaN, Infinity, -Infinity, -0.5, {}, [], true]) {
    assert.equal(formatHms(v), '', String(v));
  }
});

test('formatHms: 음수는 앞에 -를 붙인다', () => {
  assert.equal(formatHms(-65), '-0:01:05');
});

test('formatHms: null은 빈 문자열', () => {
  assert.equal(formatHms(null), '');
});

test('formatHms: 경계값 변환', () => {
  const cases = [[0, '0:00:00'], [59, '0:00:59'], [60, '0:01:00'], [3599, '0:59:59'], [3600, '1:00:00'], [3723, '1:02:03'], [86400, '24:00:00']];
  for (const [n, expected] of cases) assert.equal(formatHms(n), expected, String(n));
});

test('formatHms: 소수는 내림', () => {
  assert.equal(formatHms(59.9), '0:00:59');
  assert.equal(formatHms(0.9), '0:00:00');
  assert.equal(formatHms(3599.999), '0:59:59');
});

test('formatHms: 아주 큰 값', () => {
  assert.equal(formatHms(360000), '100:00:00');
  assert.equal(formatHms(35999999), '9999:59:59');
  assert.equal(formatHms(1e21), '277777777777777777:46:40');
});

test('formatHms: 같은 입력은 같은 결과', () => {
  assert.equal(formatHms(3723), '1:02:03');
  assert.equal(formatHms(3723), '1:02:03');
});
