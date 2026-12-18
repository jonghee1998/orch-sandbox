import Link from 'next/link';
import type { Module } from '../lib/curriculum';
import { UI_TEXT } from '../lib/ui-text';

// 데스크톱 왼쪽 목차 칸: '배울 순서' 10개 장, 레슨이 있는 장은 첫 레슨으로 링크(홈 목차와 같은 모양).
// 용어(/glossary)·내 진도(/progress) 화면이 써요. 1023px 이하에서는 PageFrame CSS가 목차 칸을 숨겨요.

export function ModuleToc({ modules, first }: { modules: Pick<Module, 'id' | 'title'>[]; first: Map<number, string> }) {
  return (
    <>
      <p className="ct">{UI_TEXT.home.modulesTitle}</p>
      <ol>
        {modules.map((m) => {
          const lesson = first.get(m.id);
          return (
            <li key={m.id}>
              <b>{m.id}</b>
              {lesson ? (
                <Link href={`/learn/${lesson}`} prefetch={false}>
                  {m.title}
                </Link>
              ) : (
                m.title
              )}
            </li>
          );
        })}
      </ol>
    </>
  );
}
