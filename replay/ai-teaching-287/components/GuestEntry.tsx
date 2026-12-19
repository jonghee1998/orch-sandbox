'use client';

import { useRouter } from 'next/navigation';
import { browserSession, writeEntryPass } from '../lib/entry-gate';
import { safeNext } from '../lib/safe-next';
import { UI_TEXT } from '../lib/ui-text';

// 로그인 화면의 '로그인 없이 둘러볼게요'. 이 탭에 'guest' 기억(sessionStorage)을 쓰고 next로 가요.
// 기억을 못 써도 이동은 해요(다음 진입에서 다시 물을 뿐이에요).
// primary: '저장 준비 중' 안내처럼 이 버튼이 먼저 할 일일 때 채운 버튼(.btn), 아니면 테두리 버튼(.btn outline).
// quiet: 로그인 화면처럼 '또는' 구분선 아래 둘 때 안내를 상자(.hint) 대신 sub 13px 한 줄(.guest-note)로.
export function GuestEntry({ next, primary = false, quiet = false }: { next: string; primary?: boolean; quiet?: boolean }) {
  const t = UI_TEXT.account;
  const router = useRouter();
  return (
    <>
      <button
        className={primary ? 'btn' : 'btn outline'}
        type="button"
        data-guest-entry=""
        onClick={() => {
          writeEntryPass(browserSession(), 'guest');
          router.push(safeNext(next));
        }}
      >
        {t.guestEntry}
      </button>
      <p className={quiet ? 'guest-note' : 'hint'}>{t.guestEntryNote}</p>
    </>
  );
}
