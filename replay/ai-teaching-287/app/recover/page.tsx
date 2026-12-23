import type { Metadata } from 'next';
import { AccountShell } from '../../components/AccountShell';
import { safeNextParam } from '../../lib/safe-next';
import { UI_TEXT } from '../../lib/ui-text';
import { RecoverForm } from './RecoverForm';
import { SaveUnavailable } from '../../components/SaveUnavailable';
import { isSaveAvailable } from '../../lib/save-availability';

// 비밀번호 다시 만들기. 로그인한 상태에서도 열 수 있어요(세션은 읽지 않음).
export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: UI_TEXT.account.recoverTitle,
  robots: { index: false },
};

export default async function RecoverPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  // DB가 없으면(DATABASE_URL 없음) 폼 대신 '저장 기능 준비 중' 안내만 보여요(세션도 읽지 않음).
  if (!isSaveAvailable()) return <SaveUnavailable />;
  const next = safeNextParam((await searchParams).next);
  return (
    <AccountShell>
      <RecoverForm next={next} />
    </AccountShell>
  );
}
