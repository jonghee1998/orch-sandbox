-- 002: 내 설정·진도 저장(브라우저 → 계정 이관, 방문 판정, 초기화 대비).
-- 001_accounts.sql은 고치지 않는다. 이 계획(04b)의 스키마 변경은 모두 이 파일 하나에 모은다.
-- 여러 번 적용해도 같은 결과가 되게 IF NOT EXISTS를 쓴다.
-- CI db 잡이 임시 DB에 적용한다. 운영 Neon 적용은 운영자 몫(docs/PM_HANDOFF.md '계정 기능 공개 전 절차').

-- 퀴즈 결과: 브라우저가 만든 clientId(UUID)로 재시도·이관을 멱등하게(같은 사용자·같은 clientId는 한 번만).
-- 기존 행은 client_id가 NULL이라 UNIQUE에 걸리지 않는다.
ALTER TABLE quiz_results ADD COLUMN IF NOT EXISTS client_id text;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'quiz_results_user_client_key') THEN
    ALTER TABLE quiz_results ADD CONSTRAINT quiz_results_user_client_key UNIQUE (user_id, client_id);
  END IF;
END $$;

-- 프로필: 진도 초기화 세대(progress_epoch)와 학습 시작 시각(started_at, 처음 seen 때 한 번 정함).
-- 진도·퀴즈·이관 쓰기는 이 행을 FOR UPDATE로 잠그고 epoch를 비교한 뒤 쓴다(lib/learner-db.ts).
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS progress_epoch int NOT NULL DEFAULT 0;
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS started_at timestamptz NULL;

-- 방문 ID별 첫 판정값(그 방문 전의 seen_at) 보존. 같은 방문의 재시도는 사이에 다른 방문이 끼어도 첫 값을 받는다.
-- 레슨당 최근 20개만 남기고 더 오래된 행은 같은 POST 트랜잭션에서 지운다.
CREATE TABLE IF NOT EXISTS progress_visits (
  user_id      bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  lesson_id    text NOT NULL,
  visit_id     text NOT NULL,
  prev_seen_at timestamptz NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, lesson_id, visit_id)
);

-- 이관 묶음 영수증: 같은 batchId 재전송은 저장된 첫 결과를 그대로 돌려주고 다시 적용하지 않는다.
CREATE TABLE IF NOT EXISTS import_receipts (
  user_id    bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  batch_id   text NOT NULL,
  result     jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, batch_id)
);
