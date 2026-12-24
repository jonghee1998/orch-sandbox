// 용어 화면(/glossary)의 순수 계산: 가나다순 정렬, 처음 나오는 레슨 찾기, 장 거르기·글자 검색.
// 파일 읽기 없음 — app/glossary/page.tsx가 용어·레슨을 읽어 넘기고, 거르기는 브라우저에서만 해요(서버 호출 없음).

import type { Glossary } from './glossary.ts';
import { lessonNumber, sortLessonIds } from './lesson-page.ts';

export type GlossaryEntry = {
  id: string;
  word: string;
  short: string;
  analogy: string;
  module: number;
  /** 처음 나오는 레슨(없으면 null) */
  lesson: { id: string; number: string; title: string } | null;
};

type LessonRef = { id: string; title: string; terms?: readonly string[] };

const collator = new Intl.Collator('ko', { sensitivity: 'base', numeric: true });

/**
 * 용어마다 처음 나오는 레슨을 붙이고 가나다순으로 정렬해요.
 * 처음 나오는 레슨 = 레슨 순서(1-1, 1-2, …)에서 terms에 그 용어가 있는 첫 레슨.
 * 어느 레슨에도 없으면 용어의 장(module)의 첫 레슨, 그것도 없으면 null.
 */
export function glossaryEntries(glossary: Glossary, lessons: readonly LessonRef[]): GlossaryEntry[] {
  const byId = new Map(lessons.map((l) => [l.id, l]));
  const ordered = sortLessonIds([...byId.keys()]).map((id) => byId.get(id)!);
  const firstUse = new Map<string, LessonRef>();
  const firstOfModule = new Map<number, LessonRef>();
  for (const l of ordered) {
    const mod = Number(l.id.split('-')[0]);
    if (!firstOfModule.has(mod)) firstOfModule.set(mod, l);
    for (const t of l.terms ?? []) if (!firstUse.has(t)) firstUse.set(t, l);
  }
  return glossary
    .map((t) => {
      const l = firstUse.get(t.id) ?? firstOfModule.get(t.module) ?? null;
      return {
        id: t.id,
        word: t.word,
        short: t.short,
        analogy: t.analogy,
        module: t.module,
        lesson: l ? { id: l.id, number: lessonNumber(l.id), title: l.title } : null,
      };
    })
    .sort((a, b) => collator.compare(a.word, b.word) || a.id.localeCompare(b.id));
}

export type GlossaryFilter = {
  /** 0이면 모든 장 */
  module: number;
  query: string;
};

export const ALL_MODULES = 0;

const norm = (s: string) => s.normalize('NFC').toLowerCase().replace(/\s+/g, '');

/** 장 거르기와 글자 검색(용어·설명에서, 띄어쓰기·대소문자 무시). 순서는 그대로예요. */
export function filterGlossary(entries: readonly GlossaryEntry[], filter: GlossaryFilter): GlossaryEntry[] {
  const q = norm(filter.query ?? '');
  return entries.filter((e) => {
    if (filter.module !== ALL_MODULES && e.module !== filter.module) return false;
    if (!q) return true;
    return norm(e.word).includes(q) || norm(e.short).includes(q);
  });
}

/** 거르기 칸에 보일 장 번호(용어가 있는 장만, 오름차순) */
export function glossaryModules(entries: readonly GlossaryEntry[]): number[] {
  return [...new Set(entries.map((e) => e.module))].sort((a, b) => a - b);
}
