// 저장 기능(계정·세션·진도 DB)을 쓸 수 있는지. DATABASE_URL이 비어 있으면 '준비 중' 안내를 보여요.
// 값 자체는 읽기만 하고 화면·로그에 남기지 않아요. 'pg'를 import하지 않아 페이지에서도 써도 돼요.

type Env = Record<string, string | undefined>;

/** DATABASE_URL이 있으면 true. 없거나 공백뿐이면 false(로그인·저장 화면이 '준비 중' 안내로 바뀌어요). */
export function isSaveAvailable(env: Env = process.env): boolean {
  const url = env.DATABASE_URL;
  return typeof url === 'string' && url.trim().length > 0;
}
