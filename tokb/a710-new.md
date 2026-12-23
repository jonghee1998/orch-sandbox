너는 이 저장소의 계획 감사자다. PM(Claude)이 쓴 오케스트레이터 계획을, 구현에 들어가기 전에 감사한다. 저장소 코드는 바꾸지 않는다 (결과 파일 외에는 아무것도 쓰지 않는다).

라운드 3/3.

## 계획 (JSON)

```json
{
  "goal": "화면 요약과 상세가 일부만 들어오거나 멈춘 자료에서 목록 전체를 비우지 않고, 멈춘 값을 오늘 값처럼 말하지 않으며, 한 종목의 실패가 나머지 상세 저장을 막지 않게 하고, 상세 재무 숫자의 분기 중복·적자 PER 오류를 바로잡는다",
  "context": "대상은 quant/market.py, quant/snapshot.py(daily_brief 저장), quant/detail.py·quant/events.py(item_detail 저장)와 그 값을 그리는 화면이다. 매일 수집(ingest.yml) 끝에 python -m quant.snapshot이 돈다. 아침 브리프(brief.yml)는 ingest 실행이 성공(종료 코드 0)일 때만 이어서 돌므로, 상세만 실패했을 때 종료 코드를 1로 바꾸면 그날 AI 브리프까지 잃는다. 그래서 상세 실패는 종료 코드 0을 유지하고 로그의 '::warning' 줄로 드러낸다. 공통 규칙: 모름(값 없음·읽기 실패·예외·달력 밖)은 정상으로 치지 않는다. 공개 로그에는 예외 종류 이름·건수·공개 지표 id·공개 계열 이름·날짜만 쓰고 예외 원문·종목 키는 쓰지 않는다. 실데이터 금지, 테스트는 TEST01 같은 가짜 코드와 합성 값만 쓰고 인터넷·운영 DB에 접속하지 않는다. 사람 판단을 기다리는 다른 작업(#693)과 겹치지 않게 quant/kr/**, quant/forecast/**, quant/lab/**, quant/ingest/**, quant/brief/**, docs/** 는 고치지 않는다(읽기·import는 괜찮다). quant/kr_calendar.py와 quant/market_calendar.py도 import만 한다. docs/impact-map.json 규칙상 이 계획이 바꾸는 경로에 붙는 must 문서는 없다. 커밋 메시지와 .orch/SUMMARY.md에 'Docs-Impact: none - 문서 줄은 #693이 끝난 뒤 PM이 더함'을 적는다. 기존 테스트의 단언은 지우거나 약하게 하지 않는다(바뀐 규칙 때문에 고쳐야 하는 곳은 각 스텝에 적힌 것뿐). 백테스트·신호·주문 코드는 건드리지 않는다. 시도 0.",
  "max_retries": 2,
  "auto_merge": true,
  "try": "",
  "steps": [
    {
      "id": 1,
      "title": "화면 요약: 종목 대부분이 들어온 날을 기준일로 쓰고, 멈춘 지표는 오늘 변화·신호로 쓰지 않기",
      "task": "quant/market.py와 quant/snapshot.py를 고친다. 시작할 때 두 파일과 tests/test_snapshot.py·tests/test_snapshot_kr_narrow.py·tests/test_market_news.py·lib/macroFresh.ts·quant/ingest/filings_check.py의 weekdays_after·local_today를 읽는다.\n\n[가] 기준일 — quant/market.py에 ref_day(prices, groups, back=5)를 더한다. groups는 코드 목록들의 목록이다. '살아 있는 열' = 그 묶음의 코드 중 표에 있고 값이 하나라도 있는 열. 표의 마지막 back개 줄을 늦은 날부터 보며 살아 있는 열이 있는 모든 묶음에서 값이 있는 열이 절반 이상(개수*2 >= 살아 있는 열 수)인 첫 날을 돌려준다. 그런 날이 없으면(한 묶음이 오래 멈춤) 표 전체에서 한 묶음이라도 절반 이상인 가장 늦은 날. 표가 비었거나 살아 있는 열이 없으면 None. 절반 이상인 날이 표 어디에도 없으면 표의 마지막 날. (물러난 기준일은 아래 [나]의 '시장 멈춤'이 걸러 낸다.)\n수익률 — market.py에 returns_at(prices, ref, days=(21,63,126))를 더한다: ref까지 자르고, 살아 있는 열의 절반 이상이 값이 있는 줄만 남긴 뒤(그 묶음 전체가 빠진 날을 거래일로 세지 않기 위해) 남은 마지막 줄이 ref와 같으면 period_returns, 다르거나 비면 모두 NaN. period_returns 자체는 바꾸지 않는다.\n미국 기준일 = 묶음 [U.SECTORS, U.US_STOCK_NAMES, U.COUNTRIES], 한국 기준일 = 묶음 [고른 주식, 고른 ETF]. universe_rows는 이 기준일을 받아 묶음별로 returns_at을 쓴다. 기준 수익률 bench도 같은 기준일로 자르고 그날 값이 있을 때만 계산한다(없으면 [None, None, None]). 한국 bench는 KOSPI가 기준일에 값이 있고 기존 조건(126개 초과)을 만족하면 KOSPI, 아니면 KR_BENCH가 기준일에 값이 있을 때 KR_BENCH, 둘 다 아니면 None 셋.\nbuild_payload는 미국 표를 기준일까지 자르고, 기준일에 값이 있는 열만 trend_light·breadth·signals에 넘긴다. main은 기준일을 daily_brief 날짜와 as_of로 쓴다(지금의 us.index[-1] 대신). 기준일이 None이면 지금의 '시세가 아직 없음 → 건너뜀'과 같게 0으로 끝낸다.\n\n[나] 멈춘 값 — build_payload에 now(시간대 있는 datetime, 기본 None)를 더하고 main은 항상 현재 시각을 넘긴다(테스트가 넣을 수 있게 main의 본문을 run(conn, now=None, out=print) 함수로 나누고 now가 None이면 run 안에서 datetime.now(timezone.utc)). now=None이면 아래 거래일·나이 판정은 모두 건너뛴다(기존 테스트 호환).\n거래일 수 규칙(공통): 어떤 날짜 d와 그 시장 현지 오늘(같은 파일의 local_today) 사이 거래일 수 = d와 오늘 양끝을 뺀 거래일 수(quant.kr_calendar.kr_sessions·quant.market_calendar.us_sessions). 3일을 넘으면 '멈춤'. 달력이 ValueError(달력 밖 연도)를 내면 quant.ingest.filings_check.weekdays_after(d, 오늘 − 1일)로 평일을 센다(weekdays_after는 끝날을 포함하므로 '오늘 − 1일'을 넘겨야 양끝 제외와 맞는다). 예외는 밖으로 던지지 않는다.\n기준일 재잡기(핵심): now가 있고 [가]로 잡은 공통 기준일이 '멈춤'(3일 초과)이면, 바로 시장 전체를 비우지 않는다. ref_day의 두 번째 규칙(한 묶음이라도 절반 이상인 가장 늦은 날)으로 기준일을 한 번 다시 잡고, 그 날짜로 멈춤을 판정한다(미국·한국 각각). 이렇게 하면 한 묶음만 오래 멈추고 다른 묶음이 최신인 날에도 최신 묶음은 살아 있고, 멈춘 묶음의 r만 returns_at 때문에 None이 된다. back 값은 바꾸지 않는다. 재잡은 기준일도 3일을 넘으면 그때는 시장 멈춤이다.\n- 미국 멈춤 = (재잡기를 거친) 미국 기준일과 미국 현지 오늘 사이 거래일 수가 3일 초과. 미국 멈춤이면: 미국 종목 r·US bench는 모두 None, etf 지표(SPY·QQQ, KOSPI가 비어 대신 쓰는 EWY)는 새 값 대기, 추세 신호는 good None·text '데이터 부족'·gapPct None, trendLight state None, 폭 신호는 breadth above 0·total 0·good None·text '데이터 부족'(지금처럼 '업종 0개 중 0개가 상승 추세'가 나오지 않게), summary_line에 미국 방향 문장을 만들지 않는다. 위험 신호는 VIX·회사채 자료로 따로 판단한다.\n- 한국 멈춤 = 한국 기준일과 한국 현지 오늘 사이 거래일 수가 3일 초과. 한국 멈춤이면 KR 종목 r·KR bench가 모두 None(화면은 '아직 데이터가 없어요').\n- 개별 지표의 '새 값 대기'(계열마다 자기 날짜로 판정):\n  · etf: 마지막 날이 미국 기준일보다 이르거나 값이 없음(또는 위 미국 멈춤)\n  · kr(korea·kosdaq·vkospi 등 한국 지표): 마지막 날이 한국 기준일보다 이르거나 값이 없음(한국 기준일이 None이면 이 비교는 건너뜀), 또는 now가 있을 때 '그 계열 자기 마지막 날'과 한국 현지 오늘 사이 거래일이 3일 초과. 지수가 주식보다 하루 앞선 것은 정상. 지수(KOSPI)는 최신이고 주식·ETF만 멈춘 경우 korea 지표의 변화는 남고 KR r·bench만 None이다.\n  · macro: now가 있을 때 lib/macroFresh.ts judgeFresh와 같은 규칙. 오늘(KST) 이하 기준일만 보고, 나이(일) > max(14, 3 × 반올림한 최근 400일 간격 중앙값)이면 새 값 대기, 간격을 모르면(점 1개) 새 값 대기. 반올림은 JS Math.round와 같게 floor(x+0.5)\n값이 아예 없는 지표(계열 전체 없음)는 화면에서 지금처럼 모든 칸이 None이다(문구를 더하지 않는다). 값은 있는데 새 값 대기인 지표는 value만 남기고 change·dailyStd·m1·y1은 None, changeText는 넣지 않으며 note를 '새 값을 기다리는 중 · 마지막 YYYY-MM-DD'로 바꾼다(unit·searchOnly는 그대로). quote()에는 stale=False 인자를 더하고 기존 호출 결과는 그대로다.\n\n[다] 문장·신호 — summary_line: 변화를 소수 첫째 자리로 반올림해 0이면 '거의 그대로였'을 쓴다(지금은 0%를 '조금 내렸'으로 씀). 새 값 대기인 VIX로는 불안감 문장을 만들지 않는다. signals의 위험: 새 값 대기인 계열은 빈 계열로 넘긴다. VIX와 VXV는 둘 다 값이 있는 가장 늦은 같은 날의 값끼리 비교하고, 같은 날이 없으면 모름. 하나라도 나쁘면 False, 둘(VIX-VXV, 회사채) 다 알고 둘 다 좋을 때만 True, 나쁜 것이 없는데 하나라도 모르면 None. 모르는 쪽은 text에 'VIX 자료 없음' 또는 '회사채 자료 없음'을 붙이고, 둘 다 모르면 지금처럼 '데이터 부족'.\n\n[라] 종목 수 — load_kr_picked의 종류별 종목 수(totals)는 한국 전체의 마지막 날이 아니라 종류마다 센다(지수만 하루 앞서면 주식·ETF 수가 사라지던 문제). 종류·날짜별 count를 DB에서 묶어 가져오고(전 종목 줄은 가져오지 않는다), 종류마다 '최근 20일 count 최댓값의 절반 이상인 가장 늦은 날'의 수를 쓴다(마지막 날에 주식 1개만 들어와도 total이 1이 되지 않게). 테스트의 FakeCur도 새 문장에 맞게 고치되 옛 결과와 같다는 비교는 그대로 둔다.\n\n[마] 로그·기준일 되돌림 — run은 저장 뒤 한 줄로 '화면 기준일: 미국 …, 한국 …'을 쓴다. 새 값 대기이거나 값이 아예 없는 지표가 있으면 '::warning title=새 값 대기::'로 시작하는 줄 1개에 공개 이름과 날짜만 쓴다(값 없음은 'id(값 없음)'으로 구분). 대상에는 QUOTE_DEFS 지표 id 외에 위험 신호가 쓰는 VIXCLS·VXVCLS·BAMLH0A0HYM2 계열도 공개 계열 이름 그대로 넣는다(이 셋이 새 값 대기이거나 없으면 위험 신호가 '모름'이 되므로 로그에도 보여야 한다). KOSPI가 비어 korea를 EWY로 대신 보인 경우는 'korea(값 없음)'으로 적지 않고 대신 보인 EWY의 새 값 대기 여부로만 적는다(화면에 값이 있으므로). 저장 전에 daily_brief의 가장 큰 날짜(select max(date))를 읽어 새 기준일이 그보다 앞서면(화면은 가장 큰 날짜 행을 읽으므로 새 결과가 안 보임) '::warning title=기준일 뒤로 감::저장된 최신 YYYY-MM-DD, 새 기준일 YYYY-MM-DD' 한 줄을 쓰되 저장은 그대로 한다(날짜 두 개만 적는다). max가 None(첫 저장)이면 경고 없이 저장한다. 읽기가 예외를 내면 즉시 conn.rollback()을 부르고(psycopg는 한 트랜잭션 안에서 문장이 실패하면 rollback 전까지 다음 문장을 모두 거부하므로, 안 부르면 이어지는 저장이 실패해 홈 요약을 잃고 종료 코드가 0이 아니게 되어 AI 브리프까지 돌지 않는다) '::warning title=기준일 비교 못함::예외종류' 한 줄(종류 이름만)을 쓰고 저장은 그대로 한다. rollback 자체가 예외를 내도 삼킨다.",
      "done_when": [
        "python3 -m pytest -q tests/test_snapshot.py tests/test_snapshot_kr_narrow.py tests/test_market_news.py tests/test_events.py tests/test_detail.py 통과",
        "테스트: 한국 표의 마지막 날에 지수만 있고 주식·ETF는 전날까지면, 주식·ETF의 r이 None이 아니라 전날까지 자른 표로 계산한 값과 같고 bench KR도 같은 전날 기준이며 korea 지표의 change는 None이 아니다. 같은 자료에서 load_kr_picked의 totals에 stock·etf 수가 남는다",
        "테스트(종목 수): 주식 마지막 날에 1종목만 있고 그 전날은 300종목이면 totals의 stock이 300이다(1이 아님)",
        "테스트: 미국 종목 하나만 새 날짜가 있으면 기준일이 전날이고, run이 daily_brief에 저장하는 날짜와 payload.asOf가 전날이다. 절반 이상이 새 날짜면 새 날짜가 기준일이고, 새 날짜가 없는 종목만 r이 None이다",
        "테스트(ref_day·returns_at): 빈 표 → None, 한 묶음이 back보다 오래 멈춤 → 다른 묶음의 마지막 날이고 멈춘 묶음의 수익률은 모두 NaN, 중간 하루가 묶음 전체에서 빠짐 → 그 날을 세지 않고 수익률이 나옴, 한 종목만 비교할 날이 빠짐 → 그 종목만 NaN",
        "테스트(한 묶음만 멈춤, now 주입, 한국·미국 각각): 한 묶음(한국은 주식, 미국은 개별 주식 묶음)만 거래일 3일·4일·5일 멈추고 나머지 묶음(한국 ETF·지수, 미국 SPY·업종)은 최신 → 3일·4일·5일 모두 최신 묶음의 r과 bench(미국은 spx change·추세 신호 good도)가 None이 아니고 멈춘 묶음의 r만 None이다. 5줄 경계(back)를 넘기는 5일째에도 같다",
        "테스트(SPY가 기준일에 없음): spx의 change가 None이고 추세 신호 good이 None, US bench가 [None, None, None]",
        "테스트(한국 일부만 멈춤): KOSPI는 오늘까지 최신인데 주식·ETF가 모두 거래일 4일 이상 멈춤(now 주입, 묶음이 둘 다 멈춰 재잡은 기준일도 4일 초과) → KR 종목 r·KR bench가 모두 None이고 korea 지표의 change는 None이 아니다. 같은 자료에서 주식·ETF가 거래일 3일 멈춤이면 r이 전과 같이 나온다",
        "테스트(미국 시장 전체 멈춤): 미국 표의 모든 묶음이 거래일 4일 이상 멈춤(now 주입) → spx change None, 추세·폭 신호 good None, 추세 text는 '데이터 부족'이고 '상승 중'·'하락 쪽'이 없고 gapPct None, 폭은 above 0·total 0이고 text에 '업종 0개 중'이 없으며 '데이터 부족', trendLight state None, 미국 종목 r·US bench None, summary_line에 미국 방향 문장('미국은 …')이 없다. 거래일 3일 멈춤이면 정상으로 나온다",
        "테스트(멈춘 지표, now 주입): 매일 계열은 나이 14일 정상·15일 새 값 대기, 평소 7일 간격 계열은 21일 정상·22일 새 값 대기, 점 1개는 새 값 대기. 새 값 대기인 지표는 value는 남고 change·dailyStd·m1·y1이 None, changeText 키 없음, note에 마지막 날짜가 있다. now=None이면 나이를 보지 않는다",
        "테스트: 파이썬의 14·3·400이 lib/macroFresh.ts의 FRESH_MIN_LIMIT_DAYS·FRESH_GAP_MULT·FRESH_WINDOW_DAYS와 같은지 그 파일을 읽어 비교한다",
        "테스트(시장 멈춤 경계): 추석 연휴처럼 휴장일이 낀 구간은 거래일 3일까지 정상이고 4일이면 KR 종목 r·KR bench·KR 지표 변화가 모두 None. 달력 밖 연도(2028)는 평일 수로 판정해 '평일 3일 정상·평일 4일 멈춤'이고(끝날 제외, 오늘−1일을 weekdays_after에 넘김) 예외가 나지 않는다. 미국 멈춤일 때 VIX·회사채가 새 값이면 위험 신호의 good은 True 또는 False로 판단된다",
        "테스트(위험 신호 6경우): 둘 다 좋음 → True, VIX 나쁨+회사채 모름 → False, 회사채 나쁨+VIX 모름 → False, VIX 좋음+회사채 모름 → None, 회사채 좋음+VIX 모름 → None, 둘 다 모름 → None과 '데이터 부족'. VXV가 VIX보다 하루 늦으면 같은 날 값끼리 비교한 결과가 나온다",
        "테스트(문장): 변화 0.0과 -0.04는 '거의 그대로였', 0.3은 '조금 올랐', 새 값 대기 VIX가 35여도 '공포' 문장이 없음",
        "테스트(run 경고): 가짜 연결과 고정 now로 새 값 대기 지표가 있으면 '::warning title=새 값 대기::' 줄이 정확히 1개이고 그 줄에 해당 지표 id가 있으며, 계열 전체가 없는 지표는 같은 줄에 'id(값 없음)'으로 있다. VXVCLS(또는 BAMLH0A0HYM2)가 멈추면 그 계열 이름도 같은 줄에 있다. KOSPI가 비고 EWY로 대신 보인 경우 'korea(값 없음)'이 없다. 하나도 없으면 0개",
        "테스트(기준일 되돌림): 가짜 연결에서 daily_brief 최대 날짜가 새 기준일보다 늦으면 '::warning title=기준일 뒤로 감::' 1줄(날짜 두 개만)이 나오고 저장은 그대로 일어난다. 같거나 이르면 0줄. 최대 날짜가 None(행 없음, 첫 저장)이면 경고 0줄로 저장된다",
        "테스트(최대 날짜 읽기 실패): 읽기에서 예외를 낸 뒤 rollback이 불리기 전에는 execute가 예외(InFailedSqlTransaction 흉내)를 내는 가짜 연결로, '::warning title=기준일 비교 못함::예외종류' 1줄 + rollback 호출 + 저장이 성공함을 확인한다. rollback 자체가 예외를 내는 가짜 연결에서도 예외가 밖으로 안 나온다. 경고 줄에 예외 원문이 없다",
        "tests/test_snapshot.py의 기존 테스트가 단언을 바꾸지 않고 통과하고 npm test가 통과한다"
      ],
      "stop_if": [
        "daily_brief 표 구조나 .github/ 파일을 바꿔야만 할 때",
        "quant/ingest·quant/kr·quant/forecast 파일을 고쳐야만 할 때"
      ],
      "model": "opus",
      "paths": [
        "quant/market.py",
        "quant/snapshot.py",
        "tests/test_snapshot.py",
        "tests/test_snapshot_kr_narrow.py",
        "tests/test_market_news.py"
      ],
      "needs": []
    },
    {
      "id": 2,
      "title": "상세: 한 종목이 실패해도 나머지는 저장하고, 즐겨찾기를 못 읽은 날 사건 점을 지우지 않으며, 종목마다 자기 기준일을 담기",
      "task": "quant/detail.py, quant/events.py의 load_favorites, quant/snapshot.py의 상세 부분(스텝 1에서 만든 run 안의 '상세 화면 값' try 블록)을 고친다. 재무 계산(fundamentals_view)은 이 스텝에서 건드리지 않는다(스텝 3). 시작할 때 세 파일과 tests/test_detail.py·tests/test_events.py·quant/dbconn.py·quant/ingest/detail_check.py(읽기만)를 읽는다.\n\n[가] 키마다 나누기 — detail.build에 failed: list | None = None 인자를 더한다. 종목(payload universe)과 지표(QUOTE_DEFS) 키마다 계산과 json.dumps(값, ensure_ascii=False, allow_nan=False) 확인을 try로 감싸고, 예외가 나면 그 키는 결과에 넣지 않으며 failed에 (키, 예외 종류 이름)을 더한다(그 키의 옛 줄은 DB에 그대로 남는다). related 계산이 실패하면 지표 키 전부를 실패로 세고 종목은 그대로 만든다. 표에 열이 없는 종목은 지금처럼 실패가 아니라 건너뜀이다. failed를 주지 않아도 예외를 밖으로 던지지 않는다.\n\n[나] 자기 기준일 — 각 키의 값에 asOf(그 계열의 마지막 값 날짜 'YYYY-MM-DD')를 더한다. item_detail.date 열은 지금처럼 화면 요약 날짜 day를 쓴다(quant/ingest/detail_check.py가 요약 날짜와 비교하므로 바꾸지 않는다).\n\n[다] 즐겨찾기 모름 — load_favorites는 예외 클래스 이름이 UndefinedTable이면(로그인 표가 없는 DB) 빈 집합, 그 밖의 읽기 실패는 None을 돌려준다. 두 경우 모두 rollback은 한 번 부른다. 끊긴 연결에서는 rollback 자체도 예외를 내므로 load_favorites는 그 rollback 예외를 삼키고 (읽기 실패였다면) None을 돌려준다(밖으로 던지지 않는다). favorites가 None이면 build는 사건 후보를 만들지 않고, detail.save(conn, details, day, keep_events=True)로 저장해 'Q:'로 시작하지 않는 키 중 기존 줄 data에 events가 있는 것은 기존 events·group을 새 data에 이어 붙인다. keep_events 기본값은 False이고 그때의 저장 결과는 지금과 같다. 지표 키의 events는 늘 새로 계산한 값을 쓴다.\n\n[라] 한 번 더 — snapshot에 상세 저장 함수 save_details(conn, payload, day, reconnect=None, out=print)를 만들어 load_inputs → load_favorites → build → save를 한다. 도중에 예외가 나면 rollback하고(끊긴 연결에서 rollback이 또 예외를 내도 삼킨다), dbconn.is_lost(conn)이고 reconnect가 있으면 새로 연결해 처음부터 한 번만 더 한다(연결이 멀쩡한 실패는 다시 하지 않는다). reconnect() 호출 자체도 같은 try 안에 두어, DbConnectError 등 어떤 예외가 나도 밖으로 던지지 않고 '상세 실패' 처리(아래 [마])로 넘긴다(재연결 시도는 1회뿐). load_favorites가 끊긴 연결 때문에 None을 돌려준 경우도 is_lost로 보고 같은 재시도를 한다. 새로 연 연결은 끝나면 닫는다. main은 reconnect로 dbconn.connect(url)을 run에 넘긴다(run에 reconnect=None 인자를 더한다). 이미 저장한 홈 요약은 영향받지 않는다. 지금 상세 블록 끝의 사건 후보 개수 줄(EV.count_line(...))은 save_details 안에서 저장 성공 뒤에 그대로 유지하되, 그 줄을 만들다 난 예외는 '상세 실패'로 세지 않고(이미 저장됐으므로) 종류 이름만 담은 '::warning title=사건 개수 줄 실패::예외종류' 한 줄로 낸다.\n\n[마] 로그·종료 코드 — 성공 줄은 지금 형식('상세: N개 (…)')을 유지한다. 실패한 키가 있으면 '::warning title=상세 일부 실패::K개(예외종류 개수, …)', 즐겨찾기를 못 읽었으면 '::warning title=즐겨찾기 못 읽음::이전 사건 후보를 그대로 둠', 통째로 실패하면 '::warning title=상세 실패::예외종류'와 기존처럼 '상세 실패: 예외종류' 줄을 쓴다. 지금은 예외 원문({e})을 함께 찍는데 종류만 남긴다. 종목 키·코드·예외 원문은 쓰지 않는다. 종료 코드는 0 그대로이며, 그 이유(ingest 실행이 실패로 끝나면 brief.yml이 돌지 않아 그날 AI 브리프를 잃음)를 코드 주석에 적는다.",
      "done_when": [
        "python3 -m pytest -q tests/test_detail.py tests/test_events.py tests/test_snapshot.py tests/test_snapshot_details.py tests/test_detail_check.py tests/test_dbconn.py 통과",
        "테스트: 종목 3개 중 하나의 계산이 예외(price_stats를 monkeypatch)면 나머지 2개와 지표는 결과에 있고 failed에 그 키와 종류 이름만 있다. 값에 NaN이 섞인 키도 같은 방식으로 빠진다. related가 예외면 'Q:' 키는 모두 failed이고 종목은 남는다. 표에 없는 종목은 failed에 없다",
        "테스트: 한국 계열이 미국보다 하루 짧으면 KR 키의 asOf는 한국 마지막 날이고 US 키의 asOf는 미국 마지막 날이다. save에 넘어가는 date 값은 두 키 모두 day다",
        "tests/test_events.py의 load_favorites 테스트: 정상은 기존 단언 그대로, 이름이 UndefinedTable인 가짜 예외는 빈 집합, RuntimeError는 None, 실패 두 경우 모두 rollback 1회, rollback도 예외를 내는 가짜 연결에서 RuntimeError 읽기 실패는 예외 없이 None(기존 '표가 없어도 상세 계산은 그대로' 단언은 가짜 예외 이름만 UndefinedTable로 바꿔 유지)",
        "테스트(save_details, 가짜 연결): 끊긴 연결 → 재연결 1회 뒤 저장되고 새 연결이 닫힘. 재연결 뒤에도 실패 → 재연결은 1회뿐이고 '::warning title=상세 실패::' 1줄. 멀쩡한 연결에서 예외 → 재연결 0회. reconnect=None이고 끊김 → 실패 줄만. load_favorites가 끊긴 연결로 None → 재연결 1회. reconnect()가 DbConnectError를 냄 → 재연결 시도 1회, '::warning title=상세 실패::DbConnectError' 1줄, 재시도 없음. 여섯 경우 모두 예외가 밖으로 나오지 않는다",
        "테스트(run): reconnect가 DbConnectError를 내는 상황에서도 daily_brief 저장은 이미 commit돼 있고 run 반환값은 0이다",
        "테스트(사건 개수 줄): 정상 저장 뒤 사건 개수 줄이 출력에 나온다. count_line을 예외로 monkeypatch하면 '상세 실패' 줄은 없고 '사건 개수 줄 실패' 경고 1줄만 나오며 저장은 이미 되어 있고 재연결·재시도는 없다",
        "테스트: 예외 문구에 'SECRET-TEXT'와 'US:TEST01'을 넣어도 출력에 두 글자가 나오지 않고 종류 이름만 나온다. 멀쩡한 연결에서 즐겨찾기가 None이면 save가 keep_events=True로 불리고 '즐겨찾기 못 읽음' 경고가 1줄이다. 모두 정상이면 '::warning' 줄이 0개다",
        "테스트(run): 상세가 통째로 실패해도 daily_brief 저장은 이미 commit돼 있고 반환값은 0이다",
        "tests/integration/test_snapshot_detail_pg.py(TEST_DATABASE_URL 없으면 건너뜀, CI db 잡이 실제 Postgres로 실행): keep_events=True면 기존 events·group이 있는 종목 줄은 새 차트와 옛 events·group이 함께 남고, events가 없던 줄과 'Q:' 줄은 새 값 그대로이며, 새 키는 그냥 들어간다. keep_events=False면 새 값만 남는다. 넣은 가짜 키는 테스트 끝에 지운다",
        "tests/test_detail.py의 기존 테스트가 단언을 바꾸지 않고 통과하고 npm test가 통과한다"
      ],
      "stop_if": [
        "item_detail 표 구조(마이그레이션)를 바꿔야만 할 때",
        "quant/ingest/detail_check.py를 고쳐야만 통과할 때"
      ],
      "model": "opus",
      "paths": [
        "quant/detail.py",
        "quant/events.py",
        "quant/snapshot.py",
        "tests/test_detail.py",
        "tests/test_events.py",
        "tests/test_snapshot.py",
        "tests/test_snapshot_details.py",
        "tests/integration/test_snapshot_detail_pg.py"
      ],
      "needs": [
        1
      ]
    },
    {
      "id": 3,
      "title": "재무: 같은 분기를 두 번 더하지 않고, 최근 4분기 적자면 PER을 내지 않기",
      "task": "quant/detail.py의 fundamentals_view와 tests/test_detail.py만 고친다. 시작할 때 둘을 읽는다.\n① 끝 날짜가 같은 분기 줄이 시작일만 다르게 둘 이상이면 접수일이 늦은 줄 하나만 쓴다. 접수일이 같으면 회사가 직접 보고한 줄을 연간−9개월로 계산한 줄보다 먼저 쓴다. 지금은 같은 분기를 두 번 더해 PER이 틀리고 그 분기의 매출이 빈다.\n② 최근 4분기가 모두 있고(기존 300일 조건) 순이익 합이 0 이하면 per는 None, perBasis는 '최근 4분기 적자'로 둔다. 지금은 예전 연간 흑자 EPS로 넘어가 적자 회사에 PER이 나온다. 4분기가 다 없을 때 연간 EPS를 쓰는 길은 그대로다.\n테스트는 TEST01 같은 가짜 값과 합성 숫자만 쓴다.",
      "done_when": [
        "python3 -m pytest -q tests/test_detail.py 통과",
        "테스트: 끝 날짜가 같고 시작일이 하루 다른 분기 줄이 섞여도 quarters에 그 분기가 한 번만 나오고 매출이 늦게 접수된 값이며, PER이 중복 없는 4분기 합으로 계산된다",
        "테스트: 끝 날짜·접수일이 모두 같은 두 줄(직접 보고 vs 연간−9개월 계산)이면 직접 보고한 값이 남는다",
        "테스트: 4분기 합이 0 또는 음수이고 예전 연간 EPS가 양수면 per는 None이고 perBasis는 '최근 4분기 적자'다. 3분기만 있으면 예전처럼 연간 EPS를 쓴다",
        "tests/test_detail.py의 기존 테스트가 단언을 바꾸지 않고 통과하고 npm test가 통과한다"
      ],
      "stop_if": [
        "quant/ingest 파일을 고쳐야만 할 때"
      ],
      "paths": [
        "quant/detail.py",
        "tests/test_detail.py"
      ],
      "needs": [
        2
      ]
    },
    {
      "id": 4,
      "title": "화면: 종목 상세의 기준일을 그 종목 날짜로 보이고, 새 값 대기·0%일 때 '왜 올랐나'·'조금 불안'이라 쓰지 않기",
      "task": "이미 있는 화면의 글자만 고치는 refinement다(색·배치·컴포넌트 추가 없음, .claude/skills/impeccable의 'Launcher unavailable' 절차).\n\n① lib/detail.ts의 Detail 타입에 asOf?: string을 더한다. quant/detail.py가 item_detail.data에 넣는 그 종목의 마지막 시세 날짜('YYYY-MM-DD')다. app/stock/[code]/page.tsx 90줄 '데이터' 칸의 hint를 det.asOf가 있으면 그 날짜, 없으면(옛 줄) 지금처럼 det.date로 보인다. asOf가 문자열이 아니거나 YYYY-MM-DD 꼴이 아니면 없는 것으로 본다 — 이 판단은 lib/format.ts의 순수 함수 asOfText(asOf: unknown, date: string | undefined): string으로 만들고 둘 다 없으면 '—'를 돌려준다. hint 글은 '<날짜> 기준'이다.\n\n② lib/edgeCache.ts의 SHAPE를 'v2'로 올린다(9줄 주석의 규칙: 담는 값의 타입을 바꾸면 올린다).\n\n③ lib/format.ts에 whyTitle(v, up, down, flat)을 더한다: 유한한 숫자이고 0보다 크면 up, 0보다 작으면 down, 0·null·undefined·NaN은 flat. app/indicator/[id]/page.tsx 87줄은 whyTitle(q.change, '오늘 왜 올랐나', '오늘 왜 내렸나', '오늘 왜 움직였나'), app/stock/[code]/page.tsx 61줄은 whyTitle(item?.r[0], '왜 올랐나', '왜 내렸나', '왜 움직였나')로 바꾼다. tests/filings-page.test.mjs가 종목 화면 원문에서 '왜 올랐나' 글자와 순서를 확인하므로 문구는 화면 파일에 그대로 둔다.\n\n④ 홈(app/page.tsx 100줄)의 '조금 불안' 표시는 value만 보고 붙는다(VIX 20 이상, VKOSPI 25 이상). 새 값 대기 지표(change가 null)는 멈춘 값이므로 표시를 붙이지 않게, 이 판단을 lib/format.ts의 순수 함수 isWarnLevel(id: string, value: number | null | undefined, change: number | null | undefined): boolean로 빼고 app/page.tsx가 그것을 쓴다. 규칙: id가 vix면 value ≥ 20, vkospi면 value ≥ 25이고 change가 유한한 숫자일 때만 true, 그 밖의 id는 false. 표시 색·문구는 그대로다.",
      "done_when": [
        "npm run typecheck와 npm run test:node 통과",
        "tests/format.test.mjs: whyTitle이 1.2 → up, -0.1 → down, 0·null·undefined·NaN → flat. asOfText가 ('2026-01-05','2026-01-06') → '2026-01-05', (undefined,'2026-01-06') → '2026-01-06', (123,'2026-01-06')와 ('엉뚱','2026-01-06') → '2026-01-06', (undefined, undefined) → '—'",
        "tests/format.test.mjs: isWarnLevel('vix', 25, 0.5) → true, ('vix', 25, null) → false, ('vix', 19.9, 0.5) → false, ('vkospi', 25, -1) → true, ('vkospi', 25, null) → false, ('vkospi', 24, 1) → false, ('spx', 99, 1) → false, ('vix', null, 1) → false",
        "tests/edgeCache.test.mjs: getDetail로 담긴 캐시 주소에 '/v2/'가 있고, 같은 키의 '/v1/' 주소에 옛 값을 미리 넣어 두어도 그 값을 읽지 않고 DB에서 읽는다. 가짜 DB의 data에 asOf를 넣으면 getDetail 결과에 asOf가 그대로 있다",
        "원문 검사 테스트(tests/format.test.mjs): app/stock/[code]/page.tsx와 app/indicator/[id]/page.tsx에 '?? 0) >= 0 ?'가 없고 둘 다 whyTitle(을 쓰며, 종목 화면이 asOfText(det?.asOf, det?.date)를 쓰고, app/page.tsx가 isWarnLevel(을 쓰며 '(q.value ?? 0) >= 20'이 없다",
        "tests/filings-page.test.mjs·tests/event-marks.test.mjs·tests/screens-routes.test.mjs가 수정 없이 통과한다",
        "npm run build 통과. 화면 넘침·서버 오류는 CI의 screens 잡이 확인한다"
      ],
      "stop_if": [
        "새 화면·새 카드나 app/globals.css 변경이 필요할 때"
      ],
      "paths": [
        "lib/detail.ts",
        "lib/edgeCache.ts",
        "lib/format.ts",
        "app/page.tsx",
        "app/stock/[code]/page.tsx",
        "app/indicator/[id]/page.tsx",
        "tests/format.test.mjs",
        "tests/edgeCache.test.mjs"
      ],
      "needs": [
        2
      ]
    }
  ]
}
```

## 이전 라운드 지적 (PM이 반영했는지 확인)
1. [medium] Step 1: ref_day(back=5)와 '기준일(ref)과 현지 오늘 사이 거래일 3일 초과 = 시장 멈춤'이 맞물려, 한 묶음만 멈춘 자료에서 시장 전체가 비는 날이 생긴다. 예: 한국 주식이 월요일 D까지만 있고 ETF·지수는 화·수·목·금까지 정상, 오늘은 다음 주 월요일. 마지막 5줄 안에 두 묶음이 모두 절반 이상인 날 D가 있으므로 ref=D이고, D와 오늘 사이 거래일은 4일이라 '한국 멈춤'이 된다. 그러면 최신인 ETF의 r과 KR bench까지 모두 None이다. 하루 뒤에는 D가 5줄 밖으로 밀려 ref가 ETF의 마지막 날로 가고 ETF가 다시 나온다. 즉 3일째는 나옴, 4일째는 전부 빔, 5일째는 다시 나옴이 된다. 미국도 같다. 개별 주식 묶음만 4일 멈추면 SPY·업종이 최신인데 spx 변화, 추세·폭 신호, 미국 r이 모두 None이 된다. 주식과 ETF는 서로 다른 API로 들어오고(quant/ingest/sources.py의 KR_ENDPOINTS), Tiingo는 종목마다 따로 받으므로(quant/ingest/run.py) 실제로 생길 수 있다. 목표의 '일부만 들어오거나 멈춘 자료에서 목록 전체를 비우지 않고'와 반대다. 지금 done_when은 'back보다 오래 멈춤'만 봐서 이 경계를 놓친다. 고치기: now가 있고 공통 기준일이 멈춤(3일 초과)이면, ref_day의 두 번째 규칙(한 묶음이라도 절반 이상인 가장 늦은 날)으로 기준일을 다시 잡은 뒤 그 날짜로 시장 멈춤을 판정한다. back만 4로 줄이면 자료가 하루 더 늦은 날 같은 문제가 남는다. 테스트 추가(now 주입, 한국·미국 각각): 한 묶음만 거래일 3일·4일·5일 멈추고 나머지 묶음은 최신 → 4일과 5일 모두 최신 묶음의 r·bench(미국은 spx change·추세 신호도)가 None이 아니고 멈춘 묶음의 r만 None이다.
2. [medium] Step 1: [마]의 '저장 전 select max(date)를 읽고 실패하면 이 비교만 건너뛴다'에 두 문제가 있다. (1) psycopg는 한 트랜잭션 안에서 문장이 실패하면(시간 초과 등) rollback 전까지 다음 문장도 모두 거부한다. rollback 지시가 없어 그대로 구현하면 이어지는 save가 InFailedSqlTransaction으로 실패해 그날 홈 요약을 잃고, 종료 코드도 0이 아니어서 AI 브리프까지 돌지 않는다. done_when의 가짜 연결 테스트는 이 상태를 흉내 내라고 적지 않아 통과할 수 있다. (2) '최대 날짜 읽기가 예외면 경고 없이 저장된다'는 이 계획의 공통 규칙 '모름(읽기 실패·예외)은 정상으로 치지 않는다'와 어긋난다. 고치기: 읽기 실패 시 rollback하고 저장은 그대로 하되 '::warning title=기준일 비교 못함::예외종류' 한 줄(종류 이름만)을 쓴다고 적는다. 테스트는 예외 뒤 rollback이 불리기 전에는 execute가 예외를 내는 가짜 연결로 '경고 1줄 + 저장됨'을 확인한다. daily_brief에 행이 없어 max가 None인 경우(첫 저장)는 경고 0줄로 저장된다는 테스트도 더한다.
3. [low] Step 1: 미국 멈춤일 때 추세·폭 신호의 good과 trendLight.state만 None으로 정하고 text·gapPct·breadth 값은 적지 않았다. app/page.tsx는 good과 상관없이 s.text를 그대로 보여 주고 quant/brief/run.py도 signals를 통째로 AI 입력에 넣는다. good만 None으로 바꾸면 '판단 못 함' 옆에 'S&P 500이 200일 평균보다 …% 위 (장기 상승 중)'이라는 멈춘 말이 남는다. 추세 text는 '데이터 부족'(또는 '새 값을 기다리는 중'), gapPct는 None, breadth는 above 0·total 0으로 한다고 적고, done_when의 '미국 일부만 최신' 테스트에 text에 '상승 중'·'하락 쪽'이 없다는 단언을 더한다. 폭 text가 '업종 0개 중 0개가 상승 추세'가 되는 것도 '데이터 부족'으로 바꿀지 함께 정한다.
4. [low] Step 1: '새 값 대기' 경고에 들어갈 대상이 덜 정해졌다. 위험 신호는 QUOTE_DEFS에 없는 VXVCLS·BAMLH0A0HYM2도 쓰는데, 이 둘이 멈추면 위험 신호는 '모름'이 되지만 경고 대상은 '지표 id'라 로그에 안 나올 수 있다. 두 계열도 공개 계열 이름으로 같은 줄에 넣는다고 적는다. KOSPI가 없어 korea를 EWY로 대신 보인 경우에 'korea(값 없음)'으로 적을지도 정하고 테스트에 한 경우를 더한다.
5. [low] Step 2: save_details의 다섯 경우에 '다시 연결하는 것 자체가 실패'(reconnect()가 DbConnectError를 냄)가 없다. reconnect 호출이 예외 처리 밖에 있으면 예외가 밖으로 나가 종료 코드가 0이 아니게 되고 그날 AI 브리프를 잃는다. done_when에 'reconnect가 예외 → 재연결 시도 1회, 상세 실패 경고(종류 DbConnectError) 1줄, 예외가 밖으로 안 나옴, run 반환값 0'을 더한다.

## PM이 지난 지적을 반영한 기록 (PM의 말일 뿐이니 계획 본문으로 확인한다)
1. 반영: 스텝 1 [나]에 '기준일 재잡기'를 더했다. 공통 기준일이 멈춤(3일 초과)이면 ref_day 두 번째 규칙으로 한 번 다시 잡고 그 날짜로 시장 멈춤을 판정한다. 한 묶음만 3·4·5일 멈추는 한국·미국 테스트를 done_when에 더했다(최신 묶음 r·bench·spx 변화·추세 신호는 살고 멈춘 묶음 r만 None). 기존 '한국 일부만 멈춤' 테스트는 두 묶음이 모두 멈춘 경우로 분명히 했다.
2. 반영: [마]에 읽기 실패 시 즉시 rollback(rollback도 예외 삼킴)하고 '::warning title=기준일 비교 못함::예외종류' 1줄을 쓰고 저장은 그대로 하도록 적었다. 최대 날짜가 None(첫 저장)이면 경고 0줄. 'rollback 전에는 execute가 예외를 내는' 가짜 연결 테스트와 첫 저장 테스트를 더했다. 옛 '경고 없이 저장' 문장은 지웠다.
3. 반영: 미국 멈춤 때 추세 text '데이터 부족'·gapPct None, 폭은 above 0·total 0·good None·text '데이터 부족'으로 정했다. '미국 일부만 최신' 테스트를 '미국 시장 전체 멈춤'으로 바꾸고 '상승 중'·'하락 쪽'·'업종 0개 중' 없음 단언을 더했다(일부만 멈춤은 지적 1의 테스트가 맡음).
4. 반영: 새 값 대기 경고 대상에 VIXCLS·VXVCLS·BAMLH0A0HYM2 계열을 공개 이름으로 넣는다고 적었다(코드에서 snapshot.py가 이 계열을 쓰는 것을 확인). korea를 EWY로 대신 보일 때는 'korea(값 없음)'을 쓰지 않고 EWY 상태로만 적게 했고 테스트를 더했다.
5. 반영: 스텝 2 [라]에 reconnect() 호출도 같은 try 안에 두어 DbConnectError가 밖으로 안 나가게 했다. done_when에 reconnect 실패 경우(시도 1회·'상세 실패::DbConnectError' 1줄·재시도 없음)와 run 반환값 0 테스트를 더했다(dbconn.DbConnectError 존재 확인).
같은 종류 점검: 다른 스텝에 같은 종류(예외 삼키기·rollback 누락)는 스텝 2의 load_favorites rollback에 이미 있어 추가 수정 없음. 목표는 바꾸지 않았다.

## 지난 감사 뒤 바뀐 곳 (엔진이 글자로 비교)
바뀌거나 새로 생긴 스텝: 1, 2 · 맨 위 칸(goal·context 등)도 바뀜
그대로인 스텝: 3, 4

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