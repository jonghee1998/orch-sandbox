import type { Metadata } from 'next';
import { FeedbackButton } from '../../components/FeedbackButton';
import { HomeStart } from '../../components/HomeProgress';
import { Icon } from '../../components/Icon';
import { SiteHeader } from '../../components/SiteHeader';
import { ABOUT } from '../../lib/about-text';
import { loadLessons } from '../../lib/lesson-files';
import { UI_TEXT } from '../../lib/ui-text';

// 소개 페이지(정적, DB 미사용). 문구는 lib/about-text.ts, 모양은 약관·처리방침과 같은 한 열 .page·.block.
// 끝의 '시작하기'는 홈과 같은 HomeStart라, 이미 설정을 저장한 사람에게는 '이어서 하기'로 보여요.
export const dynamic = 'force-static';

export const metadata: Metadata = {
  title: ABOUT.title,
  description: ABOUT.lede,
};

export default function AboutPage() {
  const lessons = loadLessons();
  const lessonIds = lessons.map((l) => l.id);
  const titles = Object.fromEntries(lessons.map((l) => [l.id, l.title]));
  return (
    <>
      <a className="skip" href="#main">
        {UI_TEXT.frame.skip}
      </a>
      <SiteHeader />
      <main id="main" className="page about">
        <h1>{ABOUT.title}</h1>
        <p className="lede">{ABOUT.lede}</p>

        <section className="block" aria-labelledby="about-who">
          <h2 id="about-who">{ABOUT.who.heading}</h2>
          {ABOUT.who.body.map((p) => (
            <p key={p} className="hint">
              {p}
            </p>
          ))}
        </section>

        <h2 className="about-sec">{ABOUT.pointsTitle}</h2>
        {ABOUT.points.map((pt, i) => (
          <section key={pt.heading} className="block" aria-labelledby={`about-point-${i + 1}`}>
            <h3 id={`about-point-${i + 1}`}>
              <span className="step" aria-hidden="true">
                {i + 1}
              </span>
              {pt.heading}
            </h3>
            {pt.body.map((p) => (
              <p key={p} className="hint">
                {p}
              </p>
            ))}
          </section>
        ))}

        <section className="block" aria-labelledby="about-made">
          <h2 id="about-made">{ABOUT.made.heading}</h2>
          {ABOUT.made.body.map((p) => (
            <p key={p} className="hint">
              {p}
            </p>
          ))}
        </section>

        <section className="block" aria-labelledby="about-contact">
          <h2 id="about-contact">{ABOUT.contact.heading}</h2>
          <p className="hint">
            {ABOUT.contact.before}
            <FeedbackButton entry="inline" className="textlink linkbtn">
              {ABOUT.contact.link}
            </FeedbackButton>
            {ABOUT.contact.after}
          </p>
        </section>

        <h2 className="about-sec">{ABOUT.startTitle}</h2>
        <HomeStart lessonIds={lessonIds} titles={titles} arrow={<Icon name="arrow-right" />} />
      </main>
    </>
  );
}
