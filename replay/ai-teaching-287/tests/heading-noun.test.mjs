// 소제목은 명사형으로 끝내요(사용자 확정 2026-12-07): 제목만 보고 주제가 바로 보이게.
// 문장형(~해요)·질문형(~나요?) 금지. 목차에 그대로 보이는 이름이라 짧고 구체적으로.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const lessons = readdirSync('content/lessons').flatMap((m) =>
  readdirSync(`content/lessons/${m}`).filter((f) => f.endsWith('.json')).map((f) => JSON.parse(readFileSync(`content/lessons/${m}/${f}`, 'utf8'))),
);

test('소제목은 명사형: ~요·~까·~다·~죠·물음표로 끝나지 않아요', () => {
  const bad = [];
  for (const l of lessons)
    for (const s of l.sections ?? []) {
      const t = (s.title ?? s.heading ?? '').trim();
      if (/(요|까|다|죠)[.!]?$|\?$/.test(t)) bad.push(`${l.id} ${t}`);
    }
  assert.deepEqual(bad, []);
});
