// 홈 화면 계산. 순수 TypeScript(JSX·파일 읽기 없음).

import { isLessonV3, type Lesson } from './curriculum.ts';
import { continueLessonId, isSeen } from './learning-progress.ts';
import type { Progress } from './learner-validate.ts';
import { lessonKey, sortLessonIds } from './lesson-page.ts';
import { v3ReadingMinutes } from './lesson-view.ts';
import { UI_TEXT } from './ui-text.ts';

/** 레슨 id 목록에서 모듈마다 첫 레슨 id(숫자 순서로 가장 앞). 레슨이 없는 모듈은 빠져요. */
export function firstLessonByModule(ids: readonly string[]): Map<number, string> {
  const best = new Map<number, [number, string]>();
  for (const id of ids) {
    const k = lessonKey(id);
    if (!k) continue;
    const cur = best.get(k[0]);
    if (!cur || k[1] < cur[0]) best.set(k[0], [k[1], id]);
  }
  return new Map([...best].map(([mod, [, id]]) => [mod, id]));
}

/** 장 하나의 레슨 수와 읽는 시간 합(분) */
export type ModuleStats = { lessons: number; minutes: number };

/**
 * 장마다 레슨 수와 분: 그 장 형식 3 레슨의 v3ReadingMinutes(이미 올림)를 그대로 더해요.
 * 레슨이 없는 장은 빠져요.
 */
export function moduleStats(lessons: readonly Lesson[]): Map<number, ModuleStats> {
  const out = new Map<number, ModuleStats>();
  for (const l of lessons) {
    const cur = out.get(l.module) ?? { lessons: 0, minutes: 0 };
    cur.lessons += 1;
    if (isLessonV3(l)) cur.minutes += v3ReadingMinutes(l);
    out.set(l.module, cur);
  }
  return out;
}

/** 장 메타 한 줄 '레슨 N개 · 약 M분' */
export function chapterMeta(lessonCount: number, minutes: number): string {
  return UI_TEXT.home.moduleMeta(lessonCount, minutes);
}

// ---------- 홈 '배울 순서'의 장별 레슨 목록(시안 A) ----------

/** 접힌 상태에서 장마다 보이는 레슨 수 */
export const HOME_LESSONS_VISIBLE = 3;

export type HomeLesson = { id: string; title: string };

/** 레슨 id→제목에서 장마다 레슨 목록(레슨 번호 순서: 5-10이 5-9 뒤). 형식이 틀린 id는 빠져요. */
export function lessonsByModule(titles: Readonly<Record<string, string>>): Map<number, HomeLesson[]> {
  const out = new Map<number, HomeLesson[]>();
  for (const id of sortLessonIds(Object.keys(titles))) {
    const mod = lessonKey(id)![0];
    const list = out.get(mod) ?? [];
    list.push({ id, title: titles[id] });
    out.set(mod, list);
  }
  return out;
}

/** 레슨 줄 표시: 본 레슨(흐리게)과 이어서 할 레슨(굵게). */
export type HomeLessonMarks = { seen: ReadonlySet<string>; current: string };

/**
 * 저장값이 있고 진도를 읽었고 본 레슨이 하나라도 있을 때만 표시를 돌려줘요.
 * 아니면(저장값 없음, 진도 읽는 중, 하나도 안 봄) null — 흐림·굵게 없이 목록만 보여요.
 */
export function homeLessonMarks(hasSettings: boolean, progress: Progress | null, lessonIds: readonly string[]): HomeLessonMarks | null {
  if (!hasSettings || !progress) return null;
  const seen = new Set(lessonIds.filter((id) => isSeen(progress[id])));
  if (seen.size === 0) return null;
  const current = continueLessonId(progress, lessonIds);
  return current ? { seen, current } : null;
}
