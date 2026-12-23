import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { AccountShell } from '../../components/AccountShell';
import { currentUser } from '../../lib/server-session';
import { safeNextParam } from '../../lib/safe-next';
import { UI_TEXT } from '../../lib/ui-text';
import { SignupForm } from './SignupForm';
import { SaveUnavailable } from '../../components/SaveUnavailable';
import { isSaveAvailable } from '../../lib/save-availability';

// 가입 화면. 이미 로그인했으면 next로 보내요(쿠키가 없으면 DB에 닿지 않음).
export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: UI_TEXT.account.signupTitle,
  robots: { index: false },
};

export default async function SignupPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  // DB가 없으면(DATABASE_URL 없음) 폼 대신 '저장 기능 준비 중' 안내만 보여요(세션도 읽지 않음).
  if (!isSaveAvailable()) return <SaveUnavailable />;
  const next = safeNextParam((await searchParams).next);
  if (await currentUser()) redirect(next);
  return (
    <AccountShell>
      <SignupForm next={next} />
    </AccountShell>
  );
}
