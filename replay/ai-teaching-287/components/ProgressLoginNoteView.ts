// 내 진도(/progress)의 로그인 안내 한 줄(훅 없음). JSX 없이 createElement로 써서 npm test(node)가 바로 렌더해 확인해요.
// 로그인했으면(auth 'in') 아무것도 안 그려요. 아직 모르면('unknown', 정적 HTML)·로그인 안 했으면 보여요.

import { createElement as h } from 'react';
import type { ProgressAuth } from '../lib/progress-store.ts';
import { UI_TEXT } from '../lib/ui-text.ts';

/** 로그인 뒤 돌아올 곳 */
export const PROGRESS_LOGIN_HREF = '/login?next=%2Fprogress';

export function ProgressLoginNoteView({ auth }: { auth: ProgressAuth }) {
  if (auth === 'in') return null;
  const t = UI_TEXT.progress;
  return h(
    'p',
    { className: 'pg-login', 'data-progress-login': '' },
    h('span', null, t.loginNote),
    ' ',
    h('a', { className: 'textlink', href: PROGRESS_LOGIN_HREF }, t.loginLink),
  );
}
