import type { Metadata } from 'next';
import { AccountShell } from '../components/AccountShell';
import { StatusPanel } from '../components/StatusPanel';
import { STATUS_TEXT } from '../lib/status-text';

// 없는 주소(404). 공용 머리와 계정 화면 같은 카드에 '처음 화면'·'레슨 목록'·'의견 보내기'를 둬요.
// DB·세션을 쓰지 않아요(정적).
export const metadata: Metadata = {
  title: STATUS_TEXT.notFound.title,
  robots: { index: false },
};

export default function NotFound() {
  const t = STATUS_TEXT.notFound;
  return (
    <AccountShell>
      <StatusPanel title={t.title} lede={t.lede} />
    </AccountShell>
  );
}
