'use client';

import { usePathname, useRouter } from 'next/navigation';
import { useEffect } from 'react';
import {
  ENTRY_GATE_ATTR,
  browserSession,
  gateDecision,
  isGatedPath,
  isMemberResult,
  readEntryPass,
  readMe,
  writeEntryPass,
} from '../lib/entry-gate';
import { safeNext } from '../lib/safe-next';

// 첫 진입 게이트(lib/entry-gate.ts). 화면에는 아무것도 그리지 않아요.
// 게이트 대상 경로이고 이 탭에 기억(guest·member)이 없을 때만 GET /api/auth/me로 물어 200 {user:null}이면 /login?next=…로 보내요.
// <head> 인라인 스크립트가 붙인 <html data-entry-gate="pending">(본문 숨김)은 어느 분기에서든 이 컴포넌트가 지워요
// (대상 아님·기억 있음·pass·gate 이동 직전·시간 초과(= pass)·cleanup).
export function EntryGate() {
  const pathname = usePathname();
  const router = useRouter();

  useEffect(() => {
    const root = document.documentElement;
    const release = () => root.removeAttribute(ENTRY_GATE_ATTR);
    const path = window.location.pathname;
    if (!isGatedPath(path)) {
      release();
      return;
    }
    const session = browserSession();
    if (readEntryPass(session)) {
      release();
      return;
    }
    let alive = true;
    readMe((url, init) => window.fetch(url, init)).then((result) => {
      if (!alive) return;
      if (isMemberResult(result)) writeEntryPass(session, 'member');
      const decision = gateDecision(result, { pathname: path, passed: readEntryPass(session) !== null });
      release();
      if (decision === 'gate') router.replace(`/login?next=${encodeURIComponent(safeNext(path + window.location.search))}`);
    });
    return () => {
      alive = false;
      release();
    };
  }, [pathname, router]);

  return null;
}
