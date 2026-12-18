import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { AccountSection } from '../../components/AccountSection';
import { MeAiConfig } from '../../components/MeAiConfig';
import { MeProgress } from '../../components/MeProgress';
import { SiteHeader } from '../../components/SiteHeader';
import { loadLessons, loadModules, loadProviders } from '../../lib/lesson-files';
import { ME_LOGIN_REDIRECT, ME_TEXT } from '../../lib/me-account';
import { currentUser } from '../../lib/server-session';
import { UI_TEXT } from '../../lib/ui-text';
import { MeActions } from './MeActions';
import { SaveUnavailable } from '../../components/SaveUnavailable';
import { isSaveAvailable } from '../../lib/save-availability';

// 내 정보 화면(시안 docs/design/comp-account-me-d.png). 로그인이 필요해요.
// 쿠키가 없으면 DB에 닿지 않고 바로 /login?next=/me로 보내요(lib/server-session.ts).
// 내 AI 구성 칸(MeAiConfig)은 클라이언트가 GET /api/me/profile을 읽어 내 수준과 AI·요금제를 보여 줘요.
// 진도 칸(MeProgress)은 클라이언트가 GET /api/me/progress를 읽어 모듈마다 'n/전체'를 보여 주고,
// '진도 처음부터 다시'(POST /api/me/progress/reset)를 맡아요. 회원 탈퇴(MeActions)와는 별개예요.
export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: ME_TEXT.title,
  robots: { index: false },
};

export default async function MePage() {
  // DB가 없으면(DATABASE_URL 없음) 폼 대신 '저장 기능 준비 중' 안내만 보여요(세션도 읽지 않음).
  if (!isSaveAvailable()) return <SaveUnavailable />;
  const user = await currentUser();
  if (!user) redirect(ME_LOGIN_REDIRECT);
  const modules = loadModules().map((m) => ({ id: m.id, title: m.title }));
  const lessonIds = loadLessons().map((l) => l.id);
  const providers = loadProviders();
  return (
    <>
      <a className="skip" href="#main">
        {UI_TEXT.frame.skip}
      </a>
      <SiteHeader />
      <main id="main" className="acct-page">
        <h1>{ME_TEXT.title}</h1>
        <p className="lede">{ME_TEXT.lede}</p>
        <MeAiConfig providers={providers} />
        <MeProgress modules={modules} lessonIds={lessonIds} />
        <AccountSection displayName={user.displayName} loginId={user.loginId} />
        <MeActions />
      </main>
    </>
  );
}
