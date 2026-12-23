// 진짜 관리 화면 경로. 화면 테스트(admin-frame.mjs)가 빌드된 앱에서 이 경로를 직접 열어,
// 로그인 안 함·가짜 세션이면 404인지(관리 화면이 새지 않는지) 확인해요. 화면 모양은 admin-frame이 가짜 데이터로 찍어요.
// app/admin 아래 page를 더하면 여기에 한 줄 더해요(tests/admin-screens-routes.test.mjs가 빠진 것을 잡아요).
export const ADMIN_PATHS = [
  { path: '/admin', page: 'app/admin/page.tsx' },
  { path: '/admin/feedback', page: 'app/admin/feedback/page.tsx' },
  { path: '/admin/users/101', page: 'app/admin/users/[id]/page.tsx' },
];

/** 관리 경로 응답 판정: 관리자가 아니면 404만 통과(200은 새는 것, 500은 오류). */
export function lockedOk(status) {
  return status === 404;
}
