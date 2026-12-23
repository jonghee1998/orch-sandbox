너는 이 저장소의 PM(Claude)이다. 자동 모드라 사람 없이 계획 감사 지적을 반영해 계획을 고친다. 저장소 코드는 바꾸지 않는다(.orch/ 결과 파일 두 개만 쓴다).

감사 2/3라운드 결과: 수정 필요. 고치면 다음 라운드 감사가 자동으로 돈다.

## 지금 계획 (JSON)

```json
{
  "goal": "아침 AI 브리프의 일부 실패가 그날 전체를 잃거나 '이미 씀'·성공으로 넘어가지 않게 하고, 같은 날 다시 저장해도 뉴스 점수 기록이 남게 하며, 로그인한 기기 사이에서 뺀 관심 종목이 되살아나지 않게 한다",
  "context": "공통 규칙: (1) .github/, scripts/orch/, .claude/, docs/workflows/, docs/PM_HANDOFF.md, quant/forecast/, quant/kr/, db/migrations/ 는 바꾸지 않는다. 사람 판단을 기다리는 다른 계획(#693, 주문 없는 장부)과 겹치지 않게 하기 위해서다. (2) 가짜 값(가짜종목A, KR:TEST01, US:FAKEA)만 쓰고 테스트는 인터넷·실제 DB에 닿지 않는다. (3) 공개 로그에 종목 코드·이름, 뉴스 제목, AI 글, DB 오류 원문을 새로 찍지 않는다. 부분 이름·건수·예외 종류 이름만 찍는다. (4) docs/BRIEF.md의 '## 뉴스 점수' 절은 한 글자도 바꾸지 않는다. 그 절의 해시가 지침 버전이라 바뀌면 6개월 평가가 처음부터 다시 시작된다. (5) 기존 테스트를 지우거나 약하게 만들지 않는다. (6) 실험이 아니다(시도 0). 주문 코드 없음. 배경: .github/workflows/brief.yml(읽기만)은 prepare → 부분별 AI(write) → save 순서다. 예약 실행은 prepare에 --skip-if-done을 붙인다. in-main.json이 없으면 전체를 건너뛰고, 있으면 brief-io/in-*.json 이름마다 AI 작업 하나를 띄운다. 수동 실행(workflow_dispatch)의 inputs.parts는 쉼표로 고르고, 이름 a가 고른 w와 같거나 w+'-'로 시작하면 뽑힌다(빈칸이면 전부). brief-io 폴더 전체가 save 작업으로 전달된다. 새 날짜의 daily_brief 행은 quant/snapshot.py save가 ai 없이 만들고, 같은 날짜면 ai를 유지한다. 그래서 그 행의 ai 안에 있는 값은 모두 그 날짜에 쓴 것이다. 새 환경변수·표·패키지는 만들지 않는다. GitHub이 항상 주는 GITHUB_EVENT_NAME과 GITHUB_EVENT_PATH(이벤트 JSON 파일 경로)만 새로 읽는다(docs/ORCH_MANUAL.md '이 저장소 설정' 표에 이름을 더해야 하는지 확인하고, 필요하면 이름만 적는다). 완료하면 .orch/SUMMARY.md에 적고, docs/PM_HANDOFF.md를 고치지 않은 이유(#693과 같은 파일)도 적는다.",
  "model": null,
  "max_retries": 2,
  "auto_merge": true,
  "try": "",
  "steps": [
    {
      "id": 1,
      "title": "AI 출력 한 칸이 잘못돼도 나머지 저장, 같은 날 다시 저장해도 점수 기록 유지",
      "task": "바꿀 파일: quant/brief/core.py(check_main 154줄, _next 196줄, _quote_why 210줄, check_why 229줄), quant/brief/events.py(check_events 162줄), quant/brief/run.py(save 400줄, _insert_scores 235줄), tests/test_brief.py, tests/test_brief_events.py, docs/BRIEF.md, docs/NEWS_SCORE_EVAL.md.\n\n[가] 형식 검사. 지금은 AI 출력에서 객체여야 할 곳에 글자·목록이 오면 x.get이 AttributeError를 낸다. save의 except 목록(BriefError, JSONDecodeError, KeyError, TypeError, ValueError)에 이 예외가 없어 이미 검사한 다른 부분까지 저장되지 않는다. 경우를 이렇게 정한다.\n- check_main: 출력 전체·today·market이 객체가 아님, news·next·links가 목록이 아님, 그 원소가 객체가 아님, news 원소의 summary가 목록이 아님(글자면 한 글자씩 3줄로 통과하던 것을 막는다) → 어느 칸인지 적은 BriefError(main 부분만 실패). 키가 아예 없을 때의 지금 동작은 그대로 둔다. today.why_news는 목록이 아니면 빈 목록으로, 글자가 아닌 원소는 버린다.\n- _quote_why: 지표 하나의 evidence가 목록이 아니거나 원소가 객체가 아니면 그 지표만 버리고 skipped에 남긴다. 나머지 지표는 살린다.\n- check_why: 출력 전체가 객체가 아니거나 items 키가 없거나 items가 객체가 아니면 BriefError(그 부분 실패). 빈 객체 items: {}는 지금처럼 정상(0개)이다. 종목 하나의 evidence가 목록이 아니거나 원소가 객체가 아니면 그 종목만 버린다. evidence가 없거나 null이면 지금처럼 빈 목록이다. tags가 목록이 아니면 빈 목록으로 본다.\n- check_events: 사건 하나의 group이 글자가 아니면 그 사건만 건너뛴다. status가 found인데 sources가 목록이 아니면(없거나 null인 것은 지금처럼 빈 목록) '못 찾음'으로 저장하지 말고 형식 오류로 버린 뒤 notes에 남긴다(다음 날 다시 묻게). 출력 전체가 객체가 아니거나 events가 목록이 아니면(글자·객체·숫자·true·null 모두) 지금처럼 빈 결과로 통일한다(숫자·true는 지금 for 문에서 TypeError가 나므로 바뀌는 부분이다).\n- save: 마지막 안전망으로 부분마다 그 밖의 모든 Exception도 잡아 status[part] = '실패: 형식 오류(<예외 종류 이름>)'로 적고 다음 부분을 계속한다. 이 글에 예외 본문을 넣지 않는다. BriefError의 지금 글은 그대로 둔다.\n\n[나] 점수 장부(brief_scores). 지금은 save가 score_rows 결과 전부를 추가한다. 같은 날 main만 다시 쓰면 앞 실행에서 새로 쓴 종목이 fresh=False 줄로 또 들어가고, score_eval.select_records는 (날짜, 종류, 대상)마다 마지막 줄만 보므로 그 종목 점수가 '새로 쓰지 않음'으로 평가에서 빠진다. 고치는 방법: save가 넣기 전에 'select kind, key from brief_scores where brief_date = %s'로 그 날짜에 이미 있는 (종류, 대상)을 읽는다. 이번에 새로 쓴 줄(fresh가 True)은 항상 넣는다. 넘어온 줄(fresh가 False)은 그 (종류, 대상)이 장부에 아직 없을 때만 넣는다. 이 읽기가 실패하면 rollback하고 한 줄도 넣지 않으며 '뉴스 점수 장부: 저장 실패(<예외 종류>)'를 찍는다. 브리핑 저장은 이미 끝난 그대로 둔다. 스텝 2가 이 '읽기 실패'와 '걸러서 0줄인 정상'을 구별할 수 있게, save가 선택 인자 problems(목록, 기본값 None)를 받아 읽기·추가 실패 때 'ledger'를 append하도록 이 스텝에서 인자만 미리 만들어 둔다(종료 코드 처리는 스텝 2). score_rows의 반환값, _insert_scores의 반환 형식, backfill_scores의 동작, score_eval.py(사전 등록된 평가 규칙)는 바꾸지 않는다. 장부의 옛 줄을 고치거나 지우지 않는다.\n\n[다] 문서. docs/BRIEF.md에는 '## 점수 평가 명령' 절 뒤에 새 절 '## 저장 규칙(형식이 틀렸을 때)'을 만들어 위 [가]·[나]를 짧게 적는다. '## 뉴스 점수' 절은 바꾸지 않는다. docs/NEWS_SCORE_EVAL.md는 맨 아래 '고친 기록'에 한 줄만 덧붙인다: 날짜, 같은 날 다시 저장할 때 넘어온 줄을 중복해서 적지 않게 했다는 것, 평가 규칙과 문턱은 그대로이며 이 고침 전에 이미 적힌 줄도 그대로 둔다는 것(그런 줄은 평가 건수의 '새로 쓰지 않음'에 들어간다).\n\n테스트에는 실제 score_eval.select_records를 불러 장부 줄이 평가에 남는지 끝까지 확인하는 것을 넣는다. tests/test_brief_events.py의 _Conn/_Cur와 tests/test_brief.py의 _ScoreConn 가짜 DB 방식을 따른다.",
      "done_when": [
        "npm run typecheck와 npm test가 통과한다",
        "tests/test_brief.py: check_why에 종목 2개(하나는 evidence가 ['글자'], 하나는 정상)를 넣으면 예외 없이 정상 종목 하나만 남는다. evidence가 객체일 때도 같다",
        "tests/test_brief.py: check_why에 [] · 'x' · {} · {'items': ['x']} · {'items': None}을 넣으면 각각 BriefError이고, {'items': {}}는 0개로 통과한다",
        "tests/test_brief.py: check_main에서 today가 글자, market이 목록, news 원소가 글자, news 원소의 summary가 글자('금리가'), next 원소가 글자, links 원소가 글자, 출력 전체가 목록인 일곱 경우가 각각 BriefError다(다른 예외 종류면 실패). quotes의 한 지표 evidence가 ['글자']면 그 지표만 빠지고 다른 지표는 남는다",
        "tests/test_brief_events.py: found인데 sources가 객체나 글자인 사건은 줄로 저장되지 않고 notes에 남으며, 같은 출력의 정상 사건은 저장된다. group이 목록인 원소가 있어도 예외가 없다. 기존 test_check_events_rejects_garbage 옆에 events가 숫자(5)·true인 경우를 더해 빈 결과임을 단언한다(기존 단언은 그대로)",
        "저장 전체 테스트: out-main.json은 정상이고 out-why-us.json은 형식이 틀린 폴더로 save를 부르면 예외가 없고, main은 daily_brief에 저장되며 status['why-us']는 '실패'로 시작한다. 검사 함수가 가짜 RuntimeError를 던지게 바꿔도 다른 부분은 저장되고, 출력 글에 그 예외 본문이 없다",
        "장부 테스트(순서 A→B): 첫 저장에서 종목 KR:TEST01을 새로 쓰고(점수 1), 같은 날 두 번째 저장에서 main만 새로 쓴다. 장부에 쌓인 모든 줄을 score_eval.select_records에 넣으면 KR:TEST01이 점수 1로 남고 '새로 쓰지 않음' 건수가 0이다. 고치기 전 코드로는 이 테스트가 실패해야 한다",
        "장부 테스트(순서 B→A): main을 먼저 저장하고 같은 날 종목만 저장하면, 뉴스 줄이 장부에 한 번만 있고 generated_at이 첫 저장 시각이다. 같은 종목을 두 번 새로 쓰면 두 줄이 모두 있고 select_records는 뒤의 점수를 고른다",
        "장부 테스트(실패): 이미 있는 줄을 읽는 쿼리가 예외를 던지면 brief_scores 추가 0회, rollback 1회 이상이고 daily_brief update는 이미 실행돼 있으며 problems에 'ledger'가 들어간다. 장부에 없는 넘어온 줄은 fresh=False로 추가된다. 넘어온 줄이 모두 이미 장부에 있어 거른 뒤 0줄이면 problems는 비어 있다(정상)",
        "docs/BRIEF.md의 '## 뉴스 점수' 절이 그대로다: quant.brief.core.rules_version(BRIEF.md 내용)의 작업 전 값과 작업 후 값이 같고, 두 값을 .orch/SUMMARY.md에 적는다. git diff로 quant/brief/score_eval.py가 바뀌지 않았음을 확인한다"
      ],
      "stop_if": [
        "score_eval.py의 사전 등록 규칙이나 문턱을 바꾸지 않고는 고칠 수 없다고 판단되면 멈추고 .orch/BLOCKED.md에 이유를 적는다"
      ],
      "model": "opus",
      "paths": [
        "quant/brief/core.py",
        "quant/brief/events.py",
        "quant/brief/run.py",
        "tests/test_brief.py",
        "tests/test_brief_events.py",
        "docs/BRIEF.md",
        "docs/NEWS_SCORE_EVAL.md"
      ],
      "needs": []
    },
    {
      "id": 2,
      "title": "오늘의 브리핑이 비면 다음 예약 실행이 다시 쓰고, 일부 실패는 빨간색으로 끝내기",
      "task": "바꿀 파일: quant/brief/run.py(prepare 97줄, prepare_events를 부르는 132~137줄, save 400줄, main 446줄), docs/BRIEF.md, 새 테스트 tests/test_brief_retry.py. 스텝 1의 '넘어온 줄을 장부에 중복해서 적지 않기'와 save의 problems 인자가 먼저 들어와 있어야 한다.\n\n[가] 다시 쓰기. 지금 prepare(force=False)는 ai.date가 그 날짜면 무조건 빈 dict를 돌려준다. 그런데 merge는 종목 이유 하나만 저장돼도 ai.date를 찍으므로, main(홈 '오늘의 브리핑')이 실패한 날은 두 번째 예약 실행이 건너뛰어 다음 미국 거래일까지 빈칸이다. 규칙을 이렇게 바꾼다.\n- 'main을 썼다' = payload.ai.date가 그 날짜이고 payload.ai.today가 비어 있지 않은 객체다. 판정 함수를 하나 만들어 prepare와 main()이 같이 쓴다. ai가 null이거나 객체가 아니거나 today가 없음·null·글자·{}이면 '안 썼다'로 본다.\n- force=False이고 main을 썼으면 지금처럼 아무 파일도 만들지 않고 {}를 돌려준다.\n- force=False이고 ai.date가 그 날짜인데 main이 없으면 다시 쓰기다. in-main.json은 만든다. 종목 이유는 trend_targets가 준 묶음(why-kr-stock, why-kr-etf, why-us)마다, 그 묶음의 종목 중 하나라도 key가 이미 ai.why에 있으면 묶음 전체를 건너뛴다(같은 조사를 되풀이하지 않게. 뉴스 읽기·종목 뉴스 찾기도 하지 않는다). 하나도 없으면 만든다. events는 지금처럼 만든다(이미 저장된 사건은 pending이 뺀다).\n- 그 밖(그 날짜에 아직 아무것도 안 씀, 또는 force=True 수동 실행)은 지금처럼 전부 만든다.\n- 모든 경우에 종목이 0개인 부분은 in-<부분>.json을 만들지 않는다(할 일 없는 AI 작업과 '출력 없음' 오판을 막는다).\n\n[나] 사건 준비 실패를 save까지 전달. prepare_events가 예외로 실패하면 지금처럼 브리프는 계속하되 brief-io/prepare-events-failed.txt에 예외 종류 이름만 적는다(brief-io 폴더 전체가 save 작업으로 넘어가고, 이름이 in-*.json이 아니라 AI 작업은 생기지 않는다). 성공하면 이 파일을 지운다.\n\n[다] 종료 코드. 지금 main()은 한 부분이라도 ok면 0이다. save의 problems(스텝 1이 만든 인자)에 문제를 모은다. save의 반환값(부분 → 상태 글)과 지금 상태 글 모양은 그대로 둔다. main()의 save는 아래 중 하나라도 있으면 '브리프 일부 실패: ' 뒤에 부분 이름과 종류만 찍고 1을 돌려준다. 이미 검사에 통과한 부분은 먼저 저장한다.\n1) 출력 파일이 있는데 상태가 '실패'인 부분\n2) '출력 없음'인 부분 중 '고른 부분'. 고른 부분 판정: env의 GITHUB_EVENT_NAME이 'workflow_dispatch'가 아니면(예약 실행·값 없음 포함) in 파일이 있는 부분은 전부 고른 것이다. 'workflow_dispatch'면 GITHUB_EVENT_PATH의 이벤트 JSON에서 inputs.parts를 읽어 brief.yml과 같은 규칙으로 고른다(쉼표로 나눠 앞뒤 공백 제거·빈 것 버림, 부분 이름 a가 고른 w와 같거나 w+'-'로 시작하면 선택, 목록이 비면 전부). 이벤트 파일이 없거나 깨졌거나 읽지 못하거나 inputs.parts가 글자가 아니면 전부 고른 것으로 본다(실패 쪽). 고르지 않은 부분의 '출력 없음'만 문제로 세지 않는다. 이 판정은 작은 함수 하나로 만들어 테스트한다\n3) events 출력 파일이 있고 검사를 통과했는데, 입력 사건이 1건 이상이고 저장할 줄이 0개(events 출력 파일이 없으면 2)가 다룬다. 고르지 않은 events 입력은 여기서 세지 않는다)\n4) save_events가 DB 오류로 0건 저장, 또는 장부 쪽 problems 'ledger'(스텝 1: 기존 줄 읽기 실패·추가 실패). 넣을 줄이 있었는데 장부 추가가 실패한 경우를 말하며, 넘어온 줄이 이미 장부에 있어 거른 뒤 0줄인 정상은 문제로 세지 않는다\n5) brief-io/prepare-events-failed.txt가 있음\n6) 저장이 끝난 뒤 그 날짜의 요약에 main이 없음(수동으로 종목만 돌린 날도 main이 이미 있으면 정상)\n7) 정상 부분이 하나도 없음(지금과 같음)\n종목 이유 부분의 'ok 0/N개'는 이유를 못 찾은 정상 결과일 수 있으므로 문제로 세지 않는다. prepare의 종료 코드는 바꾸지 않는다.\n\n[라] 문서: docs/BRIEF.md에 '## 다시 쓰기와 종료 코드' 절을 더한다(스텝 1이 만든 절 뒤). 언제 다시 쓰는지, 빨간색의 뜻, 수동 실행에서 고른 부분(parts)만 '출력 없음'으로 세는 것, main은 다음 예약 수집 뒤 자동으로 다시 쓰고 종목 이유 조각만 실패한 날은 Actions → brief → Run workflow의 parts에 그 부분 이름을 넣어 다시 돌린다는 것을 적는다. '## 뉴스 점수' 절은 바꾸지 않는다. quant/brief/run.py 맨 위 사용법 글도 맞춘다.\n\n테스트는 가짜 연결로 하고, 시장 'US'·종류 '업종'인 가짜 항목을 써서 종목 뉴스 찾기(HTTP)가 일어나지 않게 한다. HTTP가 필요한 경우에는 fetch를 주입하고 호출 횟수를 센다. main()은 monkeypatch로 환경변수와 가짜 dbconn.connect를 바꿔 부르고, 이벤트 JSON은 tmp_path에 써서 GITHUB_EVENT_PATH로 가리킨다.",
      "done_when": [
        "npm run typecheck와 npm test가 통과한다",
        "tests/test_brief_retry.py: ai={date: 그 날짜, today: {...}}이고 force=False면 prepare가 {}를 돌려주고 brief-io에 in-*.json이 0개다",
        "같은 파일: ai={date: 그 날짜, why: {US:FAKEA: ...}}(today 없음)이고 force=False면 in-main.json이 생기고, US:FAKEA가 든 묶음의 in-why-us*.json은 없으며, 저장된 종목이 하나도 없는 다른 묶음의 파일은 생긴다. 건너뛴 묶음은 종목 뉴스 쿼리와 fetch 호출이 0회다",
        "같은 파일: today가 None, 'x', {}인 세 경우와 ai가 None, 목록인 두 경우를 매개변수 테스트로 돌려 모두 in-main.json이 생긴다. force=True면 main을 이미 쓴 날도 전부 만든다. 종목이 0개인 묶음은 어느 경우에도 파일이 없다",
        "순서 테스트: 첫 저장은 종목 이유만 성공 → 다음 prepare(force=False)가 main을 다시 만듦 → main 저장 → 그다음 prepare(force=False)는 {}다. 반대로 main을 먼저 저장하고 종목 이유가 실패한 날의 prepare(force=False)는 {}다",
        "종료 코드 테스트(main()을 가짜 dbconn.connect로 부름): 모두 정상 0, main 형식 틀림 + 종목 정상 1(종목은 저장돼 있음), 예약 실행에서 out 파일 하나 없음 1, 입력 사건이 있고 events 출력이 정상인데 events가 빈 목록이면 1, market_events 저장 예외 1, 점수 장부 저장 예외 1, 점수 장부의 기존 줄 읽기 예외 1, 넘어온 줄이 이미 장부에 있어 거른 뒤 0줄이고 종목 이유 0/N개인 정상 0, prepare-events-failed.txt가 있으면 1, in 파일이 하나도 없으면 1",
        "수동 실행 종료 코드 테스트(GITHUB_EVENT_NAME=workflow_dispatch, 이벤트 파일에 inputs.parts): parts 빈칸에서 out 하나 없음 1 · parts='why-us,why-kr-etf'에서 둘 중 하나 없음 1 · parts='why-kr-stock'에서 조각(why-kr-stock-1, -2) 중 하나 없음 1 · parts='why-us'로 종목만 돌렸고 고르지 않은 in-main.json·in-events.json(사건 1건 이상, out 파일 없음)이 함께 있으며 그날 main이 이미 있으면 0 · 같은 수동 실행인데 그날 main이 없으면 1 · 이벤트 파일 없음 또는 깨진 JSON이면 out 하나 없음이 문제로 세져 1",
        "prepare_events가 가짜 예외를 던지면 in-main.json은 그대로 있고 prepare-events-failed.txt에는 예외 종류 이름만 있으며(예외 본문 글자 없음), 다음 성공 실행에서 그 파일이 없어진다",
        "실패 출력에 종목 key(US:FAKEA)와 예외 본문이 없음을 capsys로 단언한다",
        "quant.brief.core.rules_version(BRIEF.md 내용)이 작업 전과 같고 그 값을 .orch/SUMMARY.md에 적는다. git status에 .github/와 docs/PM_HANDOFF.md 변경이 없다"
      ],
      "stop_if": [
        ".github/workflows/brief.yml을 고치지 않고는 다시 쓰기나 종료 코드를 만들 수 없으면 멈추고 .orch/BLOCKED.md에 이유를 적는다"
      ],
      "model": "opus",
      "paths": [
        "quant/brief/run.py",
        "tests/test_brief_retry.py",
        "docs/BRIEF.md"
      ],
      "needs": [
        1
      ]
    },
    {
      "id": 3,
      "title": "다른 기기에서 뺀 관심 종목이 되살아나지 않게 계정 맞추기 고치기",
      "task": "바꿀 파일: lib/watch.ts, 새 테스트 tests/watch-sync.test.mjs. 화면 파일(app/, components/)과 API(app/api/me/favorites/route.ts), lib/auth/는 바꾸지 않는다.\n\n지금 문제: syncWatch(84줄)는 계정 목록과 이 기기 목록을 합집합으로 합친다. 기기 A에서 ★을 빼 계정에서 지워도, 기기 B의 localStorage에 남아 있으면 B를 열 때 toAdd로 다시 계정에 들어간다. A에서 빼기 요청이 실패한 경우에도 다음에 A를 열면 ★이 돌아온다. 화면은 '어느 기기에서나 같게 보여요'라고 약속한다.\n\n고치는 방법: '마지막으로 맞춘 계정 목록'(기준 목록)을 localStorage 키 'quant.watch.base.v1'에 함께 두고 세 목록을 비교한다.\n- 순수 함수 planSync(server, local, base)를 새로 만들어 export한다. 반환은 { merged, toAdd, toDrop }이다. base가 null이면 지금의 mergeWatch 결과에 toDrop: []를 붙인 것과 같다. base가 배열이면 toDrop = base에 있고 local에 없고 server에 있는 것, kept = server에서 toDrop을 뺀 것(순서 유지), toAdd = local에 있고 base에도 server에도 없는 것(MAX_WATCH - kept 개수까지), merged = kept 다음 toAdd. 따라서 local과 base에는 있는데 server에 없는 것은 다른 기기에서 뺀 것이라 merged에 없다. mergeWatch의 이름·인자·반환은 그대로 둔다(tests/auth.test.mjs가 씀).\n- 기준 목록을 쓸 수 있는 조건: 저장된 기준 목록이 글자만 든 배열이고, 이 기기 목록 키(quant.watch.v1)도 올바른 배열로 읽힐 때만. 둘 중 하나라도 없거나 깨졌으면 base = null로 본다(이 기기 목록이 깨진 것을 '모두 뺐다'로 오해해 계정을 비우지 않게).\n- syncWatch: GET이 네트워크 오류·200 아님·JSON 아님이거나, 본문이 객체가 아니거나(null·[]·글자), signedIn이 true인데 items가 글자 배열이 아니거나, signedIn이 true도 false도 아니면(없음·{}·'x') '모름'이다. 모름이면 이 기기 목록과 기준 목록을 그대로 두고 POST 없이 지금처럼 로그인 안 한 것과 같은 상태(setAccount(false, false))로 false를 돌려준다. 기준 목록 지우기는 본문의 signedIn이 정확히 false일 때만 한다: 그때는 기준 목록만 지우고 이 기기 목록은 둔다(나중에 다른 사람이 로그인해도 앞 사람의 빼기를 그 계정에 보내지 않게). 로그인이면 planSync로 merged를 이 기기에 저장하고, 그 저장이 성공했을 때만 기준 목록 = 받은 server 목록으로 저장한다. 그다음 toDrop을 하나씩 { drop }으로, toAdd를 { add }로 보낸다(빼기 먼저 — 50개 자리가 나게).\n- 요청 줄 세우기: lib/watch.ts 안에 Promise 줄 하나를 두고 모든 POST(syncWatch의 drop·add, toggleWatch의 요청)를 한 번에 하나씩 이어서 보낸다. 앞 요청이 실패(비OK·예외)해도 다음 요청은 보낸다. 기준 목록 반영도 그 줄의 순서대로 한다. 화면 바꾸기와 toggleWatch의 반환(바뀐 목록)은 지금처럼 동기다. syncWatch가 빼기를 줄에 올린 뒤 사용자가 같은 항목을 다시 담으면 그 담기도 줄에서 뒤에 서므로 마지막 누름이 이긴다.\n- 요청 하나가 성공(r.ok이고 본문 items가 글자 배열)할 때마다 그 항목만 기준 목록에 반영한다. 뺀 것은 지우고, 더한 것은 응답 items에 실제로 있을 때만 넣는다. 응답 items 전체를 기준 목록으로 덮어쓰지 않는다(그 사이 다른 기기가 더한 것을 이 기기가 '뺀 것'으로 오해하게 된다). 실패하면 기준 목록을 그대로 둬 다음에 다시 보낸다.\n- toggleWatch: 지금처럼 화면은 바로 바꾸고, 로그인 상태면 요청을 줄에 올려 성공 뒤 위 규칙으로 기준 목록을 고친다. 기준 목록이 null이면 만들지 않는다. 50개가 꽉 찬 상태에서 새로 담으면 이 기기에서는 맨 뒤 하나가 밀려난다. 계정도 같게 { add: [새 항목], drop: 밀려난 항목 }을 한 번에 보낸다(API는 빼기를 먼저 처리한다).\n- clearWatch(로그아웃): 이 기기 목록을 비우고 기준 목록도 지운다. 로그아웃 요청이 실패해 아직 로그인 상태여도 다음 맞추기가 계정을 비우면 안 된다.\n- localStorage 쓰기가 막힌 브라우저: 지금처럼 예외 없이 넘어간다. 이 기기 목록 쓰기가 실패하면 기준 목록도 쓰지 않는다.\n- WATCH_EVENT·ACCOUNT_EVENT·isAccount·isAdmin·accountState의 동작은 그대로다. 파일 맨 위 설명에 기준 목록의 뜻을 두 줄로 적고, 아래 '알고 두는 것'도 함께 적는다.\n\n알고 두는 것(lib/watch.ts 설명과 .orch/SUMMARY.md에 적는다): 이 고침 뒤 기기마다 첫 맞추기는 기준 목록이 없어 합집합이다. 세션이 끝나 signedIn:false를 받은 기기도 기준 목록이 지워져 다시 로그인하면 합집합이다. 그 사이 다른 기기에서 뺀 항목이 한 번 더 돌아올 수 있고, 다시 빼면 그 뒤로는 돌아오지 않는다(안전 쪽 선택).\n\n테스트: 가짜 localStorage 두 개(기기 A·B)를 바꿔 끼우고, 가짜 fetch가 메모리 계정 하나를 GET/POST로 흉내 낸다(빼기 먼저, 더하기는 50개까지, 응답은 { items }). 응답을 손으로 늦출 수 있는 방식도 지원한다. window.dispatchEvent와 Event도 필요하면 가짜로 둔다. 테스트가 끝나면 globalThis를 되돌린다.",
      "done_when": [
        "npm run typecheck와 npm test가 통과하고, tests/auth.test.mjs와 tests/tabbar.test.mjs는 고치지 않은 채 통과한다",
        "tests/watch-sync.test.mjs 두 기기 테스트: A와 B가 모두 US:FAKEA를 가진 뒤 A에서 빼고 B를 열면 B 목록과 계정에 US:FAKEA가 없고, B가 보낸 add 요청이 0회다. 고치기 전 코드로는 이 테스트가 실패해야 한다",
        "순서 테스트: 'A가 빼기 → B가 다른 종목 더하기'와 'B가 더하기 → A가 빼기' 두 순서 모두 마지막에 두 기기를 다시 맞추면 A·B·계정의 항목 집합이 같다",
        "빼기 실패 테스트: A의 drop 요청이 500이거나 예외면 다음 syncWatch가 drop을 다시 보내고 ★이 돌아오지 않는다. add 실패도 다음에 다시 보낸다",
        "모름 테스트: GET이 500, 예외, JSON 아님, null, {}, { signedIn: 'x' }, { signedIn: true, items: null }, { signedIn: true }인 여덟 경우 모두 이 기기 목록과 기준 목록이 글자 그대로이고 POST가 0회다. { signedIn: false }면 이 기기 목록은 그대로, 기준 목록은 없고 POST가 0회다",
        "깨진 저장 테스트: 기준 목록은 있는데 이 기기 목록 키가 없거나 '{깨짐'이면 drop 요청이 0회이고 이 기기 목록이 계정 목록과 같아진다. 기준 목록이 깨졌으면 합집합으로 맞춘다",
        "로그아웃 테스트: clearWatch 뒤 기준 목록 키가 없고, 아직 로그인 상태인 syncWatch를 불러도 drop 요청이 0회이며 계정 목록이 그대로다",
        "50개 테스트: 계정과 기기가 50개로 같을 때 새 항목을 담으면 요청 본문이 { add: [새 항목], drop: 맨 뒤 항목 }이고, 이어서 맞춰도 새 항목이 남으며 개수는 50개다",
        "다른 기기가 그 사이 더한 항목이 응답 items에 있어도 이 기기의 다음 syncWatch가 그것을 빼지 않는다. 이 기기 목록 쓰기가 예외를 던지는 localStorage에서는 기준 목록 키가 만들어지지 않는다",
        "겹침 테스트(응답을 손으로 늦추는 가짜 fetch): 켜기→끄기와 끄기→켜기 두 순서 모두 앞 응답을 풀기 전에는 다음 POST가 나가지 않고(fetch 호출 수로 단언), 앞 요청이 실패해도 다음은 나가며, 모두 풀고 다시 맞춘 뒤 기기·기준 목록·계정이 마지막 누름과 같다. syncWatch가 빼기를 보내는 중에 같은 항목을 다시 담은 경우도 마지막 누름대로 남는다",
        "planSync(server, local, null)이 mergeWatch(server, local)에 toDrop: []를 더한 것과 같음을 빈 목록·겹침·50개 초과 세 경우로 단언한다. git status에 app/, components/, lib/auth/ 변경이 없다"
      ],
      "stop_if": [
        "API 응답이나 DB 문장을 바꾸지 않고는 두 기기 테스트를 통과할 수 없으면 멈추고 .orch/BLOCKED.md에 이유를 적는다"
      ],
      "model": "opus",
      "paths": [
        "lib/watch.ts",
        "tests/watch-sync.test.mjs"
      ],
      "needs": []
    }
  ]
}
```

## 감사 지적

1. [medium] Step 2: [다]의 '종목 이유 부분의 ok 0/N개는 문제로 세지 않는다'가 형식 실패까지 성공으로 넘긴다. 스텝 1 [가] 뒤에는 evidence가 잘못된 종목을 하나씩 버린다. 그래서 AI가 모든 종목의 evidence를 글자 목록으로 쓰거나, 키를 'KR:TEST01' 대신 'TEST01'로 쓰면 결과는 'ok 0/22개', 종료 코드 0이다. ai.date도 찍히고 main이 정상이면 다시 쓰지도 않는다. 지금 코드는 evidence가 글자면 AttributeError로 save가 죽어 빨간색이므로, 이 고침이 드러나던 실패를 초록색으로 바꾸는 셈이다. 계획 목표('일부 실패가 성공으로 넘어가지 않게')와 어긋나고, 같은 상황을 1로 세는 events 규칙 3)과도 맞지 않는다. '이유를 못 찾음'과는 구별할 수 있다. docs/BRIEF.md는 못 찾은 종목을 출력에 아예 넣지 말라고 하므로, 정상적인 0개는 items가 {}이거나 dropped(같은 문장·근거 없는 낮음)로 버려진 경우뿐이다. 고치는 방법: 문제 목록에 '종목 이유 출력의 items가 1개 이상인데 남은 종목도 dropped도 0개(전부 형식 오류이거나 입력에 없는 키)'를 더한다. 일부만 형식 오류면 건수만 상태 글 끝에 붙인다(종목 키는 찍지 않음). 'ok 0/N은 정상' 문장은 items가 {}이거나 dropped로만 0개가 된 경우로 좁힌다. done_when에 추가할 경우: 모든 종목의 evidence가 ['글자'] → 1, 모든 키가 입력에 없음 → 1, items {} → 0, 전부 dropped → 0, 하나만 형식 오류이고 나머지 정상 → 0이며 건수 표시.
2. [medium] Step 3: 새로 넣은 'POST 줄 하나'에 시간 초과 경우가 없다. 규칙은 '앞 요청이 실패(비OK·예외)해도 다음은 보낸다'뿐이다. 모바일 망에서 응답이 오지 않고 매달린 fetch는 실패도 성공도 아니므로 뒤의 모든 ★ 요청이 그 화면에서 나가지 않는다. 지금은 요청이 서로 독립이라 하나가 매달려도 나머지는 나가므로 새로 생기는 회귀다. 기준 목록 덕분에 보통은 다음에 열 때 다시 보낸다. 하지만 줄이 막힌 채 로그아웃하면 clearWatch가 이 기기 목록과 기준 목록을 함께 지우고 /me로 새로 열어, 못 보낸 담기·빼기가 영영 사라진다. 고치는 방법: POST마다 시간 제한(예: 10초, AbortController)을 두고, 넘으면 실패로 보아 기준 목록은 그대로 두고 다음 요청을 보낸다. 응답 본문 읽기도 같은 제한 안에 넣는다. syncWatch는 계획한 drop·add를 중간에 await하지 않고 한꺼번에 줄에 올린다고 적는다. 하나씩 기다렸다 올리면 그 사이 사용자가 누른 요청이 앞에 서서 마지막 누름이 진다. 로그아웃 때 아직 보내지 못한 요청이 사라질 수 있다는 점은 '알고 두는 것'에 적는다(LogoutButton은 범위 밖). done_when에 추가할 경우: 끝나지 않는 가짜 fetch 뒤에 다른 항목을 누르면 제한 시간 뒤 다음 POST가 나가고, 매달린 항목은 기준 목록에 반영되지 않아 다음 syncWatch가 다시 보낸다. 시간은 가짜 타이머로 넘긴다.
3. [low] Step 1: save의 예외 글 규칙에서 KeyError·TypeError·ValueError(BriefError가 아닌 것)가 어느 쪽인지 분명하지 않다. '그 밖의 모든 Exception'만 종류 이름으로 적는다고 읽으면 기존 except 목록은 지금처럼 '실패: {e}'로 본문을 찍는다. 예를 들어 news의 outlets가 글자면 core.py 178줄의 int()가 내는 ValueError에 AI가 쓴 글자가 그대로 들어가 공개 로그에 남는다. 이는 스텝 2 done_when의 '실패 출력에 예외 본문이 없음'과도 어긋난다. BriefError만 지금 글을 유지하고, 나머지는 기존 목록에 있던 것까지 모두 '실패: 형식 오류(<예외 종류 이름>)'로 적는다고 쓴다. outlets가 '세 곳'인 경우를 테스트에 더한다.
4. [low] Step 2: context는 docs/ORCH_MANUAL.md 표에 GITHUB_EVENT_NAME·GITHUB_EVENT_PATH를 '필요하면' 적으라고 하는데, 스텝 2의 paths에 그 파일이 없다. 필요하다고 판단하면 paths 밖을 바꾸게 된다. 이미 코드가 읽는 GITHUB_RUN_ID(quant/brief/run.py)와 GITHUB_SHA(quant/kr)는 그 표에 없으므로, GitHub이 항상 주는 이름은 적지 않는 것이 지금 관례로 보인다. '적지 않는다'로 정해 두거나, 적을 수 있게 paths에 docs/ORCH_MANUAL.md를 넣는다.

## 규칙

- 지적마다 저장소 코드(`CLAUDE.md`, `docs/ORCH_MANUAL.md`, `docs/PM_HANDOFF.md`의 '계획 작성 체크리스트', 관련 소스·테스트)를 직접 읽고 확인한 뒤 반영한다. 파일·함수·줄 번호는 실제로 열어 본 것만 쓴다.

- 목표(goal)와 범위는 되도록 그대로 둔다. 지적을 반영하려면 목표 문장을 고쳐야 할 때만 고치고, 노트에 '목표 바꿈: 전 → 후, 이유'를 적는다(다음 라운드 감사가 다시 본다). 지적이 범위를 넓히라고 하면, 필요한 최소만 넣거나 범위 밖이라고 노트에 적는다.

- 지적에 동의하지 않으면 바꾸지 않아도 되지만, 코드 근거를 노트에 적는다.

- **같은 종류는 계획 전체에서(2.91.0)**: 지적 하나를 고칠 때 같은 종류(같은 명령·같은 경로·같은 문서·같은 약한 기준·같은 빠진 경우)가 다른 스텝에도 있는지 찾아 함께 고친다. 지적된 자리만 고치면 다음 라운드가 같은 종류로 다시 '고쳐 와'를 낸다.

- `.github/`·`scripts/orch/` 수정, push·PR 생성을 스텝에 넣지 않는다(구현 Claude가 할 수 없음).

- **이미 된 일(2.95.2)**: 저장소를 읽어 보니 계획의 일이 이미 main에 들어가 있거나 열린 PR이 하고 있으면, '확인만 하고 닫기'처럼 코드를 안 바꾸는 계획으로 고치지 않는다(엔진은 커밋이 없는 스텝을 '변경 사항 없이 끝남'으로 멈춰 사람을 부른다). 대신 `.orch/PLAN_ALREADY_DONE.md`에 근거(열어 본 파일·줄, 또는 PR 번호)를 두세 줄로 쓰고 `.orch/PLAN_REVISED.json`은 쓰지 않는다. 엔진이 계획을 '이미 됨'으로 닫는다. 일부만 되어 있으면 남은 부분만 하는 계획으로 고친다.

- 계획 형식: goal, steps(최대 10개, 각 id·title·task·done_when, 선택 stop_if·model·paths·needs), 선택 phase·context·max_retries(0~3)·auto_merge·try. 기존 필드는 유지한다. paths(스텝이 바꿀 파일·폴더)·needs(먼저 끝나야 할 스텝 id, 없으면 [])가 빠진 스텝은 채우고, 스텝을 고치면 그 paths·needs도 맞춘다(동시 실행 판단에 쓰임).

## 감사 기준 (이 계획은 다음 단계에서 이 기준으로 감사된다)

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

## 내기 전에 스스로 점검 (필수)

감사에서 '고쳐 와'를 받으면 감사·고치기가 한 번씩 더 돈다(지난 12일 계획 95%가 첫 감사에서 받았다). 결과 파일을 쓰기 전에 아래를 하나씩 직접 확인하고 고친다.

1. **코드 확인**: 계획에 쓰는 파일·함수·필드·명령·테스트 파일 이름은 Read·Grep으로 실제로 열어 확인한 것만 쓴다. 줄 번호는 확인한 그대로 쓴다.
2. **같이 바뀔 곳**: 바꾸는 함수·값·문구·화면을 Grep으로 찾아, 그것을 쓰거나 기대하는 기존 테스트(화면 테스트 fixture·금지 문구 포함)와 문서(README·매뉴얼·인수인계·`docs/architecture.json`)를 그 스텝의 `paths`·task에 넣는다. `docs/impact-map.json` 규칙의 must 문서도 그 코드를 바꾸는 같은 스텝에 넣는다. 기존 검사는 옮기더라도 약하게 만들지 않는다고 적는다.
3. **완료 기준 시험**: `done_when`마다 '틀리게 구현해도 이 기준을 통과하는 방법'을 하나 떠올린다. 통과해 버리면 기준을 구체적으로 고친다(어떤 입력에 어떤 결과, 어떤 테스트가 무엇을 단언, 호출 0회, HTTP 코드, CI 잡 이름). 구현 환경에서 못 돌리는 검사는 어느 CI 잡이 확인하는지 적는다.
4. **실패·경계 경우**: 스텝마다 해당하는 것(빈 입력, 읽기 실패, 일부만 실패, 다시 실행해도 같은 결과, 권한·토큰 없음, 길이·개수 상한)을 task에 정해 둔다. 입력 모양을 알아보는 일(탐지·파싱·분류·변환)은 **지원하는 경우와 지원하지 않는 경우를 목록으로 못박고** 각각 테스트 예시를 적는다 — 범위가 열려 있으면 검수가 반례를 하나씩 찾아 수정이 끝나지 않는다.
5. **구현 AI가 못 하는 것**: 셸 명령은 `npm`·`npx`·`node`·`python3`·`python`·`ls`·`cat`·`mkdir`·`echo`·`printf`·`head`·`tail`·`grep`·`wc`·`cd`·`git status/diff/log/add/rm/commit`으로 시작해야 실행된다. `egrep`·`rg`·`sed`·`awk`·`find`·`jq`·`curl`·`wget`·`rm`·`mv`·`cp`·`touch`·`test`·`diff`·`sort`·`uniq`·`xargs`·`chmod`·`pytest`·`tsc`·`vitest`·`jest`·`playwright`, `git rev-parse/merge-base/fetch/checkout/switch/reset/merge/rebase/show/branch/rev-list/ls-files/grep/stash/tag/cherry-pick/restore/push/pull/clone/blame`는 거부되고, 파이프(`|`)·`&&`로 이으면 조각 하나라도 목록 밖이면 통째로 거부된다. 환경변수 앞붙임(`FOO=1 npm …`)·`env`·`bash -c`는 거부된다 — task·done_when에서 이런 명령을 실행하라고 쓰지 말고, 테스트 단언·`node -e`·`python3 -c`·package.json scripts(`npm run 이름`)로 쓴다. `.github/`·`scripts/orch/`·`.claude/` 아래는 고칠 수 없다. 구현 AI는 계획 Issue 본문을 받지 않으니 '계획 본문 참조' 대신 내용을 task에 직접 쓴다. 구현 AI는 웹(WebFetch·WebSearch)을 못 쓴다 — 공식 페이지·외부 자료 확인이 필요하면 그 값을 task에 직접 적거나(출처와 함께) 사람 몫(.orch/HUMAN_TODO.md)으로 뺀다.
6. **스텝 구성**: 모든 스텝에 `paths`·`needs`를 적고, 같은 파일을 바꾸는 스텝은 `needs`로 잇는다. 데이터·화면·문서를 한 스텝에 다 몰지 않는다.

## 결과 (둘 다 반드시 작성 — 이미 된 일이면 위 규칙대로 PLAN_ALREADY_DONE.md 하나만)

1. `.orch/PLAN_REVISED.json`: **고친 곳만** 적은 JSON(코드 블록 없이 JSON만). 엔진이 지금 계획에 합친다. 안 바뀌는 글을 다시 쓰지 않는다.
   {"partial":true,"edits":[{"step":2,"field":"task","find":"지금 글 그대로","replace":"고친 글"}],"steps":[{"id":2,"done_when":["…전체 목록…"]}],"remove":[],"context":"…"}
   - `edits`: 긴 글(`task`, `context`는 step을 null로)이나 목록의 한 항목에서 일부만 바꿀 때. `find`는 그 칸에서 **딱 한 번만** 나오게 앞뒤 글을 넉넉히, 글자 그대로 옮긴다. 덧붙일 때는 바로 앞 문장을 find로 잡고 replace에 그 문장과 새 문장을 함께 쓴다.
   - `steps`: 칸 하나를 통째로 바꿀 때 그 칸만 적는다(목록 칸은 전체 목록). 없는 id는 새 스텝이라 모든 칸을 적는다. `remove`는 뺄 스텝 id. 맨 위 칸(`goal`·`context` 등)은 바꿀 때만 적는다.
   - 쓰지 않는 칸은 빼도 된다. 거의 모두 바꿔야 하면 `partial` 없이 계획 전체를 적어도 된다.

2. `.orch/PLAN_REVISE_NOTES.md`: 지적 번호마다 한 줄씩 '반영: 무엇을 어떻게' 또는 '반영 안 함: 근거'. 쉬운 한국어로.