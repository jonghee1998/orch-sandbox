import type { Metadata } from 'next';
import { HomeStart, ModuleCount } from '../../components/HomeProgress';
import { Icon } from '../../components/Icon';
import { ModuleIntroView } from '../../components/ModuleIntroView';
import { ModuleToc } from '../../components/ModuleToc';
import { PageFrame } from '../../components/PageFrame';
import { ProgressLoginNote } from '../../components/ProgressLoginNote';
import { firstLessonByModule, moduleStats } from '../../lib/home';
import { loadLessons, loadModules } from '../../lib/lesson-files';
import { UI_TEXT, chapterLabel } from '../../lib/ui-text';

// 내 진도(정적, 로그인 여부와 관계없이 열려요): 홈의 진도 부품(HomeStart·ModuleCount)을 그대로 써요.
// 둘 다 브라우저 저장값('ait:')이나 로그인 뒤 /api/me/*를 클라이언트에서 읽어요 — 서버 세션을 읽지 않아 정적 생성이 그대로예요.
// - '이어서 하기'(저장값이 없으면 '시작하기')
// - 장마다 promise 한 문장, '레슨 N개 · 약 M분', 막대와 'n/전체'(ModuleIntroView — 홈과 같은 장 소개)
// - 로그인하지 않았으면 '로그인하면 다른 기기에서도 이어서 볼 수 있어요' 한 줄과 로그인 링크(ProgressLoginNote)
// 검색 로봇은 들어가지 않아요(robots noindex + robots.txt Disallow).
export const dynamic = 'force-static';

const t = UI_TEXT.progress;

export const metadata: Metadata = {
  title: t.title,
  robots: { index: false },
};

export default function ProgressPage() {
  const modules = loadModules();
  const lessons = loadLessons();
  const lessonIds = lessons.map((l) => l.id);
  const titles = Object.fromEntries(lessons.map((l) => [l.id, l.title]));
  const first = firstLessonByModule(lessonIds);
  const stats = moduleStats(lessons);
  return (
    <PageFrame
      tab="progress"
      toc={<ModuleToc modules={modules} first={first} />}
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
      <ProgressLoginNote />
      <HomeStart lessonIds={lessonIds} titles={titles} arrow={<Icon name="arrow-right" />} />

      <section className="modules" aria-labelledby="progress-chapters">
        <div className="sec">
          <h2 id="progress-chapters">{t.chaptersTitle}</h2>
        </div>
        <p className="sec-lede">{t.chaptersLede}</p>
        <ol>
          {modules.map((m) => {
            const has = first.has(m.id);
            return (
              <li key={m.id} className={has ? 'open' : undefined}>
                <b className="num">{chapterLabel(m.id)}</b>
                <ModuleIntroView module={m} stats={stats.get(m.id)}>
                  {has ? <ModuleCount module={m.id} lessonIds={lessonIds} /> : null}
                </ModuleIntroView>
                {has ? null : <span className="soon">{UI_TEXT.home.soon}</span>}
              </li>
            );
          })}
        </ol>
      </section>
    </PageFrame>
  );
}
