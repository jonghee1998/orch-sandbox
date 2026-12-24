// 월 1회 내용 점검 도구의 피드백 수 — CI db 잡 전용(npm run test:db, DATABASE_URL 필요, 가짜 데이터).
// 규칙: 이 테스트만 쓰는 고유 레슨 id로 가짜 피드백을 넣고, 그 id의 개수만 확인·정리한다(전체 개수 세기 금지).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomInt } from 'node:crypto';
import { query, closeDb } from '../../lib/db.ts';
import { run } from '../../scripts/content-check.mjs';

const LESSON = `9-${900000 + randomInt(99999)}`; // 실제 레슨과 겹치지 않는 가짜 id

after(async () => {
  try {
    await query('DELETE FROM feedback WHERE lesson_id = $1', [LESSON]);
  } finally {
    await closeDb();
  }
});

test('DATABASE_URL이 있으면 레슨별 피드백 수를 종류별로 씀', async () => {
  for (const kind of ['confused', 'confused', 'other']) {
    await query('INSERT INTO feedback (kind, body, page, lesson_id) VALUES ($1, $2, $3, $4)', [
      kind,
      '가짜 의견',
      `/lessons/${LESSON}`,
      LESSON,
    ]);
  }
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'content-check-db-'));
  fs.mkdirSync(path.join(root, 'content', 'lessons', '9'), { recursive: true });
  fs.writeFileSync(path.join(root, 'content', 'lessons', '9', `${LESSON}.json`), JSON.stringify({ id: LESSON, title: '가짜' }));
  const out = path.join(root, 'review.md');
  const r = await run(['--root', root, '--out', out, '--today', '2026-12-04']);
  assert.equal(r.feedbackStatus, 'DB에서 읽음');
  const doc = fs.readFileSync(out, 'utf8');
  assert.ok(doc.includes(`| ${LESSON} | 가짜 | 0 | 없음 | — | 예 | 3 (confused 2, other 1) |`), doc);
  assert.ok(!doc.includes('가짜 의견'), '피드백 본문은 쓰지 않아요');
});
