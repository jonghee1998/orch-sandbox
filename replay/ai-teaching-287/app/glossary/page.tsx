import type { Metadata } from 'next';
import { GlossaryList } from '../../components/GlossaryList';
import { ModuleToc } from '../../components/ModuleToc';
import { PageFrame } from '../../components/PageFrame';
import { glossaryEntries, glossaryModules } from '../../lib/glossary-page';
import { firstLessonByModule } from '../../lib/home';
import { loadGlossary, loadLessons, loadModules } from '../../lib/lesson-files';
import { UI_TEXT } from '../../lib/ui-text';

// 용어 화면(정적): content/glossary.json 용어 전체를 가나다순으로, 맨 위에 장 거르기와 글자 검색.
// 거르기는 브라우저에서만 해요(GlossaryList, 서버 호출 없음). 용어마다 처음 나오는 레슨 링크가 있어요.
// 데스크톱·모바일 모두 PageFrame 틀이고, 하단 탭은 '용어'가 지금 탭이에요.
export const dynamic = 'force-static';

const t = UI_TEXT.glossary;

export const metadata: Metadata = {
  title: t.title,
  description: t.lede,
};

export default function GlossaryPage() {
  const lessons = loadLessons();
  const entries = glossaryEntries(
    loadGlossary(),
    lessons.map((l) => ({ id: l.id, title: l.title, terms: l.terms })),
  );
  return (
    <PageFrame
      tab="glossary"
      toc={<ModuleToc modules={loadModules()} first={firstLessonByModule(lessons.map((l) => l.id))} />}
      rail={
        <>
          <h2>{t.railTitle}</h2>
          {t.railBody.map((line) => (
            <p key={line}>{line}</p>
          ))}
        </>
      }
    >
      <h1>{t.title}</h1>
      <p className="lede">{t.lede}</p>
      <GlossaryList entries={entries} modules={glossaryModules(entries)} />
    </PageFrame>
  );
}
