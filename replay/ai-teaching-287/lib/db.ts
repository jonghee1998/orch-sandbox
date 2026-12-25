// 서버 전용 DB 연결 계층. 'pg'는 이 파일에서만 import한다.
// import만으로는 아무것도 연결·검사하지 않는다 — 첫 query/트랜잭션 때 풀을 만든다.
// (next build와 DB 없는 CI test·screens 잡이 이 파일을 import해도 깨지지 않게)
// 'use client' 파일·app/**/page.tsx·components/**에서 import하지 않는다(tests/db-import.test.mjs).
import pg from 'pg';
import type { Pool, PoolClient, QueryResultRow } from 'pg';

export const DB_URL_MISSING_MESSAGE =
  'DATABASE_URL is not set: DB를 쓰려면 서버 환경변수 DATABASE_URL이 필요해요.';

/** DATABASE_URL이 없어서 DB를 쓸 수 없을 때 던지는 오류. */
export class DatabaseConfigError extends Error {
  constructor() {
    super(DB_URL_MISSING_MESSAGE);
    this.name = 'DatabaseConfigError';
  }
}

/** transaction 콜백이 받는 client 타입(다른 파일이 'pg'를 직접 import하지 않게 다시 내보낸다). */
export type DbClient = PoolClient;

let pool: Pool | null = null;

function getPool(): Pool {
  if (pool) return pool;
  const url = process.env.DATABASE_URL;
  if (!url || !url.trim()) throw new DatabaseConfigError();
  pool = new pg.Pool({ connectionString: url, max: 5 });
  // 유휴 연결 오류로 프로세스가 죽지 않게 한다(연결 문자열·비밀값은 남기지 않음).
  pool.on('error', (err: Error) => {
    console.error('[db] idle client error:', err.name);
  });
  return pool;
}

/** 매개변수 바인딩($1, $2 …)으로 질의한다. 값은 문자열에 이어 붙이지 않는다. */
export async function query<R extends QueryResultRow = QueryResultRow>(
  text: string,
  params: unknown[] = [],
): Promise<{ rows: R[]; rowCount: number }> {
  const res = await getPool().query<R>(text, params);
  return { rows: res.rows, rowCount: res.rowCount ?? 0 };
}

/**
 * BEGIN … COMMIT으로 콜백을 감싼다. 콜백이 던지면 ROLLBACK하고 같은 오류를 다시 던진다.
 * 콜백에는 같은 client가 전달된다 — advisory lock·조건부 갱신은 이 client로 해야 한 트랜잭션에 묶인다.
 */
export async function transaction<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await getPool().connect();
  let broken = false;
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch {
      broken = true; // 연결이 깨졌으면 풀에 돌려주지 않고 버린다
    }
    throw err;
  } finally {
    client.release(broken);
  }
}

/** 풀을 닫는다(테스트 끝에서 사용). 풀이 없으면 아무것도 하지 않는다. */
export async function closeDb(): Promise<void> {
  const p = pool;
  pool = null;
  if (p) await p.end();
}
