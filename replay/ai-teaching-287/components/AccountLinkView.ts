// 상단 바 로그인 표시·'관리' 링크의 모양(훅·fetch 없음). 상태는 AccountLink(클라이언트)가 들고 이 함수로 그려요.
// JSX 없이 createElement로 써서 npm test(node)가 렌더해 확인해요(tests/account-link.test.mjs).
//
// 크기별 모양(CSS는 app/globals.css '상단 바 계정 아이콘'):
//  - 데스크톱(1024px 이상): '관리' 글자 + 'OO 님' 글자 링크(.who). 아이콘 링크(.who-icon)는 숨김.
//  - 모바일(1023px 이하): '관리'는 방패 아이콘만(글자는 화면 밖으로 숨겨 접근 이름 '관리'로 남김),
//    로그인했으면 이름 글자 대신 사람 아이콘 링크(.who-icon, 접근 이름 '내 정보 (이름)'). '로그인' 글자는 그대로.
// 아이콘은 서버에서 그린 것(Icon은 빌드 때 파일을 읽는 서버 컴포넌트)을 SiteHeader가 넘겨줘요.

import { Fragment, createElement as h, type ReactNode } from 'react';
import type { AccountLinkView } from '../lib/account-flow.ts';
import { UI_TEXT } from '../lib/ui-text.ts';

/** 모바일 사람 아이콘 링크의 접근 이름: '내 정보 (이름)'. 이름은 accountLinkView 글자에서 ' 님'을 뺀 값이에요. */
export function meIconLabel(view: AccountLinkView): string {
  const name = view.label.replace(/\s*님$/, '');
  return `${UI_TEXT.header.meInfo} (${name})`;
}

export function AccountLinks({
  view,
  adminLink,
  userIcon,
  adminIcon,
}: {
  view: AccountLinkView;
  adminLink: { href: string; label: string } | null;
  userIcon?: ReactNode;
  adminIcon?: ReactNode;
}) {
  return h(
    Fragment,
    null,
    adminLink
      ? h('a', { className: 'admin-link', href: adminLink.href }, adminIcon ?? null, h('span', { className: 'admin-txt' }, adminLink.label))
      : null,
    h('a', { className: view.loggedIn ? 'who who-name' : 'who', href: view.href, title: view.loggedIn ? view.label : undefined }, view.label),
    view.loggedIn
      ? h('a', { className: 'who-icon', href: view.href, 'aria-label': meIconLabel(view), title: meIconLabel(view) }, userIcon ?? null)
      : null,
  );
}
