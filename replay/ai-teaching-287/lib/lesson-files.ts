// 빌드 때 content/ 파일을 읽는 서버 전용 도우미(node:fs). 클라이언트 컴포넌트에서 불러오지 않아요.

import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { Lesson, Module } from './curriculum';
import type { Glossary } from './glossary';
import { sortLessonIds } from './lesson-page';
import type { Providers } from './providers';

const CONTENT = join(process.cwd(), 'content');
const readJson = <T,>(rel: string): T => JSON.parse(readFileSync(join(CONTENT, rel), 'utf8')) as T;

/** content/lessons/<모듈>/<id>.json 전부를 id 순서로 */
export function loadLessons(): Lesson[] {
  const dir = join(CONTENT, 'lessons');
  const byId = new Map<string, Lesson>();
  for (const d of readdirSync(dir, { withFileTypes: true })) {
    if (!d.isDirectory()) continue;
    for (const f of readdirSync(join(dir, d.name))) {
      if (!f.endsWith('.json')) continue;
      const lesson = readJson<Lesson>(`lessons/${d.name}/${f}`);
      byId.set(lesson.id, lesson);
    }
  }
  return sortLessonIds([...byId.keys()]).map((id) => byId.get(id)!);
}

export const loadModules = (): Module[] => readJson<Module[]>('curriculum.json');
export const loadGlossary = (): Glossary => readJson<Glossary>('glossary.json');
export const loadProviders = (): Providers => readJson<Providers>('providers.json');
