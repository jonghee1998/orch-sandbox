// 본문 v3 문단 규칙 경고 목록 — `npm run content:v3-warnings`
// 형식 3 레슨 중 아직 본문 v3로 다시 쓰지 않은 레슨(V3_BODY_LESSONS 밖)의 문단 120자 초과·3문장 이상을 레슨별로 보여 줘요.
// 경고일 뿐이라 항상 0으로 끝나요. 장별 개편 때 고치고 그 레슨 id를 V3_BODY_LESSONS에 더해요.
import { isV3BodyLesson, v3BodyWarnings } from '../lib/lesson-style.ts';
import { loadLessons } from './content-check.mjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** 본문 v3 레슨이 아닌 형식 3 레슨마다 [id, 경고 목록] (경고가 있는 레슨만) */
export function v3WarningsByLesson(lessons) {
  return lessons
    .map(({ data }) => data)
    .filter((l) => !isV3BodyLesson(l))
    .map((l) => [String(l.id), v3BodyWarnings(l)])
    .filter(([, w]) => w.length > 0);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const rows = v3WarningsByLesson(loadLessons(root));
  for (const [id, w] of rows) console.log(`${id}: ${w.length}건`);
  console.log(`경고 레슨 ${rows.length}개, 경고 ${rows.reduce((n, [, w]) => n + w.length, 0)}건`);
  if (process.argv.includes('--detail')) for (const [, w] of rows) for (const e of w) console.log(e);
}
