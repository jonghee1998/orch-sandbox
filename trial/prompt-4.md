당신은 이 저장소의 구현 담당 AI입니다. 아래 계획의 Step 2 하나만 구현하세요.

규칙
- 저장소의 CLAUDE.md와 docs/ 규칙을 따르세요.
- 완료 기준을 직접 실행해 확인하세요.
- git commit·push는 하지 마세요. 변경은 작업 폴더에 남겨 두면 됩니다.
- 구현이 끝나면 화면을 직접 열어 확인하세요: npm run build 뒤 앱을 띄우고(DB 없이 떠도 됩니다) /data 화면을 휴대폰 폭(390px)과 넓은 폭에서 열어, 새 카드가 깨지거나 넘치지 않는지, 글자가 잘 읽히는지 눈으로 보고, 문제가 있으면 고치세요.
- 끝나면 .orch/SUMMARY.md에 변경 요약, 완료 기준 확인 결과, 화면에서 직접 본 것(무엇을 열었고 무엇이 보였는지, 고친 것)을 적으세요.

# 계획 목표
Neon 무료 저장 공간(512MB)을 지키도록 표별 크기·합계를 읽기만 하는 점검(quant.ingest.storage_check, 80% 이상이면 problem)을 수집 점검 묶음의 아홉 번째로 더하고, 같은 기준으로 데이터 상태 화면(/data)에 '표별 저장 공간' 카드를 기존 디자인 클래스만으로 붙인다 — 둘 다 인터넷 없는 테스트·DB 테스트와 함께.

# 계획 배경
공개 저장소·개인 투자 앱. 실데이터·키 금지, 테스트는 인터넷 없이 가짜 연결·CI 일회용 Postgres(TEST_DATABASE_URL, tests/integration의 safe_connect_kwargs 가드)만 쓴다. 이 계획의 점검·화면은 표 이름(db/migrations에 공개된 스키마 이름)·바이트 크기·추정 행 수(pg_class.reltuples)만 읽고 어떤 표의 값 열도 읽지 않는다. 쓰기(insert·update·delete·commit·set·vacuum·analyze)를 하지 않는다. 기준 상수는 두 곳에 같은 값: 무료 한도 512*1024*1024 바이트, 경고 비율 0.8. 관계 기준은 lib/status.ts 기존 dbBytes 조회와 같게 public·relkind in ('r','m')(분할 표 부모 'p' 제외). 기존 패턴을 따른다: Python 점검은 quant/ingest/runs_check.py의 run(conn, days=, now=, out=) 모양·'점검 실패(종류)' 문구·rollback 처리, 묶음은 quant/ingest/checks.py CHECKS, 화면 SQL은 lib/macroFresh.ts처럼 순수 모듈 상수 + tests/db 복사본 문장 비교(tests/macroFresh.test.mjs 방식) + lib/status.ts에서 따로 try로 실행. done_when 검사는 허용 명령(npm·node·python3)만 쓴다(grep 금지). 사람 판단 대기 run #410·#401·#384가 바꾸는 파일(quant/ingest/ecos_check.py, quant/detail.py, app/stock/, app/invest/, PRODUCT.md, DESIGN.md, docs/architecture.json, .claude/)은 건드리지 않는다. .github/·scripts/orch/·.claude/는 바꾸지 않는다. 새 환경변수 없음.

# Step 2: 데이터 상태 화면(/data)에 '표별 저장 공간' 카드 — 순수 모듈·SQL 상수·DB 테스트, 기존 디자인 클래스만

## 할 일
기존 화면 refinement이다(새 디자인 아님): 기존 색·컴포넌트·문구를 유지하고 .card·.row·.sub·.b 클래스와 기존 색 변수(var(--up) 등)만 쓴다. 직전 지표 카드(#473)와 같은 방식이며 app/globals.css는 바꾸지 않는다. .orch/SUMMARY.md에 '새 디자인 아님 · 기존 클래스만 사용(CLAUDE.md refinement 규칙; PM_HANDOFF 결정한 것의 시안 승인은 새 화면 대상)'을 적는다. (1) lib/storage.ts(순수 모듈 — server-only·process.env·Date.now·import 없음): FREE_DB_BYTES=512*1024*1024, STORAGE_WARN_RATIO=0.8, TABLE_LIST_LIMIT=5, TABLE_SIZES_SQL(quant/ingest/storage_check.py STORAGE_SQL과 같은 기준: public, relkind in ('r','m') — lib/status.ts 기존 dbBytes 조회와 같은 관계 기준이고 분할 표 부모 'p'는 넣지 않음(주석 한 줄), relname·pg_total_relation_size::bigint·reltuples::float8, 크기 내림차순·이름 오름차순 — 값 열을 읽지 않음), 타입 TableSizeRow(숫자는 string|number로 올 수 있음), buildTableSizes(rows) -> { totalBytes, share(0~1), warn(share>=0.8), over(share>1), top: {name, bytes, rows(null if reltuples<0 or 숫자 아님)}[] (최대 5개) } — 크기가 숫자가 아니거나 음수인 행은 버린다. (2) lib/status.ts: DataStatus에 tables: TableSizes | null을 더하고, 기존 보조 값과 같은 방식으로 sql.query(TABLE_SIZES_SQL, [])를 따로 try로 실행(실패 시 console.error에 종류 이름만, tables=null). 기존 dbBytes 조회·나머지 동작은 그대로 둔다. (3) app/data/page.tsx: 지역 상수 FREE_DB를 lib/storage.ts의 FREE_DB_BYTES로 바꾸고(표시 결과 같음), '지표 최신 날짜' 카드 아래에 <section className="card"><h2>표별 저장 공간</h2> 카드를 더한다: 설명 줄 '무료 512MB의 80%를 넘으면 경고 · 큰 표 5개(색인 포함)', tables가 null이면 '표 크기 확인 못 함', 표가 없으면 '표 기록이 없어요.', warn이면 '무료 한도의 80% 이상' 글자를 var(--up)으로(over면 '무료 한도 넘음'). 표마다 한 .row: 표 이름(wordBreak: 'break-all'), 'N.NMB · 무료 한도의 P% · 행 약 K'(rows null이면 '행 수 모름'). (4) tests/db/80_table_sizes.test.sql: TABLE_SIZES_SQL과 글자 그대로 같은 복사본을 create temp table t80_sizes as ...로 실행하고, 마이그레이션된 표(prices_daily·macro_series·ingest_runs)가 결과에 있고 크기가 0 이상이며 정렬이 크기 내림차순임을 do $$ … raise exception … $$ 블록으로 확인(가짜 행을 넣지 않음, 쓰기는 임시 표뿐). (5) tests/storage.test.mjs: buildTableSizes 경계(79%/80%/100% 초과, 음수·문자 크기 버림, reltuples -1 → null, 6개 이상 → 5개, 빈 목록), lib/storage.ts 순수 모듈 검사(macroFresh 방식: import·'server-only'·'process.env'·'Date.now'가 소스에 없음을 단언), tests/db/80_table_sizes 복사본이 TABLE_SIZES_SQL 문장 전체와 공백만 다르게 같음(+ 끝에 절을 덧붙인 변조를 잡음), TABLE_SIZES_SQL에 relkind in ('r','m')가 있고 'p'가 없음, Python 기준과 같은 값: quant/ingest/storage_check.py 원문에서 LIMIT_BYTES·WARN_RATIO·LIST_LIMIT 정의를 정규식으로 읽어 FREE_DB_BYTES·STORAGE_WARN_RATIO·TABLE_LIST_LIMIT과 같은지. tests/storagePage.test.mjs: page.tsx에 '표별 저장 공간'·'표 크기 확인 못 함'·'표 기록이 없어요.'·'무료 한도의 80% 이상'·'s.tables'가 있고, 카드가 '지표 최신 날짜' 뒤에 있으며, 카드 부분에 #hex·rgb( 직접 색이 없고 var(--up)과 wordBreak: 'break-all'을 쓰고, 기존 문구('최근 7일 수집 기록이 없어요.'·'지표 최신 날짜'·'무료 512MB 중')가 남아 있고, 'const FREE_DB ='가 없고 FREE_DB_BYTES를 lib/storage에서 가져옴. 기존 tests/macroFreshPage.test.mjs는 그대로 통과해야 한다. 화면 목록(scripts/screens/routes.mjs)은 /data가 이미 있으므로 바꾸지 않는다.

## 완료 기준
- node --experimental-strip-types --test tests/storage.test.mjs tests/storagePage.test.mjs tests/macroFreshPage.test.mjs tests/macroFresh.test.mjs 통과
- node -e "const t=require('fs').readFileSync('lib/storage.ts','utf8'); for (const w of ['import','server-only','process.env','Date.now']) if (t.includes(w)) { console.error('found '+w); process.exit(1) }" 종료 코드 0
- tests/db/80_table_sizes.test.sql 이 있고 CI의 DB 테스트(마이그레이션 적용 뒤 tests/db/*.test.sql 실행)가 통과
- node -e "const t=require('fs').readFileSync('app/data/page.tsx','utf8'); if (t.includes('const FREE_DB =') || !t.includes('FREE_DB_BYTES') || !t.includes('lib/storage')) process.exit(1)" 종료 코드 0
- npm run typecheck, npm test, npm run build 통과
