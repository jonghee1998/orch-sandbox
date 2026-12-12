import type { ReactNode } from 'react';
import { FeedbackButton } from '../../../components/FeedbackButton';
import { isLessonV3, type Lesson, type Level } from '../../../lib/curriculum';
import { levelView, v3Practice } from '../../../lib/lesson-view';
import type { Profile, Providers } from '../../../lib/providers';
import { UI_TEXT } from '../../../lib/ui-text';
import { displayUnverified } from '../../../lib/unverified';
import { LessonV3View, practiceExtra } from './LessonV3View';
import { PracticeSection } from './PracticeSection';
import { QuizSection } from './QuizSection';

// 레슨 본문 중 수준·내 AI에 따라 바뀌는 부분(훅 없음).
// LessonFromQuery(클라이언트, ?level·?ai)와 page의 Suspense fallback(beginner0·AI 미선택)이 같이 써요.
// 수준과 무관한 도식·3줄 요약은 서버에서 그려 slot으로 받아요(시안 순서: lede → 도식 → 요약 → 설명).
// 형식 3(format 3) 레슨은 LessonV3View가 그려요(이름표 없는 도입 문단 → 부탁 비교 → 목차 → 덧붙임 → 소제목 → 자주 하는 실수 → 실습 → 체크).
//   자주 하는 실수·체크가 0개면 그 칸을 그리지 않아요(체크가 없으면 QuizSection도 넘기지 않아요). 실습의 따라 하기(walkthrough)는 실습 칸 안 공통 단계 뒤에 그려요(연습용 터미널 practice.terminal이 있으면 그 앞에 '먼저 여기서 연습해요' + 터미널, 따라 하기에는 '내 컴퓨터에서 해 보기' 제목).
//   도식은 소제목 안에 들어가서 서버가 소제목 자리별로 그린 diagrams를 받아요. 3줄 요약·알아두기·예시 자료 칸은 없어요.
// '이해 안 돼요'는 의견 보내기 시트를 종류 '이해 안 돼요'로 미리 고른 채 열어요 — 첨부 수준·AI는 이 본문이 적용한 level·profile이에요.
// 실습 칸은 PracticeSection(형식 3은 practice가 있을 때만 — 없으면 '실습' 칸 없이 체크로 넘어가요)(클라이언트, 고른 AI 하나만 — 탭에서 고른 값은 브라우저에 기억)이 그려요.
// 확인 문제는 QuizSection(클라이언트, 고르면 바로 채점)이 그리고, 레슨·수준이 바뀌면 key로 처음부터 다시 그려요.

export type LessonBodyProps = {
  lesson: Lesson;
  level: Level;
  profile: Profile | null;
  providers: Providers;
  diagram?: ReactNode;
  summary?: ReactNode;
  /** 형식 3: 소제목 원래 자리(index) → 도식(서버에서 그림) */
  diagrams?: Record<number, ReactNode>;
  /** 퀴즈 결과를 저장할지(실제 레슨 LessonFromQuery만 켜요. Suspense fallback은 저장하지 않아요). */
  record?: boolean;
};

const t = UI_TEXT.lesson;
const t3 = UI_TEXT.lessonV3;
/** 그릴 때만 TODO 표시를 지워요(원본은 그대로). */
const u = (s: string) => displayUnverified(s).text;

function Stuck({ lesson, level, profile }: { lesson: Lesson; level: Level; profile: Profile | null }) {
  return (
    <div className="stuck">
      <FeedbackButton className="ghost" entry="lesson" kind="confused" context={{ lessonId: lesson.id, level, profile }}>
        {t.stuck}
      </FeedbackButton>
      <span id="stuck-hint">{t.stuckHint}</span>
    </div>
  );
}

export function LessonBody({ lesson, level, profile, providers, diagram, summary, diagrams, record = false }: LessonBodyProps) {
  if (isLessonV3(lesson)) {
    return (
      <LessonV3View
        lesson={lesson}
        level={level}
        diagrams={diagrams}
        stuck={<Stuck lesson={lesson} level={level} profile={profile} />}
        practice={
          lesson.practice ? (
            <PracticeSection
              practice={v3Practice(lesson.practice)}
              profile={profile}
              providers={providers}
              title={t3.practice}
              extra={practiceExtra(lesson.practice)}
            />
          ) : null
        }
        quiz={
          lesson.quiz.length > 0 ? (
            <QuizSection key={`${lesson.id}:${level}`} lessonId={lesson.id} level={level} quiz={lesson.quiz} record={record} title={t3.quiz} />
          ) : null
        }
      />
    );
  }

  const v = levelView(lesson, level);
  return (
    <>
      <p className="lede">{u(v.lede)}</p>
      {diagram}
      {summary}

      <section aria-labelledby="body-title">
        <div className="sec">
          <h2 id="body-title">{t.body}</h2>
        </div>
        {v.body.map((p, i) => (
          <p key={i}>{u(p)}</p>
        ))}
        <div className="note">
          <b>{t.note}</b>
          {u(v.misconception)}
        </div>
        <Stuck lesson={lesson} level={level} profile={profile} />
      </section>

      <PracticeSection practice={v.practice} profile={profile} providers={providers} />

      <QuizSection key={`${lesson.id}:${level}`} lessonId={lesson.id} level={level} quiz={v.quiz} record={record} />
    </>
  );
}
