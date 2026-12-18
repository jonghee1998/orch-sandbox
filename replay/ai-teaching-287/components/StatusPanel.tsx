import Link from 'next/link';
import type { ReactNode } from 'react';
import { SITE_NAME } from '../lib/site';
import { STATUS_LINKS, STATUS_TEXT } from '../lib/status-text';
import { UI_TEXT } from '../lib/ui-text';
import { StatusFeedbackHost } from './StatusFeedbackHost';
import { StatusFeedbackLine } from './StatusFeedbackLine';

// 빈 화면·오류 화면·'저장 준비 중' 안내 카드(계정 화면과 같은 .card 모양, 새 디자인 없음).
// 훅을 쓰지 않아 서버·클라이언트 컴포넌트 어디서나 그릴 수 있어요. 오류 내용은 받지도 보여 주지도 않아요.
// 먼저 할 일(actions, 예: '다시 해 보기')이 있으면 맨 위에, 그다음 '처음 화면'·'레슨 목록', 끝에 '의견 보내기'
// (StatusFeedbackLine — 의견 시트를 여는 본문 글자 버튼. 시트 호스트는 SiteHeader 또는 StatusShell이 하나만 그려요).

export function StatusPanel({
  title,
  lede,
  note,
  actions,
}: {
  title: string;
  lede: string;
  note?: string;
  actions?: ReactNode;
}) {
  const t = STATUS_TEXT.links;
  return (
    <>
      <h1>{title}</h1>
      <p className="lede">{lede}</p>
      {note ? <p className="hint">{note}</p> : null}
      {actions}
      <Link className={actions ? 'btn outline' : 'btn'} href={STATUS_LINKS.home}>
        {t.home}
      </Link>
      <Link className="btn outline" href={STATUS_LINKS.lessons}>
        {t.lessons}
      </Link>
      <StatusFeedbackLine />
    </>
  );
}

/**
 * 오류 화면 틀(클라이언트에서도 그려요). 공용 SiteHeader는 서버에서 content 파일을 읽어서
 * 오류 화면(app/error·global-error)에서는 쓸 수 없어요 — 사이트 이름만 있는 머리를 둬요(의견 진입점 없음).
 * 본문 '의견 보내기'가 열 시트는 StatusFeedbackHost(클라이언트, Suspense 안 FeedbackHost)가 그려요.
 */
export function StatusShell({ children }: { children: ReactNode }) {
  return (
    <>
      <a className="skip" href="#main">
        {UI_TEXT.frame.skip}
      </a>
      <header className="mast">
        <div className="mast-in">
          <a className="brand" href="/" aria-label={`${SITE_NAME} — ${UI_TEXT.header.homeLabel}`}>
            {SITE_NAME}
          </a>
        </div>
      </header>
      <main id="main" className="center">
        <div className="card">{children}</div>
      </main>
      <StatusFeedbackHost />
    </>
  );
}
