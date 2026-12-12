-- 002_admin_issued: 관리자 발급 표시(04c 의견·관리자 계획 Step 3).
-- 001_accounts.sql·002_learner.sql은 고치지 않는다. 여러 번 적용해도 같은 결과가 되게 IF NOT EXISTS를 쓴다.
-- admin_issued_at은 운영자 발급 스크립트(scripts/admin-account.mjs)만 채운다. 공개 가입·로그인·복구는 이 열을 쓰지 않는다.
-- 관리자 판정(lib/admin.ts isAdminSession)은 ADMIN_LOGIN_IDS에 든 아이디이면서 이 열이 NOT NULL일 때만 true.
-- 기존 행은 NULL(= 관리자 아님)로 그대로 남는다.
-- CI db 잡이 임시 DB에 적용한다. 운영 Neon 적용은 운영자 몫(docs/PM_HANDOFF.md '계정 기능 공개 전 절차').

ALTER TABLE users ADD COLUMN IF NOT EXISTS admin_issued_at timestamptz NULL;
