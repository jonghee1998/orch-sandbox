import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { Diagram } from '../../../components/Diagram';
import { Icon } from '../../../components/Icon';
import { KeepQueryLink } from '../../../components/KeepQueryLink';
import { PageFrame } from '../../../components/PageFrame';
import { TocLesson } from '../../../components/TocLesson';
import { isLessonV3, type Lesson, type Module } from '../../../lib/curriculum';
import type { Term } from '../../../lib/glossary';
import { loadGlossary, loadLessons, loadModules, loadProviders } from '../../../lib/lesson-files';
import { lessonNumber } from '../../../lib/lesson-page';
import { DEFAULT_LEVEL, lessonNeighbors } from '../../../lib/lesson-view';
import { OG_IMAGE, lessonDescription } from '../../../lib/seo';
import { SITE_NAME } from '../../../lib/site';
import { UI_TEXT, chapterLabel } from '../../../lib/ui-text';
import { displayUnverified } from '../../../lib/unverified';
import { LessonBody } from './LessonBody';
import { LessonFromQuery } from './LessonFromQuery';
import { LessonMeta } from './LessonV3View';

// 레슨 화면(정적 생성, 13개). 서버 page는 주소의 쿼리(?level·?ai)를 읽지 않아요.
// 수준과 무관한 부분(머리 장 이름·진도·제목·도식·3줄 요약·목차·용어 패널·이전/다음)은 여기서(형식 3은 요약 없이 소제목별 도식,
// 제목 위 레슨 번호·진도 점 대신 제목 아래 메타 한 줄 '<장 제목> · 읽는 데 N분 · 실습 있음|없음'),
// 수준·내 AI에 따라 바뀌는 부분은 LessonFromQuery(클라이언트, Suspense)에서 그려요.
// '내 AI' 시트(SiteHeader → AiSheetHost)와 본문은 같은 훅(useLearnerSettings: 유효한 쿼리 > 저장값 > 기본값)을 읽어요.
// 시트는 실습 칸 위 한 줄의 '바꾸기'·'고르기'(LessonBody → AiSheetButton)로 열어요.
// 진도: 목차 줄(TocLesson)은 끝까지 본 레슨에 표시, seen·done·퀴즈 기록은 LessonFromQuery 쪽(실제 레슨)에서만 해요
// (Suspense fallback의 LessonBody는 기록하지 않아요).

export const dynamicParams = false;

type Params = { lesson: string };

export function generateStaticParams(): Params[] {
  return loadLessons().map((l) => ({ lesson: l.id }));
}

export async function generateMetadata({ params }: { params: Promise<Params> }): Promise<Metadata> {
  const { lesson: id } = await params;
  const lesson = loadLessons().find((l) => l.id === id);
  if (!lesson) return {};
  // 제목은 레이아웃 틀('OO · AI 전문가 교육자료')을 타고, 설명은 3줄 요약 첫 줄(형식 3은 '왜 중요한가요' 첫 문단)이에요.
  const description = lessonDescription(lesson);
  const url = `/learn/${lesson.id}`;
  return {
    title: lesson.title,
    description,
    alternates: { canonical: url },
    openGraph: { type: 'article', locale: 'ko_KR', siteName: SITE_NAME, title: `${lesson.title} · ${SITE_NAME}`, description, url, images: [OG_IMAGE] },
    twitter: { card: 'summary_large_image', title: `${lesson.title} · ${SITE_NAME}`, description, images: [OG_IMAGE] },
  };
}

const t = UI_TEXT.lesson;

function Toc({ lesson, lessons, modules, firstOf }: { lesson: Lesson; lessons: Lesson[]; modules: Module[]; firstOf: Map<number, string> }) {
  const mod = modules.find((m) => m.id === lesson.module);
  const inChapter = lessons.filter((l) => l.module === lesson.module);
  const others = modules.filter((m) => m.id > lesson.module);
  return (
    <>
      <p className="ct">{`${chapterLabel(lesson.module)} · ${mod?.title ?? ''}`}</p>
      <ol>
        {inChapter.map((l) => (
          <TocLesson key={l.id} lessonId={l.id} current={l.id === lesson.id} mark={<Icon name="check" weight="bold" />}>
            <b>{lessonNumber(l.id)}</b>
            {l.id === lesson.id ? (
              <span aria-current="page">{l.title}</span>
            ) : (
              // 목차 링크는 미리 받지 않아요(첫 화면 요청 수 — docs/QUALITY.md). 이전·다음 링크는 그대로 미리 받아요.
              <KeepQueryLink href={`/learn/${l.id}`} prefetch={false}>
                {l.title}
              </KeepQueryLink>
            )}
          </TocLesson>
        ))}
      </ol>
      {others.length > 0 ? (
        <>
          <p className="ct">{t.tocNext}</p>
          <ol>
            {others.map((m) => {
              const first = firstOf.get(m.id);
              return (
                <li key={m.id}>
                  <b>{m.id}</b>
                  {first ? (
                    <KeepQueryLink href={`/learn/${first}`} prefetch={false}>
                      {m.title}
                    </KeepQueryLink>
                  ) : (
                    m.title
                  )}
                </li>
              );
            })}
          </ol>
        </>
      ) : null}
    </>
  );
}

function Terms({ terms }: { terms: Term[] }) {
  return (
    <dl>
      {terms.map((term) => (
        <div key={term.id}>
          <dt>{displayUnverified(term.word).text}</dt>
          <dd>
            {displayUnverified(term.short).text} <span className="analogy">{displayUnverified(term.analogy).text}</span>
          </dd>
        </div>
      ))}
    </dl>
  );
}

export default async function LessonPage({ params }: { params: Promise<Params> }) {
  const { lesson: id } = await params;
  const lessons = loadLessons();
  const lesson = lessons.find((l) => l.id === id);
  if (!lesson) notFound();

  const modules = loadModules();
  const providers = loadProviders();
  const glossary = loadGlossary();
  const mod = modules.find((m) => m.id === lesson.module);
  const ids = lessons.map((l) => l.id);
  const { prev, next } = lessonNeighbors(ids, lesson.id);
  const byId = new Map(lessons.map((l) => [l.id, l]));
  const firstOf = new Map<number, string>();
  for (const l of lessons) if (!firstOf.has(l.module)) firstOf.set(l.module, l.id);
  const terms = lesson.terms.map((tid) => glossary.find((g) => g.id === tid)).filter((g): g is Term => Boolean(g));

  // 형식 3: 3줄 요약 칸이 없고, 도식은 소제목 안(소제목 원래 자리별로 서버에서 그려 넘겨요).
  const shared = isLessonV3(lesson)
    ? {
        lesson,
        providers,
        diagrams: Object.fromEntries(
          lesson.sections.flatMap((s, i) => (s.diagram ? [[i, <Diagram key={i} diagram={s.diagram} lessonId={lesson.id} />]] : [])),
        ),
      }
    : {
        lesson,
        providers,
        diagram: lesson.diagram ? <Diagram diagram={lesson.diagram} lessonId={lesson.id} /> : null,
        summary: (
          <div className="sum">
            <h2>{t.summary}</h2>
            <ol>
              {lesson.summary.map((s, i) => (
                <li key={i}>{displayUnverified(s).text}</li>
              ))}
            </ol>
          </div>
        ),
      };
  const chapterTitle = `${chapterLabel(lesson.module)} ${mod?.title ?? ''}`.trim();
  const toc = <Toc lesson={lesson} lessons={lessons} modules={modules} firstOf={firstOf} />;

  return (
    <PageFrame
      chapter={{ label: chapterLabel(lesson.module), title: mod?.title ?? '' }}
      toc={toc}
      rail={
        terms.length > 0 ? (
          <>
            <h2>{t.termsTitle}</h2>
            <Terms terms={terms} />
          </>
        ) : null
      }
    >
      <article className="lesson">
        {/* 제목 위 작은 라벨(레슨 번호·진도 점, eyebrow)은 그리지 않아요(레슨 본문 v3). 형식 3은 제목 아래 메타 한 줄로 대신해요. */}

        <details className="mtoc">
          <summary>
            <Icon name="list" />
            {`${t.tocOpen} · ${chapterLabel(lesson.module)} ${mod?.title ?? ''}`}
          </summary>
          <nav aria-label={UI_TEXT.frame.toc} className="mtoc-in">
            {toc}
          </nav>
        </details>

        <h1>{lesson.title}</h1>
        {isLessonV3(lesson) ? <LessonMeta lesson={lesson} chapter={chapterTitle} /> : null}

        <Suspense fallback={<LessonBody {...shared} level={DEFAULT_LEVEL} profile={null} />}>
          <LessonFromQuery {...shared} />
        </Suspense>

        {terms.length > 0 ? (
          <section className="mterms" aria-labelledby="mterms-title">
            <div className="sec">
              <h2 id="mterms-title">{t.termsTitle}</h2>
            </div>
            <Terms terms={terms} />
          </section>
        ) : null}

        <nav className="next" aria-label={`${t.prev} · ${t.next}`}>
          {prev ? (
            <KeepQueryLink className="back" href={`/learn/${prev}`}>
              <Icon name="arrow-left" />
              {`${lessonNumber(prev)} ${byId.get(prev)?.title ?? ''}`}
            </KeepQueryLink>
          ) : (
            <span />
          )}
          {next ? (
            <KeepQueryLink className="go" href={`/learn/${next}`}>
              {`${t.next}: ${lessonNumber(next)} ${byId.get(next)?.title ?? ''}`}
              <Icon name="arrow-right" />
            </KeepQueryLink>
          ) : (
            <KeepQueryLink className="go" href="/">
              {t.lastLesson}
              <Icon name="arrow-right" />
            </KeepQueryLink>
          )}
        </nav>
      </article>
    </PageFrame>
  );
}
