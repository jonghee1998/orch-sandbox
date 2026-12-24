import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Metadata } from 'next';
import { SiteHeader } from '../../components/SiteHeader';
import { validateDiagnosis, type Diagnosis } from '../../lib/diagnosis';
import type { Providers } from '../../lib/providers';
import { UI_TEXT } from '../../lib/ui-text';
import { StartSurvey } from './StartSurvey';

// 첫 설문(정적). 요금제 목록은 빌드 때 읽어 클라이언트 설문에 넘겨요.
// 이 페이지는 쿼리를 읽지 않아요. 설문 저장은 클라이언트(StartSurvey)가 /api/me/profile 응답으로 로그인 여부를 알아서 해요.

export const metadata: Metadata = {
  title: UI_TEXT.home.start,
};

function loadProviders(): Providers {
  return JSON.parse(readFileSync(join(process.cwd(), 'content/providers.json'), 'utf8')) as Providers;
}

// 수준 진단 문제. 빌드 때 검사해서 틀리면 빌드를 멈춰요.
function loadDiagnosis(): Diagnosis {
  const data: unknown = JSON.parse(readFileSync(join(process.cwd(), 'content/diagnosis.json'), 'utf8'));
  const errs = validateDiagnosis(data);
  if (errs.length > 0) throw new Error(`content/diagnosis.json 검사 실패:\n${errs.join('\n')}`);
  return data as Diagnosis;
}

export default function StartPage() {
  const t = UI_TEXT.survey;
  return (
    <>
      <a className="skip" href="#main">
        {UI_TEXT.frame.skip}
      </a>
      <SiteHeader />
      <main id="main" className="page">
        <h1>{t.title}</h1>
        <p className="lede">{t.lede}</p>
        <StartSurvey providers={loadProviders()} diagnosis={loadDiagnosis().questions} />
      </main>
    </>
  );
}
