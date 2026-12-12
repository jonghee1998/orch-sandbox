import { notFound } from 'next/navigation';
import { AdminResetPassword } from '../../../../components/AdminResetPassword';
import { AdminUserView } from '../../../../components/AdminView';
import { requireAdminPage } from '../../../../lib/admin';
import { adminCookieHeader, loadAdminUser } from '../../../../lib/admin-pages';
import { AdminFrame } from '../../AdminFrame';

// 관리 화면 — 가입자 진도 상세(ADMIN_ROUTES의 GET /admin/users/[id], 페이지는 읽기만).
// 아래 '비밀번호 초기화' 칸(AdminResetPassword, 클라이언트)은 POST /api/admin/users/[id]/reset-password를 불러요.
// ① requireAdminPage(): 관리자가 아니면 404 ② 페이지 전용 로더: 가드를 다시 통과해야만 대상 사용자를 읽고,
//    관리자가 아니거나 없는 사용자면 null → 404.
export const dynamic = 'force-dynamic';

export default async function AdminUserPage({ params }: { params: Promise<{ id: string }> }) {
  await requireAdminPage();
  const { id } = await params;
  const data = await loadAdminUser(await adminCookieHeader(), id);
  if (!data) notFound();
  return (
    <AdminFrame>
      <AdminUserView
        data={data}
        reset={<AdminResetPassword userId={data.detail.user.id} displayName={data.detail.user.displayName} />}
      />
    </AdminFrame>
  );
}
