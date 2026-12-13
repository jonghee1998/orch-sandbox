import { notFound } from 'next/navigation';
import { AdminFeedbackHandled } from '../../../components/AdminFeedbackHandled';
import { AdminView } from '../../../components/AdminView';
import { requireAdminPage } from '../../../lib/admin';
import { parseFeedbackFilter, type SearchParams } from '../../../lib/admin-feedback-calc';
import { adminCookieHeader, loadAdminFeedback } from '../../../lib/admin-pages';
import { AdminFrame } from '../AdminFrame';

// 관리 화면 — 피드백 탭(ADMIN_ROUTES의 GET /admin/feedback, 페이지는 읽기만).
// 주소 쿼리(?kind=&lesson=&status=&page=)로 거르고 쪽을 나눠요. 미처리 의견의 '처리 완료' 칸(AdminFeedbackHandled, 클라이언트)은
// POST /api/admin/feedback/[id]/handled를 불러요.
// ① requireAdminPage(): 관리자가 아니면 404 ② 페이지 전용 로더: 가드를 다시 통과해야만 데이터를 읽고, 아니면 null → 404.
export const dynamic = 'force-dynamic';

export default async function AdminFeedbackPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  await requireAdminPage();
  const filter = parseFeedbackFilter(await searchParams);
  const data = await loadAdminFeedback(await adminCookieHeader(), filter);
  if (!data) notFound();
  return (
    <AdminFrame>
      <AdminView data={data} renderHandled={(item) => <AdminFeedbackHandled id={item.id} />} />
    </AdminFrame>
  );
}
