import Link from 'next/link';
import { Suspense } from 'react';
import { AccountLink } from './AccountLink';
import { AiChangeButton, AiPill } from './AiPill';
import { AiSheetHost } from './AiSheetHost';
import { HeaderFeedback } from './FeedbackButton';
import { FeedbackHost } from './FeedbackHost';
import { MyAiControl } from './MyAiControl';
import { loadProviders } from '../lib/lesson-files';
import { SITE_NAME } from '../lib/site';
import { UI_TEXT } from '../lib/ui-text';
import { Icon } from './Icon';
import { TABS, type TabId } from './BottomTabs';

// 상단 고정 머리(docs/design/comp-account-topbar.png).
// 루트 layout은 지금 보는 레슨을 모르므로 페이지가 chapter를 넘겨 그립니다.
// 데스크톱(1024px 이상): '내 AI' 알약·'바꾸기'는 MyAiControl(클라이언트, Suspense)이 그려요 — 주소의 ?level·?ai > 저장값 > 기본값으로 보이고,
// 누르면 '내 AI' 시트가 열려요. 정적 HTML에는 fallback(미선택 알약)이 들어가요. 1023px 이하에서는 CSS로 숨겨요.
// '내 AI' 시트는 AiSheetHost(클라이언트, Suspense)가 한 번만 그리고, 알약·'바꾸기'와 레슨 실습 칸 위·/me의 버튼(AiSheetButton)이
// 같은 저장소(lib/ai-sheet.ts)로 열어요.
// 로그인 표시(AccountLink)는 클라이언트에서 /api/auth/me로 그려요 — 여기서는 세션을 읽지 않아요(정적 생성 유지).
// 모바일(1023px 이하): 알약·'바꾸기'는 숨기고, 계정·관리는 아이콘(사람·방패)으로 줄여 한 줄에 들어가요.
// '의견 보내기': 데스크톱은 '.me'의 글자 버튼, 모바일은 하단 탭이 없는 화면(hasBottomTabs 없음)만 상단 바 아이콘 버튼.
// 하단 탭이 있는 화면(PageFrame만 hasBottomTabs를 넘김)은 하단 탭 넷째 칸가 모바일 진입점이에요.
// 데스크톱(1024px 이상)은 하단 탭이 숨겨지므로 오른쪽 묶음 맨 앞에 '용어'·'내 진도' 글자 링크(.site-nav)를 둬요.
// 모바일에서는 CSS로 숨겨요(하단 탭이 진입점). 지금 화면은 PageFrame이 current로 넘겨 aria-current를 달아요.
// 의견 시트는 FeedbackHost(클라이언트, Suspense)가 한 번만 그려요.

export type Chapter = { label: string; title: string };

/** 알약 오른쪽 ▾ 아이콘 */
export const PillCaret = () => <Icon name="caret-down" />;

export function SiteHeader({
  chapter,
  hasBottomTabs = false,
  current,
}: {
  chapter?: Chapter;
  hasBottomTabs?: boolean;
  current?: TabId;
}) {
  const t = UI_TEXT.header;
  const providers = loadProviders();
  return (
    <header className="mast">
      <div className="mast-in">
        <Link className="brand" href="/" aria-label={`${SITE_NAME} — ${t.homeLabel}`}>
          {SITE_NAME}
        </Link>
        <span className="chap">
          {chapter ? (
            <>
              <b>{chapter.label}</b>
              {chapter.title}
            </>
          ) : null}
        </span>
        <div className="me">
          <nav className="site-nav" aria-label={UI_TEXT.tabs.label}>
            {TABS.filter((tab) => tab.id !== 'learn').map((tab) => (
              // 미리 받지 않아요: 첫 화면 요청 예산(docs/QUALITY.md)을 지켜요.
              <Link key={tab.id} href={tab.href} prefetch={false} aria-current={tab.id === current ? 'page' : undefined}>
                {tab.label}
              </Link>
            ))}
          </nav>
          <span className="sep site-nav-sep" aria-hidden="true" />
          <span className="label">{t.myAi}</span>
          <Suspense
            fallback={
              <>
                <AiPill caret={<PillCaret />} />
                <AiChangeButton />
              </>
            }
          >
            <MyAiControl providers={providers} caret={<PillCaret />} />
          </Suspense>
          <span className="sep" aria-hidden="true" />
          <HeaderFeedback hasBottomTabs={hasBottomTabs} icon={<Icon name="chat-circle-text" weight="duotone" />} />
          <span className="sep" aria-hidden="true" />
          <AccountLink
            userIcon={<Icon name="user-circle" weight="duotone" />}
            adminIcon={<Icon name="shield-check" weight="duotone" />}
          />
          <Suspense fallback={null}>
            <FeedbackHost providers={providers} closeIcon={<Icon name="x" />} />
          </Suspense>
          <Suspense fallback={null}>
            <AiSheetHost providers={providers} closeIcon={<Icon name="x" />} addIcon={<Icon name="plus" />} />
          </Suspense>
        </div>
      </div>
    </header>
  );
}
