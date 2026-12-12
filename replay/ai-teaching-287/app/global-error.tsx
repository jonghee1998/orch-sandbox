'use client';

import { StatusPanel, StatusShell } from '../components/StatusPanel';
import { STATUS_TEXT } from '../lib/status-text';
import './globals.css';

// 루트 layout까지 깨졌을 때의 마지막 화면. layout 대신 html·body를 직접 그려요.
// 오류 내용(message·digest)은 화면에 보여 주지 않아요(app/error.tsx와 같은 규칙).
export default function GlobalError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const t = STATUS_TEXT.error;
  return (
    <html lang="ko">
      <body>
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
      </body>
    </html>
  );
}
