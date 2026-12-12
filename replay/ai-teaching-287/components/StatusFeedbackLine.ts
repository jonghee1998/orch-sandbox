// 빈·오류·저장 준비 중 카드의 끝 줄 '계속 이러면 의견 보내기로 알려 주세요.'
// '의견 보내기'는 링크가 아니라 의견 시트를 여는 본문 글자 버튼(FeedbackButton entry 'inline', .linkbtn)이에요.
// 훅이 없고 'use client'도 없어 서버·클라이언트 어디서나 그려요. JSX 없이 createElement로 써서
// npm test(node)가 바로 렌더해 확인해요(tests/status-pages.test.mjs).

import { createElement as h } from 'react';
import { STATUS_TEXT } from '../lib/status-text.ts';
import { FeedbackButton } from './FeedbackButton.ts';

export function StatusFeedbackLine() {
  const t = STATUS_TEXT.links;
  return h(
    'p',
    { className: 'alt' },
    t.feedbackBefore,
    h(FeedbackButton, { entry: 'inline', className: 'linkbtn' }, t.feedback),
    t.feedbackAfter,
  );
}
