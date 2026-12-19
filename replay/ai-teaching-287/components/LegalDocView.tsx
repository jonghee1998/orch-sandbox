import type { LegalDoc } from '../lib/legal-text';
import { UI_TEXT } from '../lib/ui-text';
import { SiteHeader } from './SiteHeader';

// 약관·처리방침 화면(정적). lib/legal-text.ts 데이터를 그리기만 해요.
export function LegalDocView({ doc }: { doc: LegalDoc }) {
  return (
    <>
      <a className="skip" href="#main">
        {UI_TEXT.frame.skip}
      </a>
      <SiteHeader />
      <main id="main" className="page">
        <p className="note" role="note">
          <b>{doc.draftNotice}</b>
        </p>
        <h1>{doc.title}</h1>
        <p className="lede">{doc.lede}</p>
        {doc.sections.map((s) => (
          <section key={s.heading} className="block">
            <h2>{s.heading}</h2>
            {s.paragraphs?.map((p) => (
              <p key={p} className="hint">
                {p}
              </p>
            ))}
            {s.items && (
              <ul className="hint">
                {s.items.map((it) => (
                  <li key={it}>{it}</li>
                ))}
              </ul>
            )}
          </section>
        ))}
      </main>
    </>
  );
}
