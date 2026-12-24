-- 001: 계정 기반 표.
-- 비밀번호·복구 코드는 scrypt 해시만, 세션은 토큰의 SHA-256 해시만 저장한다(평문 저장 금지).
-- CI db 잡이 임시 DB에 적용한다. 운영 Neon 적용은 운영자 몫(PM_HANDOFF 절차).

CREATE TABLE IF NOT EXISTS users (
  id              bigserial PRIMARY KEY,
  login_id        text NOT NULL UNIQUE,
  display_name    text NOT NULL,
  password_hash   text NOT NULL,
  recovery_hash   text NOT NULL,
  terms_agreed_at timestamptz NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash text PRIMARY KEY,
  user_id    bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_expires_at_idx ON sessions (expires_at);
CREATE INDEX IF NOT EXISTS sessions_user_id_idx ON sessions (user_id);

CREATE TABLE IF NOT EXISTS profiles (
  user_id    bigint PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  level      text,
  ais        jsonb NOT NULL DEFAULT '[]'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS progress (
  user_id   bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  lesson_id text NOT NULL,
  seen_at   timestamptz,
  done_at   timestamptz,
  PRIMARY KEY (user_id, lesson_id)
);

CREATE TABLE IF NOT EXISTS quiz_results (
  user_id   bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  lesson_id text NOT NULL,
  level     text,
  correct   int NOT NULL,
  total     int NOT NULL,
  at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS quiz_results_user_lesson_idx ON quiz_results (user_id, lesson_id);

CREATE TABLE IF NOT EXISTS feedback (
  id         bigserial PRIMARY KEY,
  user_id    bigint REFERENCES users(id) ON DELETE SET NULL,
  kind       text NOT NULL,
  body       text NOT NULL,
  page       text NOT NULL,
  lesson_id  text,
  level      text,
  ai         text,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- 가입·로그인 등 시도 기록. key는 'id:<아이디>' 또는 'ip:<주소>' 같은 형태(2단계에서 정함).
CREATE TABLE IF NOT EXISTS login_attempts (
  key text NOT NULL,
  at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS login_attempts_key_at_idx ON login_attempts (key, at);
CREATE INDEX IF NOT EXISTS login_attempts_at_idx ON login_attempts (at);
