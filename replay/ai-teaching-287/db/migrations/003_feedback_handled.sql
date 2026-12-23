-- 003_feedback_handled: 의견 처리 완료 표시(04c 의견·관리자 계획 Step 7).
-- 001_accounts.sql·002_*.sql은 고치지 않는다. 여러 번 적용해도 같은 결과가 되게 IF NOT EXISTS를 쓴다.
-- handled_at은 관리자 API POST /api/admin/feedback/[id]/handled만 채운다(COALESCE로 처음 시각 유지).
-- 기존 행은 NULL(= 미처리)로 그대로 남는다.
-- created_at 인덱스: 관리 화면 피드백 목록(최신순)과 '이해 안 돼요' 최근 30일 순위에 쓴다.
-- CI db 잡이 임시 DB에 적용한다. 운영 Neon 적용은 운영자 몫(docs/PM_HANDOFF.md '계정 기능 공개 전 절차').

ALTER TABLE feedback ADD COLUMN IF NOT EXISTS handled_at timestamptz NULL;
CREATE INDEX IF NOT EXISTS feedback_created_at_idx ON feedback (created_at DESC, id DESC);
