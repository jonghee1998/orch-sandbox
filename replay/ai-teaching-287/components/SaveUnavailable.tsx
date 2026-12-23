import { STATUS_TEXT } from '../lib/status-text';
import { AccountShell } from './AccountShell';
import { GuestEntry } from './GuestEntry';
import { StatusPanel } from './StatusPanel';

// DB가 연결되지 않았을 때(DATABASE_URL 없음, lib/save-availability.ts) 로그인·가입·복구·내 정보 화면 대신 보여요.
// 폼을 그리지 않아 API를 부르지 않고, 레슨 열람은 그대로 돼요.
// guestNext가 있으면(로그인 화면) 맨 위에 '로그인 없이 둘러볼게요'를 그려요 — 없으면(가입·복구·내 정보) 지금과 같아요.
export function SaveUnavailable({ guestNext }: { guestNext?: string } = {}) {
  const t = STATUS_TEXT.saveUnavailable;
  return (
    <AccountShell>
      <StatusPanel
        title={t.title}
        lede={t.lede}
        note={t.note}
        actions={guestNext === undefined ? undefined : <GuestEntry next={guestNext} primary />}
      />
    </AccountShell>
  );
}
