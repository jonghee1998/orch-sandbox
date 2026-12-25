import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { displayUnverified as d } from '../lib/unverified.ts';

const T = 'TODO(확인 필요)';

test('괄호+콜론 묶음', () => {
  assert.deepEqual(d(`새 대화를 열어요. (버튼 이름·위치: ${T})`), { text: '새 대화를 열어요.', unverified: true });
});
test('콜론 없는 괄호 묶음', () => {
  assert.deepEqual(d(`눌러요 (${T})`), { text: '눌러요', unverified: true });
});
test('기능·한도 묶음은 사라지고 앞 문장은 남음', () => {
  const r = d(`모델을 골라요. (고르는 곳·무료 요금제에서 고를 수 있는지: ${T}) 한도는 넉넉해요. (한도를 세는 방식·안내 문구·다시 쓸 수 있는 시간: ${T})`);
  assert.equal(r.text, '모델을 골라요. 한도는 넉넉해요.');
  assert.equal(r.unverified, true);
});
test('문장 중간·끝', () => {
  assert.equal(d(`위쪽 (위치: ${T}) 버튼을 눌러요.`).text, '위쪽 버튼을 눌러요.');
  assert.equal(d(`버튼을 눌러요 ${T}`).text, '버튼을 눌러요');
  assert.equal(d(`눌러요(${T}).`).text, '눌러요.');
});
test('전체가 TODO', () => {
  assert.deepEqual(d(T), { text: '', unverified: true });
});
test('TODO 없으면 그대로', () => {
  const s = '첫 줄\n\n  둘째   줄  ';
  assert.deepEqual(d(s), { text: s, unverified: false });
});
test('일반 괄호 보존', () => {
  assert.equal(d('맞춤 설정(Custom instructions)을 열어요.').text, '맞춤 설정(Custom instructions)을 열어요.');
  assert.equal(d(`맞춤 설정(Custom instructions)을 열어요. (위치: ${T})`).text, '맞춤 설정(Custom instructions)을 열어요.');
  assert.equal(d(`회사·학교 요금제(Team·Enterprise 등) ${T}`).text, '회사·학교 요금제(Team·Enterprise 등)');
});
test('providers.json 요금제 이름', () => {
  const p = JSON.parse(readFileSync(new URL('../content/providers.json', import.meta.url), 'utf8'));
  const labels = [];
  const walk = (v) => {
    if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === 'object') {
      if (typeof v.label === 'string' && 'paid' in v) labels.push(v.label);
      Object.values(v).forEach(walk);
    }
  };
  walk(p);
  const changed = labels.filter((l) => l.includes(T));
  assert.equal(changed.length, 5);
  const texts = changed.map((l) => d(l).text);
  for (const t of texts) assert.ok(!t.includes('TODO'));
  assert.ok(texts.includes('Go'));
  assert.ok(texts.includes('Google AI Pro'));
  assert.ok(texts.includes('회사·학교 요금제(Team·Enterprise 등)'));
});
test('content 전체 문자열에 적용하면 TODO·() 없음', () => {
  const strings = [];
  const walk = (v) => {
    if (typeof v === 'string') strings.push(v);
    else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === 'object') Object.values(v).forEach(walk);
  };
  const dir = (path) => {
    for (const f of readdirSync(path)) {
      const full = path + '/' + f;
      if (statSync(full).isDirectory()) dir(full);
      else if (f.endsWith('.json')) walk(JSON.parse(readFileSync(full, 'utf8')));
    }
  };
  dir(new URL('../content/lessons', import.meta.url).pathname);
  walk(JSON.parse(readFileSync(new URL('../content/providers.json', import.meta.url), 'utf8')));
  let n = 0;
  for (const s of strings) {
    if (!s.includes(T)) continue;
    n++;
    const { text } = d(s);
    assert.ok(!text.includes('TODO'), s);
    assert.ok(!text.includes('()'), s);
  }
  // 1~3장을 형식 3으로 옮기면서 레슨 속 TODO가 크게 줄었어요(3-4 AI별 차이 블록·요금제 이름 등). 남은 것만으로도 검사가 돌아야 해요.
  assert.ok(n > 5, `TODO 문자열 ${n}개`);
});
