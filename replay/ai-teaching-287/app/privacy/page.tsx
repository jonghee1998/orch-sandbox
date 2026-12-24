import type { Metadata } from 'next';
import { LegalDocView } from '../../components/LegalDocView';
import { PRIVACY } from '../../lib/legal-text';

// 개인정보 처리방침(정적, DB 미사용).
export const dynamic = 'force-static';

export const metadata: Metadata = {
  title: PRIVACY.title,
};

export default function PrivacyPage() {
  return <LegalDocView doc={PRIVACY} />;
}
