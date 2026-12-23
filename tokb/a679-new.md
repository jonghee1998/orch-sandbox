너는 이 저장소의 계획 감사자다. PM(Claude)이 쓴 오케스트레이터 계획을, 구현에 들어가기 전에 감사한다. 저장소 코드는 바꾸지 않는다 (결과 파일 외에는 아무것도 쓰지 않는다).

라운드 3/3.

## 계획 (JSON)

```json
{
  "goal": "매일 수집이 짧은 5일 창 때문에 월간·주간 FRED 값과 미국 배당·분할 수정계수를 놓치거나, KRX의 모르는 응답을 휴장일로 굳히지 않게 한다",
  "context": "공개 저장소다. 테스트는 TEST01·가짜종목A 같은 가짜 값과 합성 숫자만 쓰고 인터넷·운영 DB에 접속하지 않는다. HTTP는 주입한 가짜 fetch만 쓴다. 매일 수집은 .github/workflows/ingest.yml이 `python -m quant.ingest.run --days 5`를 하루 두 번, 실시간 장부는 ledger.yml이 `python -u -m quant.kr.krx_index --what both --calls 40 --recheck 7` 다음에 장부 네 개를 적는다(앞 단계가 종료 코드 1이면 뒤 단계는 돌지 않는다). 공통 원칙: '모름'(읽기 실패·모르는 응답 모양·값 없음)은 성공·휴장일·계수 1로 치지 않고 실패나 기다림으로 처리한다. 예외 메시지와 로그에는 응답 본문·키·가격 값을 넣지 않고 소스 이름·건수·날짜·공개 티커만 쓴다. 바꾸지 않는 것: .github/, scripts/orch/, .claude/, docs/PM_HANDOFF.md, docs/ORCH_MANUAL.md(열린 PR #677이 고치는 중), DB 스키마, 장부 규칙과 VERSION, 이미 적힌 장부 파일, 주문 코드. 기존 테스트는 옮기더라도 약하게 만들지 않는다. 새 환경변수는 없다.",
  "max_retries": 2,
  "auto_merge": true,
  "try": "",
  "steps": [
    {
      "id": 1,
      "title": "FRED 월간·주간 지표가 5일 창 밖에서 늦게 발표돼도 매일 수집이 받게 한다",
      "task": "문제: quant/ingest/run.py plan()의 FRED 작업은 start = today - days(기본 5)를 observation_start로 그대로 넘긴다. observation_start는 기준일(ref_date) 기준이라, 기준일이 5일보다 앞인데 이제 막 발표된 값(월간 CPIAUCSL·UNRATE·INDPRO·UMCSENT·SAHMREALTIME·IR3TIB01KRM156N, 주간 ICSA·NFCI·STLFSI4, 한 주 치가 한꺼번에 나오는 DEXKOUS·DTWEXBGS·DCOILWTICO)은 매일 수집으로 영원히 들어오지 않는다.\n\n할 일:\n(1) quant/ingest/sources.py에 fred_start(series: str, start: date, today: date) -> date를 만든다. 규칙은 아래 셋뿐이고, 언제나 min(start, 계산값)이라 긴 백필(days=400 등)의 시작일을 뒤로 밀지 않는다.\n  - FRED_REVISED_DAILY = {\"USEPUINDXD\", \"WLEMUINDXD\"}(신문 기사 지수, 뒤에 값이 고쳐짐): start 그대로. 창을 넓히면 고쳐진 값이 '다음 날 알던 값'(release_date = ref + 1일)을 덮으므로 일부러 넓히지 않는다. 이유를 주석으로 적는다.\n  - 그 밖의 FRED_DAILY(DEXKOUS·DTWEXBGS·DCOILWTICO 포함): today - 45일(상수 FRED_DAILY_WINDOW = 45). 주석과 문서에 가정을 적는다: 이 계열들은 뒤에 값이 고쳐지는 일이 드물다고 보고 넓힌다(고쳐지면 그 값이 '7일 뒤 알던 값'을 덮을 수 있는 위험을 알고 받아들임). 고쳐지는 계열이 확인되면 FRED_REVISED_DAILY에 더한다.\n  - FRED_DAILY가 아닌 모든 계열(월간·주간, FRED_MARKET_MONTHLY, 앞으로 목록에 더해질 모르는 계열 포함): today - 200일(상수 FRED_SLOW_WINDOW = 200).\n(2) plan()의 FRED 작업이 S.fred_start(s, start, today)를 쓰게 한다. 계열마다 요청은 지금처럼 한 번이다. 람다 기본 인자로 값을 묶어 계열끼리 섞이지 않게 한다.\n(3) fred_series()의 release_date 규칙·output_type 규칙은 바꾸지 않는다. 다만 응답이 dict가 아니거나 observations 키가 없거나 목록이 아니거나 원소가 dict가 아니면 HttpError('fred: 응답 모양 이상')로 실패시킨다(지금은 data.get('observations', [])라 0건 성공이 된다). 메시지에 본문을 넣지 않는다. observations가 빈 목록인 것은 함수에서는 정상으로 빈 목록을 돌려준다.\n(4) run()에서 source가 fred이고 rows가 비었고 dataset이 S.FRED_REVISED_DAILY에 없으면 issues에 '0건(계열이 끊겼거나 응답이 바뀌었을 수 있음)' 한 줄을 넣어 ingest_runs가 success가 아니라 partial로 남게 한다(구리 표의 기존 0건 점검과 같은 자리·같은 방식). FRED_REVISED_DAILY 0건은 5일 창에서 정상이라 issues를 만들지 않는다.\n(5) 같은 파일의 다른 소스 창은 훑어보기만 한다: westmetall은 해마다 통째로, sec은 전체 이력, opendart는 최근 3년이라 해당 없음. tiingo는 다음 스텝이 고친다. data.go.kr은 이번 범위가 아니다.\n(6) 테스트는 새 파일 tests/test_ingest_window.py에 쓴다. tests/test_ingest.py의 기존 FRED 테스트는 그대로 통과해야 한다.\n(7) docs/DATA_SOURCES.md의 수집 설명 부분(HTTP 실패 기록·kr_page 문단 근처)에 FRED 창 규칙(45일·200일·신문 지수 둘은 그대로, 이유, 나머지 일간 계열은 수정이 드물다는 가정), 0건이면 partial, 응답 모양 이상이면 실패를 한 문단으로 적는다. 놓친 값은 머지 뒤 첫 매일 수집이 창 안에서 스스로 채운다는 것도 적는다.",
      "done_when": [
        "tests/test_ingest_window.py가 quant.ingest.universe.FRED_SERIES의 모든 계열에 대해 plan({'FRED_API_KEY':'FAKE'}, date(2030,6,20), 5)의 작업을 가짜 fetch로 실행해 요청의 observation_start를 단언한다: USEPUINDXD·WLEMUINDXD는 2030-06-15, 나머지 FRED_DAILY는 2030-05-06, 그 밖은 2029-12-02. 계열마다 요청은 정확히 1회다",
        "같은 파일에 긴 백필 시험이 있다: days=400이면 모든 계열의 observation_start가 2030-06-20의 400일 전 날짜와 같다(창이 짧아지지 않음). 목록에 없는 가짜 계열 이름 FAKE_NEW도 fred_start가 200일 창을 돌려준다",
        "발표 달력을 흉내 낸 시험이 있다. 가짜 서버는 observation_start 이상이고 '그 실행일에 이미 보이는' 값만 돌려주며, 가짜 서버가 가진 자료의 기준일은 2030-03-01부터만 둔다(새 창이 45일·200일이라 그 앞 기준일이 있으면 모여서 비교가 깨지므로. 추가로 비교할 때도 모은 (계열, 기준일) 가운데 기준일이 2030-03-01 이후인 것만 고른다고 시험 주석에 적는다). 보이는 때(실제로 수집이 하루 두 번 05:37·09:07 UTC라 발표 당일에는 아직 안 보이고 다음 날 실행부터 보인다는 가정, 시험 주석에 적는다): 월간은 기준일 매달 1일·다음 달 14일 실행부터, 주간은 기준일 토요일·6일 뒤(금요일) 실행부터, DEXKOUS는 평일 값이며 한 주 치가 다음 월요일 실행부터. 2030-03-01부터 2030-06-30까지 날마다 plan(days=5) 작업을 실행해 모은 (계열, 기준일)이 '2030-03-01 이후 기준일 가운데 마지막 실행일에 보이는 값' 전부와 같다고 단언한다. 같은 시험 안에서 창 함수를 '항상 start 그대로'로 바꿔 끼우면 월간·주간·DEXKOUS 세 종류 모두 빠진 기준일이 1개 이상임을 단언한다(옛 동작을 잡아내는 시험임을 증명. 주간은 금요일 실행의 start가 일요일이라 토요일 기준일을 놓친다)",
        "fred_series가 observations 키 없음·observations가 dict나 None·응답이 목록·원소가 문자열인 네 경우 모두 HttpError를 내고, 메시지에 가짜 본문 글자와 가짜 키가 없음을 단언하는 테스트가 있다. observations가 빈 목록이면 []를 돌려준다",
        "run()을 fred만 골라 빈 observations로 돌리면 summary['issues']가 len(FRED_SERIES) - 2이고 failed는 0이다(FRED_REVISED_DAILY 두 계열은 점검 없음). 응답 모양 이상이면 failed가 늘고 ok에 세지 않는다. 연결 실패(status 0)·HTTP 500은 기존처럼 failed다",
        "docs/DATA_SOURCES.md에 `fred_start`, `45일`, `200일`, `USEPUINDXD`가 함께 나오는 문단이 있다(grep으로 확인)",
        "npm run typecheck와 npm test 통과"
      ],
      "stop_if": [
        "FRED_SERIES나 FRED_DAILY의 모양이 이 설명과 달라 어느 창을 써야 하는지 정할 수 없을 때"
      ],
      "paths": [
        "quant/ingest/sources.py",
        "quant/ingest/run.py",
        "tests/test_ingest_window.py",
        "tests/test_ingest.py",
        "docs/DATA_SOURCES.md"
      ],
      "needs": []
    },
    {
      "id": 2,
      "title": "미국 배당·분할 뒤 옛 줄의 수정계수를 같은 저장 안에서 이어 고친다",
      "task": "문제: Tiingo의 adjClose는 배당·분할이 생길 때마다 과거 전체가 바뀐다. quant/ingest/run.py는 최근 5일만 다시 받아 store.upsert_prices로 그 줄만 고치므로, 그보다 옛 줄의 prices_daily.adj_factor는 옛 기준에 남는다. close * adj_factor를 읽는 곳(quant/snapshot.py, quant/detail.py, quant/lab/cli.py load_prices, 이를 쓰는 실시간 장부 10차·후보 장부의 U)이 창 경계에서 가짜 등락을 본다. 또 수집이 5일 넘게 멈추면 그 사이 줄이 영구히 빈다.\n\n원리: 배당·분할이 생기면 그 전 날들의 수정계수는 모두 같은 배수로 바뀐다. 그러므로 새로 받은 줄과 DB에 있던 줄이 겹치는 가장 이른 날 b에서 ratio = 새 adj_factor(b) / 옛 adj_factor(b)를 구해, b보다 이른 모든 줄에 곱하면 정확히 이어진다.\n\n할 일:\n(1) quant/ingest/store.py에 us_last_dates(conn) -> dict[str, date]를 만든다. instruments.market = 'US'인 종목 코드마다 prices_daily의 max(date). SQL 한 번.\n(2) quant/ingest/run.py plan()에 us_last 인자(기본 None)를 더하고, Tiingo 작업의 시작일을 min(start, us_last[t] - ADJ_OVERLAP_DAYS일)로 한다. ADJ_OVERLAP_DAYS = 60(상수). us_last에 없는 종목은 start 그대로. 종목마다 요청은 지금처럼 한 번이다(시간당 50건 한도). 60일인 이유를 주석으로 적는다: 지금까지 5일 창만 돌아 이미 어긋난 최근 구간의 앞쪽까지 겹치게 해, 머지 뒤 첫 실행이 이미 생긴 어긋남도 고치게 하려는 것. run()은 conn이 있고 TIINGO_TOKEN이 있고 sources가 비었거나 tiingo를 포함할 때만 us_last_dates를 읽어 plan에 넘긴다(kr_done과 같은 자리·방식).\n(3) store.py에 순수 함수 adj_ratio(stored, fetched)를 만든다. stored·fetched는 {날짜 문자열 YYYY-MM-DD: adj_factor}. 돌려주는 값은 (b, ratio). stored가 비면(새 종목) None. 겹치는 날이 없으면 ValueError. 두 계수 가운데 하나라도 유한한 양수가 아니면 ValueError. 메시지에 값을 넣지 않는다.\n(4) store.py에 rescale_us_adj(conn, rows) -> int를 만든다. rows가 비면 0. rows가 한 종목(market US, code 하나)이 아니면 ValueError. 그 종목의 저장된 줄 가운데 min(rows의 date) 이상인 (date, adj_factor)를 읽어 adj_ratio에 넘긴다. 단 그 구간에 저장된 줄이 없는데 더 이른 저장 줄이 있으면 ValueError('수정계수를 이어 붙일 겹치는 날이 없음')로 실패시키고, 저장된 줄이 아예 없으면 0을 돌려준다. abs(ratio - 1) <= 1e-6이면 아무것도 고치지 않고 0(이때는 아래 빠진 날 점검도 하지 않는다. 고칠 것이 없고 새 줄 upsert가 값을 맞추기 때문). ratio가 1이 아니면, b 이상인 저장 날짜가 모두 rows에 있는지 확인하고 하나라도 빠지면 ValueError('수정계수를 이어 붙일 응답이 잘렸거나 날이 빠짐: k일')로 실패시킨다(건수만. 빠진 줄만 옛 계수로 남아 구간 안에 가짜 등락이 다시 생기는 것을 막음. 저장에 없는 새 날이 응답에 있는 것은 정상). 모두 있으면 한 번의 update로 date < b인 그 종목 줄의 adj_factor에 ratio를 곱하고 고친 줄 수를 돌려준다. commit은 하지 않는다. close·open·high·low·volume은 건드리지 않는다.\n(5) run()의 save()에서 source가 tiingo이고 rows가 있으면 start_run 뒤, 새 줄 저장(SAVE['prices']) 앞에 rescale_us_adj를 같은 연결·같은 트랜잭션에서 부른다. 순서가 중요하다: 새 줄을 먼저 저장하면 옛 계수를 잃어 ratio를 구할 수 없다. 저장이나 계수 고치기가 예외를 내면 기존 실패 경로대로 rollback되어 그 종목은 계수도 줄도 하나도 바뀌지 않고 failed로 남는다. 연결이 끊기면 기존 db()가 save를 처음부터 다시 하므로 두 번 곱해지지 않는다(끊긴 트랜잭션은 사라짐). 고친 줄이 있으면 그 종목 로그 줄 끝에 ', 수정계수 이어 고침 N줄'을 붙이고 issues에는 넣지 않는다. conn이 없으면(건수만 확인) 부르지 않는다. 또 source가 tiingo이고 rows가 비어 있으면(Tiingo가 빈 목록을 줬거나 모든 줄의 종가가 0·빈 값이라 다 건너뜀) 60일(최소 5일) 창을 물었으므로 정상일 수 없다: 0건 success로 기록하지 않고 failed로 센다(HttpError('tiingo: 0건') 같은 길, 메시지에 본문 없음). 이 0건 실패는 run()에만 두고 tiingo_daily 자체의 빈 목록 반환은 그대로 둔다.\n(6) quant/ingest/sources.py tiingo_daily에 strict_adj: bool = False 인자를 더하고 plan()만 strict_adj=True로 부른다. True이면 응답이 목록이 아니거나, 종가가 양수인 줄의 adjClose가 없거나 유한한 양수가 아니면 HttpError('tiingo: 수정 종가를 못 읽은 줄 k개')를 낸다(지금은 계수 1.0으로 바꿔 넣는데, 그 값이 겹치는 날이 되면 옛 줄 전체를 망친다). 기본값 False의 동작은 그대로 둔다: quant/dl/backfill.py와 quant/ingest/etf_shares.py가 쓴다.\n(7) 테스트: 새 파일 tests/test_ingest_adj.py(순수 함수·run 순서, 가짜 연결), 새 파일 tests/integration/test_adj_rescale_pg.py(실제 Postgres, 이 저장소의 다른 통합 테스트처럼 TEST_DATABASE_URL이 없으면 건너뜀 — CI의 db 잡이 돌린다). 통합 테스트는 run()이 commit하므로 다른 통합 테스트와 겹치지 않는 종목 코드 TESTADJ를 쓰고, 끝날 때(실패해도) 그 종목의 prices_daily·instruments 줄과 dataset이 TESTADJ인 ingest_runs 줄을 지운다. universe의 US_ETFS·US_STOCKS·US_HISTORY(plan()이 days >= 365이면 실제 펀드 코드 6개를 작업에 넣는다)를 모두 monkeypatch로 빈 목록이나 TESTADJ만 든 목록으로 바꿔 끼워, 긴 백필(days=400)에서도 가짜 시세가 TESTADJ 외 코드로 commit되지 않게 한다. tests/integration/test_store_pg.py가 TEST01·SPY를 쓰므로 그 코드는 쓰지 않는다.\n(8) 문서: docs/DATA_SOURCES.md에 수정계수 이어 고치기 문단을 더한다(왜, 60일 겹침, 겹치는 날 없음·응답에 빠진 날·수정 종가 못 읽음·0건은 그 종목 실패, 이미 어긋난 구간이 60일보다 길면 수동 실행 `ingest`의 days=400·sources=tiingo로 고친다는 것). docs/LAB.md '주문 없는 실시간 장부' 절에 한 줄: U의 재료인 DB 미국 수정 종가와 원/달러가 이 수집 고침으로 바로잡혔고, 장부 규칙과 VERSION은 그대로이며 이미 적은 날은 고치지 않는다.",
      "done_when": [
        "tests/test_ingest_adj.py의 adj_ratio 표 시험: ㉠ 계수가 같으면 ratio 1 ㉡ 1% 배당(옛 1.0 → 새 0.99)이면 0.99 ㉢ 4:1 분할이면 0.25 ㉣ 역분할 1:10이면 10 ㉤ 겹치는 날 여럿이면 가장 이른 날을 씀 ㉥ stored가 비면 None ㉦ 겹치는 날 없음은 ValueError ㉧ 옛·새 계수가 0·음수·NaN·무한대이면 ValueError",
        "rescale_us_adj 표 시험(가짜 연결, ratio가 1이 아닌 배당 상황): ㉠ 응답이 저장 날짜를 모두 포함하고 저장에 없는 새 날도 있으면 정상(고친 줄 수 반환) ㉡ 응답 가운데 하루가 빠지면 ValueError ㉢ 응답 끝(가장 최근 저장일)이 빠지면 ValueError ㉣ 종가 0이라 건너뛴 날이 저장에 있으면 ValueError ㉤ ratio가 1이면 날이 빠져도 ValueError 없이 0 ㉥ 어느 오류든 update가 불리지 않았음을 단언. 메시지에 값이 없고 건수만 있다",
        "plan 시험: us_last에 TEST01이 2030-06-19이면 today=2030-06-20·days=5의 요청 startDate가 2030-04-20이고, us_last에 없는 종목은 2030-06-15, days=400이면 두 종목 모두 400일 전이다. 마지막 저장일이 석 달 전이면 startDate가 그 날보다 60일 앞이다. 종목마다 요청 1회이고 기존 '매일 수집은 50건 이하' 테스트가 그대로 통과한다",
        "run() 순서 시험(가짜 연결·store 함수 바꿔 끼우기): tiingo 작업에서 rescale_us_adj가 upsert_prices보다 먼저 같은 연결로 1회 불리고 commit은 그 뒤 1회다. fred·data.go.kr 작업과 conn 없는 실행에서는 0회다. upsert_prices가 예외를 내면 commit 전에 rollback이 불리고 그 종목은 failed, 다음 종목은 계속된다. 고친 줄이 3이면 로그에 '수정계수 이어 고침 3줄'이 있고 summary['issues']는 늘지 않는다. Tiingo가 빈 목록 []을 준 경우와 모든 줄의 종가가 0인 경우 둘 다 그 종목이 failed이고 ingest_runs가 success로 남지 않으며 rescale_us_adj·upsert_prices가 불리지 않는다",
        "tiingo_daily(strict_adj=True)가 adjClose 키 없음·None·0·음수·숫자가 아닌 글자·NaN·응답이 dict인 경우 모두 HttpError를 내고, 종가가 0인 줄은 기존처럼 건너뛴다. strict_adj를 주지 않으면 adjClose 없음이 기존처럼 계수 1.0이다(두 동작을 각각 단언)",
        "tests/integration/test_adj_rescale_pg.py: 합성 종가와 배당 1회·4:1 분할 1회·배당 1회를 가진 가짜 Tiingo(그날까지 일어난 사건만 adjClose에 반영)를 만들고, 긴 백필 1회(days=400, US_HISTORY·US_ETFS·US_STOCKS는 바꿔 끼워 TESTADJ 외 코드가 DB에 안 들어감을 단언) 뒤 사건을 지나는 날마다 run(days=5)을 돌리되 중간에 12일을 쉰다. 끝난 뒤 DB의 모든 날짜에서 close * adj_factor가 마지막 날 기준 정답과 상대 오차 1e-9 안이고 빠진 날이 없으며, 같은 날 run을 한 번 더 돌려도 값이 그대로다(두 번 곱하지 않음). 저장 단계에서 일부러 예외를 낸 실행은 어느 줄의 adj_factor도 바꾸지 않는다. 겹치는 날이 없는 응답과 가운데 하루가 빠진 응답은 failed 기록을 남기고 줄을 하나도 저장하지 않는다. CI의 db 잡이 확인한다",
        "이미 어긋난 상태 시험(같은 통합 테스트 파일): 옛 방식(최근 5일 줄만 새 계수, 그 앞은 옛 계수)으로 만든 DB에서 run(days=5) 한 번으로 모든 날짜가 정답과 상대 오차 1e-9 안이 된다",
        "docs/DATA_SOURCES.md에 `rescale_us_adj`와 `sources=tiingo`가, docs/LAB.md '주문 없는 실시간 장부' 절에 `수정 종가`와 `VERSION`이 든 줄이 있다(grep으로 확인)",
        "npm run typecheck와 npm test 통과"
      ],
      "stop_if": [
        "prices_daily에 미국 종목 줄을 Tiingo 말고 다른 소스가 쓰는 코드가 있어 한 종목 안에 기준이 다른 계수가 섞일 때"
      ],
      "model": "opus",
      "paths": [
        "quant/ingest/store.py",
        "quant/ingest/run.py",
        "quant/ingest/sources.py",
        "tests/test_ingest_adj.py",
        "tests/test_ingest.py",
        "tests/integration/test_adj_rescale_pg.py",
        "docs/DATA_SOURCES.md",
        "docs/LAB.md"
      ],
      "needs": [
        1
      ]
    },
    {
      "id": 3,
      "title": "KRX 지수·ETF 받기가 모르는 응답이나 아직 안 올라온 거래일을 휴장일로 굳히지 않게 한다",
      "task": "문제: quant/kr/krx_index.py raw()(60줄)와 quant/ingest/krx.py raw_day()(57줄)는 `data.get('OutBlock_1') or data.get('outBlock_1') or data.get('output') or []`라서, HTTP 200인데 아는 키가 없는 오류 응답도 빈 목록 = 휴장일이 된다. run()은 그날을 manifest에 0으로 적고 다음 날로 넘어간다. 그러면 실시간 장부(ledger10·ledger_cand·ledger16·ledger18)가 다음 날을 먼저 적고, 빠진 날은 마지막 기록보다 앞이라 다시 적지 않는다. --recheck 7이 나중에 자료를 채워도 장부는 이미 지나갔다. 또 ETF 서비스는 휴장일에도 줄을 주고(값이 비었거나 앞 날을 되풀이), 거래일 아침에도 값이 비었거나 앞 날을 되풀이한 줄을 줄 수 있다(quant/forecast/round10.py etf_trading_days). 그런 줄은 줄 수가 양수라 manifest에 양수로 굳고 --recheck(0인 날만 다시 부름)가 못 고친다.\n\n할 일:\n(1) quant/ingest/krx.py에 공용 함수 out_block(data, source: str, d: date) -> list[dict]를 만들고 raw()와 raw_day()가 이것만 쓰게 한다. 규칙:\n  - data가 dict가 아니면 HttpError.\n  - OutBlock_1·outBlock_1·output 가운데 있는 첫 키의 값을 쓴다. 목록이면 그대로, dict면 한 줄, None이나 빈 글자면 빈 목록, 그 밖의 형은 HttpError. 목록 원소가 dict가 아니면 HttpError.\n  - 세 키가 모두 없을 때: data가 완전히 빈 {}이고 휴장일 달력(quant.kr_calendar.is_kr_session)이 그날을 휴장이라고 하면 빈 목록, 그 밖(다른 키가 있음, 거래일, 달력 지원 연도 밖)은 모두 HttpError.\n  - 요청한 날과 다른 BAS_DD·basDd가 오면 지금처럼 HttpError(지금의 구분 글자 '-'·'/' 지우기와 '다른 날' 문구를 유지).\n  - 메시지에는 소스 이름·날짜·'응답 모양 이상'만 쓰고 본문·키 이름·코드를 넣지 않는다.\n  raw(fetch, what, d, key)와 raw_day(fetch, market, d, key)의 이름·인자·반환형은 그대로 둔다(tests/test_ledger10.py가 KI.raw를 바꿔 끼운다).\n(2) krx_index.run()에서 '받은 날' 판정을 둔다. 'ok_day(what, d, raw_rows, parsed, prev)'로 꺼내 단독 시험하게 한다. 달력이 거래일이라고 하는 날(KR_MIN_YEAR~KR_MAX_YEAR이고 is_kr_session(d) 참)에만 적용하고, 그 밖(휴장일·KR_MIN_YEAR 앞 연도 — 기존 2010년 가짜 응답이 여기라 영향 없음·KR_MAX_YEAR 뒤 연도)에는 적용하지 않는다:\n  - 공통: 원본 줄은 있는데 parse 결과가 0줄이면(필드 이름이 바뀐 셈) HttpError 길로 멈춘다.\n  - idx: parse 결과에 이름이 '코스피 200'인 줄이 있고 그 종가가 값(비어 있지 않음)이어야 받은 날이다. 아니면 못 받은 날.\n  - etf·etf_all: 코드 069500 줄이 있고 종가가 값이며 거래대금(value)이 0보다 커야 받은 날이다. 게다가 (종가, 거래대금)이 prev의 (종가, 거래대금)과 같으면 앞 날 되풀이로 보고 못 받은 날이다. prev의 정의(round10.etf_trading_days와 같은 기준): 'd보다 앞선 날 가운데 069500 줄의 종가가 값이고 거래대금이 0보다 큰 가장 늦은 줄'. 이번 run에서 받은 줄(buf)과 저장된 kr/<what>/ 연도별 parquet(d의 해, 없거나 해당 줄이 없으면 작년)을 합쳐서 찾는다. 휴장일에 저장된 빈 값·되풀이 줄은 종가 없음·거래대금 0이면 건너뛰므로 prev가 되지 않는다(휴장일 줄이 값을 갖고 앞 날과 같은 되풀이 줄이면 그 줄은 prev 후보가 되지만, 휴장일 줄은 앞 날 되풀이이므로 prev와 값이 같아 결과가 같다). d보다 뒤의 날은 prev로 쓰지 않는다(--recheck로 옛 0인 날을 다시 부를 때 그 뒤 날이 이미 저장돼 있어도 d보다 앞선 날과 비교한다). 후보가 없으면 되풀이 검사 생략.\n  - 보류를 풀어 주는 '받은 날'은 달력상 거래일(KR_MIN_YEAR~KR_MAX_YEAR이고 is_kr_session 참)이면서 위 값 검사를 통과한 날만이다. 달력 밖 연도(KR_MAX_YEAR 뒤)는 원본 줄이 1줄 이상인 날이다. 휴장일 줄(ETF 서비스가 휴장일에도 주는 빈 값·되풀이)과 KR_MIN_YEAR 앞 연도 날은 보류를 풀지 못한다.\n  - '못 받은 날'은 아래 (3)에서 빈 응답과 같은 길(not_ready/보류)로 보낸다. 거래일이 아니라고 달력이 말하는 날(휴장일)의 같은 줄은 지금처럼 그대로 저장한다.\n(3) '빈 응답'(원본 0줄)이거나 (2)의 '못 받은 날'인 날 d를 이렇게 나눈다. '거래일로 봄' = 연도가 KR_MIN_YEAR~KR_MAX_YEAR이고 is_kr_session(d)가 참, 또는 연도가 KR_MAX_YEAR보다 뒤(달력이 없으면 모름이므로 거래일 쪽, 이때는 (2)의 값 검사는 하지 않고 빈 응답만 해당). KR_MIN_YEAR보다 앞 연도는 기존 동작(0으로 적음) 그대로다.\n  - 거래일로 안 봄(빈 응답인 휴장일): 지금처럼 manifest에 0.\n  - 거래일로 봄 + (last - d).days < WAIT_DAYS(상수 7, --recheck 7과 같은 창): manifest에 적지 않고 그 자리에서 멈춘다. stopped = 'not_ready', 반환 dict에 'wait': d의 날짜 글자를 더한다. d 뒤의 날은 부르지 않는다(장부가 d를 건너뛸 수 없게).\n  - 거래일로 봄 + 7일 이상 지남(달력에 없는 임시휴장일 수 있음): 보류 목록에 두고 다음 날로 간다. 뒤의 어느 날이 (2)에서 정한 '받은 날'이면 그때 보류한 날들을 아래 교차 확인을 거쳐 0으로 적는다. 교차 확인(etf·etf_all만, idx는 확인 없이 0): run()이 같은 store의 kr/idx/manifest.json을 읽어 보류한 날의 값을 본다. 지수 값이 0(지수도 그날 빈 응답 = 임시휴장이 확인됨)이면 0으로 적고 '거래일인데 줄 없는 날 k일을 휴장으로 적음'을 건수로 로그에 남긴다. 지수 값이 양수(지수가 줄을 줬으니 거래일임이 증명됨)이거나 manifest에 그날이 없으면(모름) 0으로 적지 않고 stopped = 'stale', 'wait' = 그 날(가장 이른 것)로 끝낸다(0으로 굳히면 7일 창 밖이라 --recheck도 못 고치고, 지수 때문에 달력에 남은 그날을 ledger16·ledger18이 영구히 기다리며 종료 0으로 멈추기 때문). 끝까지 받은 날이 안 나오면 보류한 날을 적지 않고 stopped = 'stale', 'wait' = 가장 이른 보류 날로 끝낸다. 보류한 날 뒤에 휴장일 줄만 있고 거래일 받은 날이 없으면 이 경우(stale)다.\n  - not_ready로 멈췄을 때 보류 목록이 남아 있으면 stale로 본다.\n  - 호출 상한(calls)에 닿았을 때 보류 목록이 남아 있으면: 보류한 날은 적지 않고 stopped = 'calls'(종료 0, 다음 실행이 이어 받음)로 하되 'wait' = 가장 이른 보류 날을 함께 돌려준다(etf가 보류한 날을 지나가지 못하게).\n  - 기존 HttpError 길(응답 모양 이상·다른 날짜·(2)에서 필드가 바뀐 0줄)은 stopped를 지금 형식('HttpError: ...')으로 두되 'wait' = 그 날 d(보류 목록이 있으면 더 이른 쪽)을 함께 돌려준다. 멈춰도 그 전까지 받은 줄과 manifest는 지금처럼 flush로 저장하고 보류한 날은 적지 않는다.\n(4) main()의 반복을 run_all(fetch, store, key, whats, calls, *, recheck=0, last=None, log=print, sleep=time.sleep) -> int로 꺼낸다. idx가 'wait'를 돌려주면(not_ready·stale·calls·HttpError 모두) 이어지는 etf·etf_all은 last를 그 날의 하루 전으로 줄여 부른다(ETF만 앞서가면 지수와 ETF 날짜를 합친 달력으로 장부가 지수 없는 날을 적는다). idx는 etf보다 먼저 돌고 manifest를 flush한 뒤이므로 (3)의 교차 확인이 읽는 지수 manifest가 최신이다. 종료 코드: stopped가 None·'calls'·'not_ready'면 0(아직 안 올라온 것은 흔한 일이고 장부는 그 전날까지 적어도 된다), 'stale'이나 HttpError가 하나라도 있으면 1. --what idx·etf·etf_all 하나만 고른 실행도 run_all을 쓴다.\n(5) quant/forecast 아래 장부 코드는 고치지 않는다. 자료가 d에서 멈추면 지금 코드로도 장부가 d를 건너뛰지 못한다.\n(6) 문서: docs/DATA_SOURCES.md의 한국 수집 종료 코드 문단에서 'KRX 백필은 … 하루 전체가 키 없는 응답이면 휴장일로 굳는 한계가 남는다'를 이번 동작(아는 키가 없으면 실패, 두 시장이 모두 빈 목록이면 휴장일)으로 고치고, krx_index의 not_ready·stale·종료 코드, 거래일 값 검사(지수 코스피 200 종가, ETF 069500 종가·거래대금·앞 날 되풀이와 prev 정의), 지수 manifest 교차 확인(지수가 줄을 준 날은 ETF가 7일 넘게 비어도 휴장으로 적지 않고 stale)을 더한다. docs/LAB.md '주문 없는 실시간 장부' 절의 '언제' 줄에 '거래일인데 줄이 아직 없으면 그 전날까지만 받고 기다린다(7일 지나고 뒤 날짜에 줄이 있으면 휴장으로 봄)'를 더한다.\n(7) 테스트는 tests/test_krx_index.py와 tests/test_kr_sources.py에 더한다. 기존 테스트(2010년 휴장일 0줄, tests/test_ledger10.py의 recheck)는 고치지 않고 통과해야 한다.",
      "done_when": [
        "out_block 표 시험(raw와 raw_day 양쪽으로): 목록·한 줄 dict·빈 목록·None·빈 글자는 정상, 응답이 목록·키 셋 모두 없음 + 다른 키(respCode 같은 가짜 키)·값이 숫자·원소가 글자는 HttpError. {}는 2026-12-25(휴장)면 빈 목록, 2026-12-22(거래일)와 2015-06-15(달력 밖)면 HttpError. 메시지에 가짜 본문 글자·가짜 키가 없음을 단언한다",
        "run 시험: 2026-12-14(월)~12-22(화), last=2026-12-22에서 12-21이 빈 목록이면 manifest에 12-21과 12-22가 없고 12-22는 요청되지 않으며 stopped는 'not_ready', wait는 '2026-12-21', 12-18까지의 줄은 저장돼 있다. 같은 store로 12-21이 채워진 응답을 주면 12-21·12-22가 모두 저장된다",
        "run 시험: 12-25(휴장)가 빈 목록이면 0으로 적고 다음 거래일로 넘어간다. 달력은 거래일이라는데 빈 날이 last보다 7일 이상 앞이고 뒤 날짜에 줄이 있으면 0으로 적고 끝까지 받는다(임시휴장, idx 기준). 뒤 날짜도 모두 비면 어느 날도 0으로 적지 않고 stopped 'stale'이다. 경계로 (last - d)가 6일이면 not_ready, 7일이면 보류다. KR_MAX_YEAR 다음 해의 평일이 비면 not_ready다. 보류한 날이 남은 채 calls 상한에 닿으면 stopped 'calls'이고 wait가 가장 이른 보류 날이며 그 날은 manifest에 없다",
        "run 시험(ETF·지수 값 검사, 2026년 거래일): ㉠ etf에서 069500 종가가 빈 값인 줄 ㉡ 거래대금이 0인 줄 ㉢ 앞 받은 날과 (종가, 거래대금)이 같은 되풀이 줄 — 셋 모두 last 가까이면 not_ready로 멈추고 manifest에 그날이 없고 저장도 안 된다(7일 이상 앞이고 뒤에 정상 날이 있고 지수 manifest에서 그날이 0이면 보류 후 0으로 적힘). ㉣ 같은 줄이 휴장일(2026-12-25)에 오면 지금처럼 그대로 저장된다. ㉤ idx에서 '코스피 200' 줄의 종가가 빈 값이면 ㉠과 같은 길이다. ㉥ 2010년 날짜의 기존 가짜 응답(거래대금 칸 없음)은 값 검사 없이 지금처럼 저장된다. ㉦ 정상 줄(종가·거래대금 양수, 앞 날과 다름)은 저장된다",
        "prev 정의 시험(etf): ㉠ 12-24 정상(종가 A·거래대금 B) → 12-25(휴장) 종가 빈 값 줄(휴장이라 저장됨) → 12-28이 12-24와 같은 (A, B) 되풀이이면 not_ready로 멈추고 12-28은 manifest에 없다. 같은 run 안에서 12-24·12-25·12-28을 연달아 받는 경우와, 12-24·12-25는 앞 run에서 저장돼 있고 12-28만 다음 run에서 받는 경우(저장된 parquet에서 prev를 읽음) 양쪽에서 같다. ㉡ 12-18이 0(manifest)이고 12-21이 이미 저장된 상태에서 recheck로 12-18을 다시 부를 때, 12-18의 prev는 12-17이다(12-21이 아님): 12-18이 12-17과 다르고 12-21과 같은 값이어도 12-18은 받은 날로 저장되고, 12-18이 12-17의 되풀이면 못 받은 날이다",
        "보류 교차 확인 시험(etf): ㉠ idx manifest에서 보류한 날이 양수 + etf가 7일 넘게 비어 있고 etf 뒤 날이 정상 → 0으로 적지 않고 stopped 'stale', wait가 그 날이다. ㉡ idx manifest에서 그날이 0 + etf 빔 + 뒤 날 정상 → 0으로 적음(건수 로그). ㉢ idx manifest에 그날이 없음 → 0으로 적지 않고 stale. ㉣ idx 실행(what=idx)에서는 이 확인 없이 기존대로 0으로 적음. ㉤ 보류한 거래일 뒤에 휴장일 줄(빈 값 또는 되풀이)만 있고 거래일 정상 줄이 없으면 보류가 풀리지 않고 stale이며 어느 날도 0으로 적히지 않는다",
        "run 시험: 거래일에 원본 줄은 있는데 이름·코드 필드가 모두 바뀌어 0줄로 읽히면 HttpError 길로 멈추고 manifest에 그날이 없고 'wait'가 그날이다. 휴장일이면 0으로 적는다. 중간에 HttpError가 나도 앞서 받은 날은 저장되고 보류한 날은 적히지 않는다",
        "run_all 시험: idx가 12-21에서 not_ready면 etf의 마지막 요청 날이 12-18이고 종료 값 0, stale이면 1, 모두 받으면 0, 호출 상한(calls)으로 끝나면 0이다. idx가 12-21에서 HttpError로 멈추면 종료 값 1이고 etf의 마지막 요청 날은 12-18이다(wait로 etf를 묶음). 그 다음 실행에서 idx가 같은 12-21에서 not_ready(종료 0)여도 etf 저장에는 12-21이 없다",
        "장부 연결 시험(tests/test_krx_index.py): 가짜 store에 run_all로 받은 idx·etf를 krx_index.load로 읽어 round10.kr_calendar에 넣으면, 12-21이 비었던 실행 뒤에는 달력 마지막 날이 2026-12-18이고 자료가 채워진 다음 실행 뒤에는 12-21이 달력에 들어 있다(장부가 그날을 건너뛰지 않는 근거)",
        "docs/DATA_SOURCES.md에 '휴장일로 굳는 한계가 남는다'가 없고 `not_ready`와 `stale`이 있으며, docs/LAB.md에 '그 전날까지만 받고 기다린다'가 있다(grep으로 확인)",
        "npm run typecheck와 npm test 통과(기존 tests/test_krx_index.py·tests/test_ledger10.py·tests/test_kr_sources.py의 기존 단언을 지우거나 느슨하게 하지 않음)"
      ],
      "stop_if": [
        "기존 테스트나 문서에서 KRX가 휴장일에 OutBlock_1 키 없이 다른 키를 준다는 실제 기록이 나올 때",
        "2024년 이후 날짜를 쓰는 기존 테스트의 가짜 ETF·지수 응답이 새 값 검사(거래대금·종가) 때문에 깨지고 그 테스트를 고치지 않고는 풀 수 없을 때"
      ],
      "paths": [
        "quant/kr/krx_index.py",
        "quant/ingest/krx.py",
        "tests/test_krx_index.py",
        "tests/test_kr_sources.py",
        "docs/DATA_SOURCES.md",
        "docs/LAB.md"
      ],
      "needs": [
        2
      ]
    }
  ]
}
```

## 이전 라운드 지적 (PM이 반영했는지 확인)
1. [medium] Step 3: 되풀이 검사에 쓰는 prev('같은 run에서 직전에 받은 날, 없으면 저장된 parquet에서 069500의 가장 늦은 날 값')의 정의가 두 경우에 틀린다. (가) 휴장일 바로 다음 거래일: ETF 서비스는 휴장일에도 줄을 주고(docs/LAB_RESULTS.md 770줄: 지수 4,163일, ETF 4,412일), 그 줄은 값이 비었거나 되풀이다. 계획은 휴장일 줄을 '지금처럼 그대로 저장'하므로 12-25(휴장)의 빈 줄이 가장 늦은 값이 된다. 그러면 12-28에 12-24를 되풀이한 줄이 와도 빈 값과 비교되어 받은 날로 통과하고, manifest에 양수로 굳어 틀린 종가로 장부가 적힌다. 기준으로 삼은 round10.etf_trading_days는 종가 없음·거래대금 0인 줄을 먼저 빼고 비교하므로 '같은 기준'도 아니다. (나) 다시 부른 날: --recheck로 0인 날 d를 다시 부를 때 d보다 뒤의 날이 이미 저장돼 있으면 prev가 d 뒤의 값이 된다. 앞 날 되풀이를 놓치고, 저장된 뒤 날이 d를 되풀이한 줄이면 정상인 d를 '못 받은 날'로 잘못 본다. 고치는 법: prev를 'd보다 앞선 날 가운데 069500 종가가 있고 거래대금이 0보다 큰 가장 늦은 줄(이번 run에서 받은 줄과 저장된 parquet을 합쳐서)'로 정한다. run 시험에 두 경우를 더한다: ㉠ 12-24 정상 → 12-25 빈 값 줄(휴장, 저장됨) → 12-28이 12-24 되풀이면 not_ready(같은 run과 다음 run 양쪽), ㉡ 12-18이 0이고 12-21이 저장된 상태에서 recheck로 12-18을 부를 때 12-17과 비교한다.
2. [medium] Step 3: 보류한 ETF 날을 '뒤에 받은 날이 있으면 0(휴장)'으로 적는 규칙이, 지수 자료로 거래일임이 이미 증명된 날에도 적용된다. 이 규칙의 근거는 '달력에 없는 임시휴장일 수 있음'인데, 같은 store의 kr/idx/manifest.json에서 그날이 양수면 임시휴장이 아니다. 이때 0으로 적으면 '모름을 휴장일로 치지 않는다'는 계획의 원칙과 어긋나고, 7일 창 밖이라 --recheck도 다시 부르지 않는다. 결과도 나쁘다. 그날은 지수 때문에 round10.kr_calendar에 남으므로 ledger16은 'U 종가 없음 → 다음에 다시', ledger18은 'ETF 자료 없음 → 다음에 다시'에서 매번 break하여 종료 0으로 조용히 영구히 멈춘다. 고치는 법: etf·etf_all에서는 보류한 날을 0으로 적기 전에 kr/idx manifest를 보고, 그날이 양수면 0으로 적지 않고 stale(종료 1, wait = 그 날)로 드러낸다. 지수 manifest가 0이거나 그날이 없을 때의 처리도 한 줄로 정한다. 시험에 'idx 양수 + etf 7일 넘게 빔 + etf 뒤 날 정상 → 0으로 안 적고 stale'과 'idx 0 + etf 빔 → 0으로 적음'을 더한다.
3. [low] Step 3: 보류를 풀어 주는 '받은 날'에 휴장일이 들어가는지 적혀 있지 않다. ETF 서비스는 휴장일에도 줄을 주고 계획은 그 줄을 그대로 저장하므로, 구현에 따라서는 보류한 거래일 뒤의 휴장일 줄(빈 값·되풀이)만으로 보류가 풀려 0으로 적힐 수 있다. '보류를 푸는 받은 날은 달력상 거래일이면서 (2)의 값 검사를 통과한 날(달력 밖 연도는 원본 줄이 있는 날)만'이라고 한 줄로 못박고, '보류한 날 뒤에 휴장일 줄만 있으면 stale' 시험을 하나 더한다.
4. [low] Step 1: 발표 달력 시험은 모은 (계열, 기준일)이 '2030-03-01 이후 기준일' 집합과 '같다'고 단언하는데, 새 창은 45일·200일이라 가짜 서버에 3월 1일 앞 기준일이 있으면 그것도 모여 단언이 깨진다. 가짜 서버의 자료를 2030-03-01부터만 두거나, 모은 것 가운데 2030-03-01 이후만 골라 비교한다고 적어 둔다.

## PM이 지난 지적을 반영한 기록 (PM의 말일 뿐이니 계획 본문으로 확인한다)
1. 반영: Step 3 (2)에서 prev를 'd보다 앞선 날 중 069500 종가가 있고 거래대금이 0보다 큰 가장 늦은 줄(이번 run에서 받은 줄 + 저장된 parquet)'로 고쳤다. round10.etf_trading_days(596~604줄)가 종가 없음·거래대금 0을 먼저 빼는 것과 같은 기준이다. d보다 뒤의 날은 쓰지 않는다. done_when에 'prev 정의 시험'(12-24 정상 → 12-25 빈 줄 → 12-28 되풀이: 같은 run·다음 run 양쪽, 그리고 12-18 recheck 때 12-17과 비교)을 더했다.
2. 반영: Step 3 (3)에 지수 manifest 교차 확인을 넣었다. etf·etf_all이 보류한 날을 0으로 적기 전에 kr/idx/manifest.json을 본다. 지수가 양수면 stale(wait=그 날), 0이면 0으로 적음, 그날이 없으면(모름) stale. idx는 확인 없이 기존대로. run_all이 idx를 먼저 돌리고 flush하므로 최신 값을 읽는다(krx_index.py 124~148줄 흐름). done_when에 '보류 교차 확인 시험' ㉠~㉣을 더했고, 임시휴장 시험은 '지수 manifest 0'을 전제로 맞췄다. 문서 항목에도 교차 확인을 넣었다.
3. 반영: Step 3 (2)에 '보류를 푸는 받은 날 = 달력상 거래일이면서 값 검사를 통과한 날(달력 밖 연도는 원본 줄이 있는 날). 휴장일 줄은 못 푼다'를 못박았고, '보류한 날 뒤에 휴장일 줄만 있으면 stale' 시험(보류 교차 확인 시험 ㉤)을 더했다.
4. 반영: Step 1 발표 달력 시험에서 가짜 서버의 자료 기준일을 2030-03-01부터만 두고, 비교할 때도 기준일이 2030-03-01 이후인 것만 골라 비교한다고 적었다. 같은 종류(창이 넓어져 앞 날짜가 섞이는 경우)는 다른 스텝에 없어 더 고치지 않았다.

## 지난 감사 뒤 바뀐 곳 (엔진이 글자로 비교)
바뀌거나 새로 생긴 스텝: 1, 3
그대로인 스텝: 2

- **바뀐 곳만 보는 라운드(2.198.0)**: 앞의 두 라운드가 계획을 통째로 봤고 지난 라운드에 큰(high) 문제가 없었다. 위 '지난 감사 뒤 바뀐 곳'의 스텝과 그 영향 — 바뀐 스텝을 기다리는(needs) 스텝, 같은 파일·이름·숫자·규칙을 쓰는 스텝, 바뀐 글이 말하는 코드·테스트 — 만 본다. 그 안에서는 새로 쓴 문장을 하나씩 실제 코드와 맞춰 보고 medium까지 빠짐없이 적는다. 그 밖의 스텝은 다시 열어 확인하지 않는다.

## 감사 기준

- 저장소 코드(`CLAUDE.md`, `docs/ORCH_MANUAL.md`, 관련 소스)를 직접 읽고 계획이 실제 코드와 맞는지 본다. 없는 파일·함수를 가정하면 지적한다.

- 스텝 분할: 한 스텝이 너무 크거나(파일 다수·성격이 다른 일 혼합) 순서가 틀리면(뒤 스텝이 앞 스텝 결과에 의존하지 않는데 묶임, 또는 그 반대) 지적한다.

- `done_when`이 기계로 확인 가능한지(테스트·명령·grep·화면 문구). '잘 동작함' 같은 모호한 기준은 지적한다.

- 빠진 스텝·테스트·문서, 회귀 위험, 보안(인증·비밀값·권한), 데이터 손실 위험.

- **이미 된 일을 다시 만드는지(2.72.0)**: 계획 목표와 같은 기능(파일·함수·워크플로·라벨)이 저장소에 이미 있거나 `docs/changes/`(변경 기록 파일)·`src/lib/patchnotes.ts`(있으면)에 반영돼 있으면 high로 지적한다(근거 파일·버전을 적고, 계획을 닫고 인수인계를 고치라고 쓴다).

- 구현 Claude가 할 수 없는 일(`.github/`·`scripts/orch/` 수정, push·PR 생성, 허용 안 된 명령)을 스텝에 넣었는지. 허용 명령은 `npm`·`npx`·`node`·`python3`·`python`·`ls`·`cat`·`mkdir`·`echo`·`printf`·`head`·`tail`·`grep`·`wc`·`cd`·`git status/diff/log/add/rm/commit`로 시작하는 것뿐이고, 환경변수 앞붙임(`FOO=1 npm …`)·`env`·`bash -c`는 거부된다(→ package.json scripts로). 구현 AI는 웹(WebFetch·WebSearch·외부 사이트)을 못 쓴다 — 공식 페이지·외부 자료를 확인해야 하는 스텝은 high로 지적한다(2.93.3, ai-teaching #296이 이것으로 9시간 멈춤).

- `paths`·`needs`(병렬 실행용): 스텝 2개 이상인데 빠진 스텝이 있으면 low로 적는다(동시 실행이 안 걸림). 있으면: 같은 파일(공용 타입·설정·package.json·문서 목차 등)을 함께 바꾸는 스텝이 `needs`로 이어져 있는지, `paths`가 실제로 바뀔 파일을 다 덮는지 본다. 동시에 진행된 두 스텝이 같은 파일을 바꾸면 뒤 스텝을 다시 하게 된다.

- 모델(`model`)·`auto_merge`·`max_retries` 선택이 위험도에 맞는지.

- **경우 표(2.105.0)**: 판정·감시·동시성(줄 세우기·잠금·재시도)·외부 API 목록/페이지 읽기 코드를 바꾸는 스텝은 `done_when`에 해당하는 경우(빈 값·키 없음·잘리거나 페이지로 나뉜 목록·시간 초과·예외·설정 없음·이름 바꾼·지운 파일 경로·순서 A→B와 B→A)와 경우마다 테스트를 적어야 한다. 없으면 medium 이상으로 지적해 REVISE 한다. '모름'(읽기 실패·키 없음·잘림·시간 초과·예외·설정 없음)은 기본으로 실패·경고 쪽으로 처리하고 성공·'문제 없음'으로 치지 않는다(fail-closed) — '모름'을 성공으로 치는 스텝은 high.

- **화면 시안(2.143.0)**: 사용자가 '시안'·'화면 먼저 보여 줘'를 요청하면 계획에 `"kind": "mockup"`을 넣고 **스텝 하나**로 쓴다 — 고정 글(예시 숫자·문구를 화면 파일에 직접)로 화면만 그린다. `paths`는 화면 파일(`docs/impact-map.json` uiPaths)만, 데이터·테스트·DB·설정 파일은 넣지 않는다. 새 주소 화면이면 사진 목록(`scripts/screens/`의 화면 목록 파일)도 paths에 넣고 그 주소 한 줄만 더한다(지우기·다른 줄 고치기는 막힘). 시안 계획은 데이터 검사·전체 테스트·정식 검수 없이 화면 검사(사파리 390·360, 크롬 390)와 폰 사진만 돌아 빨리 나오고, 사용자가 사진을 보고 `orch:screen-ok`를 붙여야 반영된다. 데이터 연결은 시안 확인 뒤 보통 계획으로.

- 취향·문체만으로 REVISE 하지 않는다. high/medium 지적이 하나라도 있으면 REVISE, 아니면 OK.

## 결과 (반드시 작성)
`.orch/PLAN_REVIEW.json`에 아래 형식의 JSON만 쓴다.

{"verdict":"OK"|"REVISE","summary":"판정 근거 2~4줄","findings":[{"step":1,"severity":"high"|"medium"|"low","body":"무엇이 왜 문제이고 어떻게 고치면 되는지"}]}