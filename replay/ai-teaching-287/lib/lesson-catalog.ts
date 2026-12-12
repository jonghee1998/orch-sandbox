// 서버 API(app/api/me/**)가 값을 검사할 때 쓰는 레슨 목록·요금제 목록(서버 전용, node:fs).
// 레슨 ID와 수준별 퀴즈 수 상한(지금 수와 PAST_QUIZ_COUNTS 중 큰 값)만 뽑아 한 번 읽고 기억한다. 'use client' 파일에서 불러오지 않는다.
// 배포 묶음에 content/**가 들어가도록 next.config.ts의 outputFileTracingIncludes가 /api/me/**에 content를 포함한다.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { LEVELS, type Level } from './curriculum.ts';
import type { LessonCatalog } from './learner-validate.ts';

let catalog: LessonCatalog | null = null;

/**
 * 예전에 더 많았던 퀴즈 수(레슨 → 수준별 문제 수). 문제 수를 줄여도 그 전에 브라우저·DB에 남은
 * 결과(예: total 3)가 검사(checkQuizResult: total ≤ 상한)와 이관(/api/me/import)에서 거부되지 않게
 * 상한을 max(지금 문제 수, 예전 문제 수)로 둔다. 레슨의 퀴즈를 줄일 때 여기에 예전 수를 더한다.
 */
export const PAST_QUIZ_COUNTS: Readonly<Record<string, Readonly<Partial<Record<Level, number>>>>> = Object.freeze({
  // Run #123 Step 3: 1-1을 2문제로 줄임(전에는 네 수준 모두 3문제)
  '1-1': { beginner0: 3, beginner: 3, intermediate: 3, advanced: 3 },
});
let providers: unknown = null;

const contentDir = () => join(process.cwd(), 'content');

export function lessonCatalog(): LessonCatalog {
  if (catalog) return catalog;
  const dir = join(contentDir(), 'lessons');
  const map = new Map<string, Record<Level, number>>();
  for (const d of readdirSync(dir, { withFileTypes: true })) {
    if (!d.isDirectory()) continue;
    for (const f of readdirSync(join(dir, d.name))) {
      if (!f.endsWith('.json')) continue;
      const lesson = JSON.parse(readFileSync(join(dir, d.name, f), 'utf8')) as {
        id?: unknown;
        byLevel?: Partial<Record<Level, { quiz?: unknown[] }>>;
        /** 형식 3: 모든 수준이 같은 체크 문제를 써요 */
        quiz?: unknown[];
      };
      if (typeof lesson.id !== 'string') continue;
      const counts = {} as Record<Level, number>;
      for (const level of LEVELS) {
        const quiz = Array.isArray(lesson.quiz) ? lesson.quiz : lesson.byLevel?.[level]?.quiz;
        const now = Array.isArray(quiz) ? quiz.length : 0;
        counts[level] = Math.max(now, PAST_QUIZ_COUNTS[lesson.id]?.[level] ?? 0);
      }
      map.set(lesson.id, counts);
    }
  }
  catalog = map;
  return catalog;
}

export function providerList(): unknown {
  if (providers) return providers;
  providers = JSON.parse(readFileSync(join(contentDir(), 'providers.json'), 'utf8'));
  return providers;
}
