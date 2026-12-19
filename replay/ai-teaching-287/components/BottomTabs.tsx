import Link from 'next/link';
import { UI_TEXT } from '../lib/ui-text';
import { FeedbackButton } from './FeedbackButton';
import { Icon } from './Icon';

// 모바일 하단 탭: 같은 모양의 4칸(배우기·용어·내 진도·의견 보내기). 1024px 이상에서는 CSS로 숨깁니다.
// 칸마다 Phosphor 아이콘(위)과 글자(아래). 지금 탭은 아이콘 fill + 글자 ink, 나머지는 regular + sub 색이에요.
// 세 탭 모두 화면 링크예요: 배우기 → 홈(/)·레슨, 용어 → /glossary, 내 진도 → /progress. 지금 탭은 PageFrame의 tab으로 받아요.
// '의견 보내기'는 화면 이동이 아니라 시트를 여는 버튼이라 aria-current가 없어요(docs/PROJECT_PLAN.md 피드백 절).

export type TabId = 'learn' | 'glossary' | 'progress';

export const TAB_ICONS = {
  learn: 'book-open',
  glossary: 'text-aa',
  progress: 'chart-line-up',
  feedback: 'chat-circle-text',
} as const;

export const TABS: { id: TabId; label: string; href: string }[] = [
  { id: 'learn', label: UI_TEXT.tabs.learn, href: '/' },
  { id: 'glossary', label: UI_TEXT.tabs.glossary, href: '/glossary' },
  { id: 'progress', label: UI_TEXT.tabs.progress, href: '/progress' },
];

export function BottomTabs({ current = 'learn' }: { current?: TabId }) {
  return (
    <nav className="tabs" aria-label={UI_TEXT.tabs.label}>
      {TABS.map((tab) => {
        const on = tab.id === current;
        const inner = (
          <>
            <Icon name={TAB_ICONS[tab.id]} weight={on ? 'fill' : 'regular'} />
            <span className="tab-label">{tab.label}</span>
          </>
        );
        return (
          // 미리 받지 않아요: 첫 화면 요청 예산(docs/QUALITY.md, scripts/screens/a11y.mjs BUDGET)을 지켜요.
          <Link key={tab.id} href={tab.href} prefetch={false} className="tab" aria-current={on ? 'page' : undefined}>
            {inner}
          </Link>
        );
      })}
      <FeedbackButton className="tab tab-feedback" entry="tabs">
        <Icon name={TAB_ICONS.feedback} weight="regular" />
        <span className="tab-label">{UI_TEXT.feedback.open}</span>
      </FeedbackButton>
    </nav>
  );
}
