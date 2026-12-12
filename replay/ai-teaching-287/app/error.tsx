'use client';

import { StatusPanel, StatusShell } from '../components/StatusPanel';
import { STATUS_TEXT } from '../lib/status-text';

// 페이지를 그리다 난 오류(서버·브라우저). 오류 내용(message·digest)은 화면에 보여 주지도 로그로 남기지도 않아요 —
// 서버 오류의 자세한 내용은 Next.js가 서버 로그에만 남기고, 브라우저에는 가려진 오류만 와요.
export default function ErrorPage({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const t = STATUS_TEXT.error;
  return (
    <StatusShell>
      <StatusPanel
        title={t.title}
        lede={t.lede}
        actions={
          <button type="button" className="btn" onClick={() => reset()}>
            {t.retry}
          </button>
        }
      />
    </StatusShell>
  );
}
