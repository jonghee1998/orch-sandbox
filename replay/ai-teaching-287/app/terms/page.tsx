import type { Metadata } from 'next';
import { LegalDocView } from '../../components/LegalDocView';
import { TERMS } from '../../lib/legal-text';

// 이용약관(정적, DB 미사용).
export const dynamic = 'force-static';

export const metadata: Metadata = {
  title: TERMS.title,
};

export default function TermsPage() {
  return <LegalDocView doc={TERMS} />;
}
