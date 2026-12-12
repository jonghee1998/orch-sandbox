import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { AccountShell } from '../../components/AccountShell';
import { currentUser } from '../../lib/server-session';
import { safeNextParam } from '../../lib/safe-next';
import { UI_TEXT } from '../../lib/ui-text';
import { LoginForm } from './LoginForm';
import { GuestEntry } from '../../components/GuestEntry';
import { SaveUnavailable } from '../../components/SaveUnavailable';
import { isSaveAvailable } from '../../lib/save-availability';

// 로그인 화면. 이미 로그인했으면 next로 보내요(쿠키가 없으면 DB에 닿지 않음).
// 두 분기 모두 '로그인 없이 둘러볼게요'(GuestEntry)가 있어요 — 첫 진입 게이트(components/EntryGate.tsx)에서 빠져나가는 길이에요.
export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: UI_TEXT.account.login,
  robots: { index: false },
};

export default async function LoginPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const next = safeNextParam((await searchParams).next);
  // DB가 없으면(DATABASE_URL 없음) 폼 대신 '저장 기능 준비 중' 안내와 게스트 버튼만 보여요(세션도 읽지 않음).
  if (!isSaveAvailable()) return <SaveUnavailable guestNext={next} />;
  if (await currentUser()) redirect(next);
  return (
    <AccountShell>
      {/* 첫 진입 화면이라 맨 위에 사이트 아이콘을 둬요(장식이라 alt 빈 값). */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img className="entry-mark" src="/apple-icon.png" alt="" width={56} height={56} />
      <LoginForm next={next} />
      <p className="or-rule"><span>{UI_TEXT.account.loginOr}</span></p>
      <GuestEntry next={next} quiet />
    </AccountShell>
  );
}
