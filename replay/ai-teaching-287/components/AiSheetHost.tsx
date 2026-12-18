'use client';

import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { AI_SHEET_CLOSED, needsFallbackFocus, sharedAiSheet } from '../lib/ai-sheet';
import { returnFocus } from '../lib/focus-return';
import { hasSettingsQuery, withoutSettingsQuery } from '../lib/learner-settings';
import type { Providers } from '../lib/providers';
import { UI_TEXT } from '../lib/ui-text';
import { AiSheet } from './AiSheet';
import { useLearnerSettings } from './useLearnerSettings';

// '내 AI' 시트를 그리는 곳(상단 바에 하나, 반드시 <Suspense> 안 — 훅이 주소 쿼리를 읽어요). 호스트 자체는 버튼을 그리지 않아요.
// 데스크톱 위쪽 바 알약·'바꾸기'(AiPill·MyAiControl)와 진입점 버튼(AiSheetButton: 레슨 실습 칸 위·/me)이 같은 저장소(lib/ai-sheet.ts)로 열면 여기서 body에 그려요
// (.mast의 backdrop-filter가 fixed 위치의 기준이 되지 않게).
// 저장하면 저장값이 곧바로 본문에 반영되고, 주소에 ?level·?ai가 있었으면 router.replace로 지워요
// (그래야 새로 고쳐도 저장값이 보이고, KeepQueryLink가 다음 레슨에 옛 쿼리를 넘기지 않아요).
// 닫히면 연 버튼으로 포커스를 돌려줘요. 저장 뒤 그 버튼이 사라졌으면(AI를 빼서 그 실습 칸이 없어짐) 남은 진입점으로 보내요.

const ENTRY = '[data-ai-sheet-entry]';

export function AiSheetHost({ providers, closeIcon, addIcon }: { providers: Providers; closeIcon: ReactNode; addIcon: ReactNode }) {
  const store = sharedAiSheet();
  const snap = useSyncExternalStore(store.subscribe, store.getSnapshot, () => AI_SHEET_CLOSED);
  const settings = useLearnerSettings(providers);
  const router = useRouter();
  const pathname = usePathname();
  const [announce, setAnnounce] = useState('');
  // 저장 뒤 시트가 닫혀 그려질 때, 그리고 본문이 새 값으로 다시 그려질 때(주소의 ?level·?ai를 지운 뒤일 수도 있어요)
  // 포커스가 사라졌으면 보이는 첫 진입점으로 보내요. 연 버튼이 남아 있으면 store.close()가 이미 그리로 돌려줬어요.
  // snap.open도 지켜봐요: save()가 저장값을 먼저 알리면 연 버튼이 닫기 전에 사라지고 저장값은 다시 바뀌지 않아요.
  const refocus = useRef(false);
  useEffect(() => {
    const active = document.activeElement;
    if (!needsFallbackFocus({ pending: refocus.current, open: snap.open, activeIsNowhere: !active || active === document.body })) return;
    refocus.current = false;
    returnFocus([...document.querySelectorAll<HTMLElement>(ENTRY)]);
  }, [settings.profile, settings.level, snap.open]);

  function close() {
    setAnnounce('');
    refocus.current = false;
    store.close();
  }

  function onSaved(result: 'server' | 'browser') {
    // 닫기 전에 표시해요 — 닫힘이 그려질 때 효과가 이 값을 읽어요.
    refocus.current = true;
    store.close();
    setAnnounce(result === 'server' ? UI_TEXT.sheet.savedAccount : UI_TEXT.sheet.savedBrowser);
    const search = window.location.search;
    if (hasSettingsQuery(search)) {
      router.replace(`${pathname}${withoutSettingsQuery(search)}${window.location.hash}`, { scroll: false });
    }
  }

  return (
    <>
      <span className="sr-only" role="status">
        {announce}
      </span>
      {snap.open
        ? createPortal(
            <AiSheet
              key={snap.seq}
              settings={settings}
              ready={settings.snapshot.status === 'ready'}
              providers={providers}
              save={settings.store.save}
              onClose={close}
              onSaved={onSaved}
              closeIcon={closeIcon}
              addIcon={addIcon}
            />,
            document.body,
          )
        : null}
    </>
  );
}
