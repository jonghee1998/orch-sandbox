# 레슨 파일 형식

레슨 내용 기준(장면으로 시작, 흔한 오해, 뻔한 퀴즈 금지)은 [CONTENT_GUIDE.md](CONTENT_GUIDE.md)를 따른다. 이 문서는 **파일 모양**과 **검사 규칙**만 다룬다. 타입과 검사기는 `lib/curriculum.ts`.

## 파일 위치
- 모듈 목록: `content/curriculum.json` — `{ id, title, summary, promise }` 10개(id 1~10 연속). `summary`(주제 목록)는 `docs/PROJECT_PLAN.md` 커리큘럼 표와 같아야 하고 화면에는 보이지 않는다. `promise`는 '이 장을 마치면 할 수 있는 것' 해요체 한 문장(40자 안팎, 20~60자, 쉼표 2개 이하, `…요.`로 끝, 굵게 표시 없음)으로, 홈 '배울 순서'·내 진도 '장별 진도'에 장 제목 아래 보이고 그 아래 작은 회색 한 줄 '레슨 N개 · 약 M분'(M은 형식 3 메타 '읽는 데 N분'의 합, `moduleStats`)이 붙는다(`components/ModuleIntroView.ts`). 검사는 `validateCurriculum`·`promiseErrors` + `tests/curriculum.test.mjs`·`tests/home-modules.test.mjs`.
- 레슨: `content/lessons/<모듈>/<id>.json` — 예 `content/lessons/1/1-1.json`. 파일 하나에 레슨 하나.

## 형식 3 (`format: 3`) — 새로 쓰는 레슨의 기준
[CONTENT_GUIDE.md](CONTENT_GUIDE.md) '확정 구성'(원문 [content/LESSON_V3_EXEMPLAR.md](content/LESSON_V3_EXEMPLAR.md))대로 쓴 레슨. **공통 본문 하나**에 수준별로 다른 부분만 둔다(`byLevel`이 없다). 타입 `LessonV3`, 검사 `validateLesson`(`checkLessonV3`), 화면 `app/learn/[lesson]/LessonV3View.ts`.

| 필드 | 형식 | 설명 |
| --- | --- | --- |
| `format` | `3` | 형식 3 표시 |
| `id`·`module`·`title`·`terms`·`updates` | | 다른 형식과 같은 규칙(아래 '필드') |
| `learn` | 문자열 2~4개 | 이 레슨에서 알게 되는 것(작성용 — 화면에는 그리지 않고 소제목 목차가 대신한다) |
| `why` | 문단 1~2개 | 왜 중요한가요. 화면에는 칸 이름 없이 제목 아래 **도입 문단**(첫 문단은 첫 문장 굵게) |
| `lead_compare` | 객체(선택) | **부탁 비교** `{ rows: [{ label, note, text, tone }] }` — 줄 2~3개, `tone`은 `plain`(흰 바탕)·`good`(옅은 코발트), 넷 다 비어 있지 않은 글자, 다른 키는 오류. 도입 문단 바로 뒤 `.v3-ask`: 줄마다 작은 머리말(`label`) + 오른쪽 작은 회색 설명(`note`) + 실제로 AI에 보낼 문장(`text`). 예: 넓은 부탁/좁은 부탁 |
| `aside` | 글자(선택) | **덧붙임** 한 줄. 목차 아래 `.v3-aside`: 첫 문장은 진하게, 나머지는 14px 회색. 문장 ≤ 3(분량 검사) |
| `sections` | 배열(1개 이상, 수준마다 보이는 것 ≤ 4는 분량 검사) | 소제목 본문. 항목 `{ title, paragraphs, diagram?, levels?, terms? }` — `paragraphs`는 블록 목록(아래) |
| `mistakes` | 0~3개 | 자주 하는 실수 `{ title(굵은 한 줄), body(짧은 설명) }`. **0개면 '자주 하는 실수' 칸을 그리지 않고** '이해 안 돼요' 줄만 본문 끝(`.v3-stuck`)에 둔다 |
| `practice` | 객체(선택) | 실습. 아래. 없으면 '실습' 칸을 그리지 않고 체크로 넘어간다. 선택 `walkthrough`(따라 하기, 아래 블록과 같은 모양에서 `type`만 뺀 것)는 실습 칸 안 공통 단계 뒤·'확인할 것' 앞에 그린다. 선택 `terminal`(연습용 터미널, 아래 `terminal` 블록에서 `type`만 뺀 것)이 있으면 그 앞에 '먼저 여기서 연습해요' 제목과 함께 그리고, 따라 하기에는 '내 컴퓨터에서 해 보기' 제목을 단다(`practiceExtra`) |
| `quiz` | 0~3개 | 체크. 모든 수준 공통. 1개 이상이면 종류 규칙은 새 형식과 같다(`situation` 꼭 1개, 종류마다 많아야 1개). **0개면 '체크' 칸을 그리지 않는다**(진도는 그대로 끝까지 보면 완료 — `LessonTracker`) |

- **소제목** `sections[]`: `title`·`paragraphs`(비어 있지 않은 블록 배열) 필수. 다른 키는 오류.
  - **본문 블록** `paragraphs[]`(타입 `SectionBlock`, 검사 `checkBlock`): 문자열은 문단으로 읽는다(예전 파일 그대로). 객체는 `type`으로 고른다. 블록마다 정해진 키 말고는 오류.
    | `type` | 모양 | 화면 |
    | --- | --- | --- |
    | `p` | `{ type, text }` | 문단(문자열과 같다). 두 문장 이상이면 **첫 문장을 자동으로 굵게**(한 문장 문단은 그대로). 글 안에 `**굵게**` 표시가 있으면 자동 대신 그 표시만 따른다(`emphasizeFirst`) |
    | `list` | `{ type, items }` — 항목 2개 이상, 항목은 글자 또는 `{ head, text }`(굵은 머리말 + 설명) | 점 목록 `.v3-list` |
    | `steps` | `{ type, items }` — 글자 2개 이상 | 번호 단계 `.v3-steps` |
    | `table` | `{ type, head, rows }` — 머리행 2~5칸(5칸은 '방법 + 비교 기준 4개' 비교표, 2026-12-06), 줄마다 같은 칸 수 | 얇은 선 표 `.v3-table`. 첫 칸은 줄 머리. 767px 이하(390 포함)는 줄마다 카드로 접히고 칸 앞에 머리행 이름 |
    | `callout` | `{ type, tone, text }` — `tone`은 `remember`(기억할 것)·`caution`(주의) | 강조 한 줄 `.v3-callout`: 한쪽 색 띠·머리말 없이 옅은 면(기억할 것 옅은 코발트, 주의 미색) + 첫 문장 굵게(한 문장이면 전체). '주의'는 스크린 리더에만 앞말 |
    | `pair` | `{ type, left, right }` — 칸마다 `{ label, title, items }`(글자, 항목 1~5개), 다른 키는 오류 | 두 칸 비교 `.v3-pair`: 굵은(먹색) 윗선 + 가운데 가는 세로선. 칸마다 작은 회색 머리말 → 굵은 제목 → 항목. 왼쪽(빼는 쪽) 항목은 흐린 글자 + 취소선, 오른쪽(남기는 쪽) 제목은 코발트. 390에서도 두 칸이고, 제목·항목 중 12자(`PAIR_STACK_CHARS`)보다 긴 것이 있으면 767px 이하에서 세로로 접는다 |
    | `flow` | `{ type, steps }` — 글자 2~5개 | 흐름 `.v3-flow`: 단계 이름 사이 가는 화살표 아이콘, 이름마다 옅은 코발트 밑줄. 상자·아이콘 타일 없음 |
    | `proscons` | `{ type, pros, cons, cost? }` — `pros`·`cons`는 1~4개 `{ title, body }`, `cost`(선택)는 1~4칸 `{ label, value }`(토큰·대기 시간·요금 같은 항목) | 장단점 `.v3-pc`: pair와 같은 결(먹색 윗선 + 가운데 가는 세로선, 아이콘 상자 없음)의 두 칸 '좋은 점'(코발트 제목)·'조심할 점'(먹색 제목), 항목은 굵은 한 줄 + 설명. 아래 `cost`는 가는 윗선의 한 줄 표(`<dl>`, 칸마다 작은 회색 이름 + 값). 767px 이하에서는 늘 위아래로 접는다. 요금·한도 숫자는 지어내지 않고 '공식 요금표 확인'처럼 쓴다 |
    | `walkthrough` | `{ type, goal, need, steps, done }` — `need`는 글자 1~8개, `steps`는 2~10개 `{ do, see?, ifStuck? }`, `goal`·`done`은 글자 | 따라 하기 `.v3-wt`: 먹색 윗선 → 목표 한 줄(굵게) → '준비물' 목록 → 번호 단계(각 단계 아래 작은 회색 줄 '이렇게 보이면 성공'(`see`)·'막히면'(`ifStuck`)) → '끝난 모습'(`done`, 옅은 코발트 면). 실습 칸 안(`practice.walkthrough`)에도 둘 수 있다 |
    | `checklist` | `{ type, title, items }` — 항목 2~10개 `{ text, note? }` | 준비물·가입할 곳 목록 `.v3-cl`: 굵은 제목 + 줄마다 체크 상자 모양(꾸밈, `aria-hidden`) + 글자 + 작은 회색 설명. 누르거나 저장하지 않는다 |
    | `secret` | `{ type, name, where, never }` — `where`·`never`는 글자 1~5개 | 시크릿 키 `.v3-secret`: 키 이름(고정폭 `code`) 아래 pair 결 두 칸 '넣는 곳'(코발트 제목)·'넣으면 안 되는 곳'(황토 제목). 12자보다 긴 항목이 있으면 767px 이하에서 위아래로 접는다. 키 값은 가짜로만 쓴다 |
    | `askswitch` | `{ type, title?, options: [{ label, prompt, answer, note? }] }` — 선택지 2~3개(`ASKSWITCH_OPTIONS`), `label`·`prompt`·`answer`는 비어 있지 않은 글자, `label`은 겹치지 않음, 다른 키는 오류 | 부탁 바꿔 보기 `.v3-sw`(`AskSwitch` 클라이언트 + `AskSwitchView`): 위 세그먼트 버튼(`label`, `aria-pressed`)으로 고르면 아래 '보낸 부탁'(`prompt`, 옅은 면 한 줄)과 'AI 답 예시'(`answer` — 미리 쓴 고정 글, `- `·`1. ` 목록과 `**굵게**`만, `lib/askswitch.ts`)가 바뀐다. `note`는 답 아래 작은 회색 설명. 아래 작은 회색 '실제 답은 AI·요금제마다 달라요'. 높이 고정(선택지를 한 칸에 겹침), 바뀌면 `aria-live`로 알림. AI 호출·저장·바깥 요청 없음. 넓은 부탁의 답은 엉뚱하거나 너무 일반적인 차이가 드러나게 쓴다 |
    | `tokens` | `{ type, sample, windowSize? }` — `sample`은 비어 있지 않은 300자 이하 글자(`TOKENS_SAMPLE_MAX`), `windowSize`는 100~10000 정수(`TOKENS_WINDOW`, 설명용 작은 창), 다른 키는 오류 | 토큰 쪼개 보기 `.v3-tk`(`TokenSplit` 클라이언트 + `TokenSplitView`, 계산 `lib/tokens.ts`, 2026-12-07): 입력 칸(라벨, 처음 글 `sample`, 1000자까지 `TOKENS_INPUT_MAX`) → 예시 버튼 '한국어 문장'·'영어 문장'(같은 뜻, 누르면 입력 칸 글이 바뀜) → 토큰 조각(옅은 코발트·옅은 황토 면을 번갈아) → '글자 N자 → 토큰 약 M개' → `windowSize`가 있으면 컨텍스트 창 막대(`role=meter`, 'N% 찼어요', 넘치면 한 줄)와 '실제 창은 훨씬 커요' 한 줄 → 작은 회색 'OpenAI 모델 기준이에요. Claude·Gemini는 쪼개는 방식이 조금 달라요.'. 토크나이저는 js-tiktoken(MIT) `o200k_base`를 이 블록이 화면에 나온 뒤 동적 import로만 불러온다(따로 떨어진 chunk — 다른 페이지·첫 묶음에 없음, `tests/build-meta.test.mjs`). 불러오는 중·실패면 대략 계산(한글 한 글자·영어 한 낱말·숫자 세 자리·기호 하나 = 토큰 하나)과 '· 대략 계산' 표시. 바깥 요청·저장 없음, 바뀐 개수는 `aria-live`로 잠깐 멈췄을 때 알림 |
    | `terminal` | `{ type, intro?, files, tasks, prompt? }` — `files`는 `{ 경로: 내용 }` 20개까지(`TERMINAL_FILES_MAX`, 경로는 처음 위치 `~/코드연습` 기준 상대 경로 — `/`·`~`·`.`·`..`·빈칸 없음, `/`로 끝나면 빈 폴더이고 값은 `""`, 파일 값은 2000자 이하 글자이거나 `{ content?, output? }` — `output`은 python·node로 실행했을 때 보일 글), `tasks`는 1~5개(`TERMINAL_TASKS`) `{ text, check }`, `check`는 `cmd`(방금 친 줄 정규식)·`ok`(그 명령 성공 여부, `cmd`와 함께)·`cwd`(지금 위치, 상대 경로 또는 `.`)·`exists`(있어야 할 파일, `/`로 끝나면 폴더) 중 `cmd`·`cwd`·`exists` 하나 이상 — 모두 만족하면 끝, `prompt`는 입력 줄 앞 기호(기본 `$`, 4자 이하). 실습에는 `practice.terminal`로 둔다 | 연습용 터미널 `.v3-term`(`Terminal` 클라이언트 + `TerminalView`, 명령 해석 `lib/terminal.ts`, 2026-12-07): 브라우저 안 가짜 터미널(실제 명령 실행·저장·바깥 요청 없음). 지원 명령 pwd·ls(옵션 없이)·cd(..·~·상대·절대)·mkdir·touch·cat·echo(`>`·`>>` 파일 쓰기)·rm(파일만)·clear·help·python/python3 파일.py·node 파일.js(`--version`도). 실행 명령은 `output`이 있으면 그 글, 없으면 `print("…")`·`console.log("…")` 한 줄짜리만 흉내, 파일이 없으면 `python: can't open file '…': [Errno 2] No such file or directory`·`Error: Cannot find module '…'`. 없는 명령은 `command not found: X`. 위·아래 화살표로 전에 친 명령. 오른쪽(767px 이하는 위) 할 일 목록은 조건을 만족하면 체크되고(한 번 끝나면 유지) `aria-live`로 알림. '처음부터' 버튼, 새로 열면 처음 상태 |
    | `diagram` | `{ type }` | 이 소제목 `diagram`을 그릴 자리. 하나까지, `diagram`이 있어야 하고 글 블록이 하나 이상 있어야 한다 |
  - `diagram`: 구조·흐름을 설명할 때만. 형식은 아래 '도식'과 같고, 화면은 `{ type: 'diagram' }` 자리에, 자리 블록이 없으면 이 소제목 블록들 아래에 그린다(page가 서버에서 소제목 자리별로 그려 넘긴다).
  - `levels`: 이 수준들에서만 보인다(네 수준 중 하나 이상, 중복 금지). 없으면 모든 수준. 보통·숙련자용 '조금 더' 소제목에 쓴다.
  - `terms`: 왕초보(`beginner0`)에게만 보이는 용어 풀이 `{ word, plain }[]`. 레슨의 `terms`(용어사전 id)와 다르다.
  - 수준별 계산은 `lib/lesson-view.ts` `v3Sections(lesson, level)`.
- **실습** `practice`(선택 — 직접 해 봐야 이해되거나 바로 쓸모가 생길 때만, 개념 설명 레슨에는 두지 않는다. 없으면 화면에 '실습' 칸이 없다): 새 형식 실습과 같은 규칙(공통 `steps`·`prompt`·`check`, 선택 `byAi` 차이 블록, `minPlan`·`load`·`freeAlt`)에 더해 공통 `steps`는 **2~3개**. `common`(실습 소개)·`material`(예시 자료)·`selfCheck`는 **쓰면 오류**이고 화면도 그리지 않는다(`v3Practice`). 화면은 기존 실습 칸(고른 AI 하나·탭·'지금 ○○ 기준이에요' 한 줄) 그대로, 제목만 '실습'.
- **쓰지 않는 필드**: `summary`(3줄 요약)·레슨 머리 `diagram`·`byLevel`은 쓰면 오류. 화면에도 lede·3줄 요약·'차근차근 알아봐요'·알아두기·예시 자료 칸이 없다.
- **장마다 다른 구성**(2026-12-06): 체크·자주 하는 실수는 0~3개, 실습은 선택이라 장 성격에 맞게 칸을 뺄 수 있다([CONTENT_GUIDE.md](CONTENT_GUIDE.md) '장 성격별 구성'). 소제목이 이 수준에 1개뿐이면 목차를 그리지 않는다. `tests/lesson-v3-guide.test.mjs`가 확인한다.
- **화면 순서**(레슨 본문 v3, 2026-12-06 — [design/README.md](design/README.md) '레슨 본문 v3'): 제목 → 메타 한 줄(`LessonMeta`: '<장 제목> · 읽는 데 N분 · 실습 있음|없음', N은 `v3ReadingMinutes` — 도입·부탁 비교·덧붙임·소제목(모든 수준)·용어 풀이·실수 글자 수(공백·굵게 표시 제외) ÷ 500 올림, 최소 2분) → 도입 문단(`why`) → 부탁 비교(`lead_compare`, 있을 때만) → 목차(이 수준에 보이는 소제목이 2개 이상일 때만, 링크를 누르면 그 소제목 `sec-<자리>-title`로 이동) → 덧붙임(`aside`, 있을 때만) → 소제목 본문(도식은 그 소제목 안) → 자주 하는 실수(있을 때만, '이해 안 돼요' 줄 포함 — 없으면 그 줄만) → 실습(있을 때만) → 체크(있을 때만, `QuizSection`, 제목만 '체크'). '이 레슨에서 알게 되는 것'·'왜 중요한가요' 칸 이름과 제목 위 작은 라벨(레슨 번호·진도 점)은 그리지 않는다. '자주 하는 실수'·'실습'·'체크'는 칸 제목을 둔다. `tests/lesson-v3.test.mjs`·`tests/lesson-v3-render.test.mjs`가 렌더해 순서와 없는 칸을 확인한다.
- **검색 설명**: `lessonDescription`은 형식 3이면 `why[0]`을 쓴다. 퀴즈 수 상한(`lib/lesson-catalog.ts`)은 형식 3이면 공통 `quiz` 수를 네 수준에 똑같이 쓴다.
- **분량·금지 표현 검사**(`lessonStyleProblems`): 알게 되는 것 ≤ 4(`V3_LEARN_MAX`), 수준마다 보이는 소제목 ≤ 4(`V3_SECTIONS_MAX`), 문단(`why`·`aside`·소제목 문단·강조 한 줄·실수 `body`)당 문장 ≤ 3(`V3_PARAGRAPH_MAX_SENTENCES`), 소제목 안 이어지는 문단(문자열·`p`) ≤ 2(`V3_MAX_CONSECUTIVE_PARAGRAPHS`), 레슨 소제목 본문 전체의 문단 외 요소(`list`·`steps`·`table`·`callout`·`pair`·`flow`·`proscons`·`walkthrough`·`checklist`·`secret`·`askswitch`·`tokens`·`terminal`·도식 — 소제목 `diagram`은 자리 블록이 없어도 하나로 센다, 알게 되는 것·실수 목록은 세지 않음) ≥ 2(`V3_MIN_NON_PARAGRAPH`, `v3StructureProblems`), 이모지 0, `!` 0(프롬프트 제외), 금지 비유·칭찬 단어 0(용어 풀이 포함), '볼까요?' 레슨당 ≤ 1.
- **본문 v3 문단 검사**(`v3BodyWarnings`, 2026-12-06): 소제목 문단(문자열·`p`)·강조 한 줄·`aside`가 120자 이하(`V3_BODY_PARAGRAPH_MAX_CHARS`, 공백 포함·`**` 제외)이고 2문장까지(`V3_BODY_PARAGRAPH_MAX_SENTENCES`, 3문장 이상 금지). `why`는 빠진다. 본문 v3로 다시 쓴 레슨(`V3_BODY_LESSONS`, 지금 8-1)은 `lessonStyleProblems` 오류, 나머지 형식 3 레슨은 경고만(`npm run content:v3-warnings`, 장별 개편 때 고침). 작성 규칙은 [CONTENT_GUIDE.md](CONTENT_GUIDE.md) '본문 v3'.

## 새 형식과 옛 형식
- **새 형식**: 레슨에 `"format": 2`. [CONTENT_GUIDE.md](CONTENT_GUIDE.md) 새 기준(성인 초보·짧게·실습 중복 금지)으로 쓴 레슨. 실습은 공통 `steps`·`prompt`·`check`를 한 번만 쓰고 `byAi`에는 AI별 차이만 둔다(아래 '새 형식 실습'). 도식·예시 자료·실습 소개는 선택.
- **옛 형식**: `format` 없음. 지금 이 형식인 실제 레슨은 없다(1장 1-1~1-4는 2026-12-05에 새 형식으로 옮겼다가, 같은 날 형식 3으로 다시 썼다. 2장 2-1~2-4, 3장 3-1~3-5, 4장 4-1~4-6, 5장 5-1~5-6(2026-12-06에 5-1~5-12 열두 개로 다시 짜며 5-7~5-12를 형식 3으로 새로 더했다), 6장 6-1~6-6, 7장·8장·9장·10장도 2026-12-05에 형식 3으로 다시 썼다 — 지금 `format: 2` 실제 레슨도 없다). 화면·검사 코드는 아직 옛 형식을 읽으므로, 그 경로는 옮기기 전 10-1을 떠 둔 픽스처 `tests/fixtures/legacy-lesson-10-1.json`으로 검사한다.
- 한 레슨 안에서 섞지 않는다: `format: 2`면 네 수준 모두 새 형식 실습, 없으면 모두 옛 형식 실습(옛 형식 실습에 공통 `steps`가 있으면 오류).

## 필드
| 필드 | 형식 | 설명 |
| --- | --- | --- |
| `format` | `2`·`3`(선택) | 2 = 새 형식, 3 = 형식 3(위 절). 없으면 옛 형식. 다른 값은 오류 |
| `id` | `'모듈-번호'` | 예 `'1-1'`. 앞 숫자는 `module`과 같아야 함 |
| `module` | 1~10 | 모듈 번호 |
| `title` | 문자열 | 공통 제목 |
| `summary` | 문자열 정확히 3줄 | 공통 3줄 요약 |
| `diagram` | 객체(선택) | 공통 아이콘 도식. 아래 '도식'. 새 형식은 구조·흐름이 있는 개념에만 둔다 |
| `byLevel` | 네 수준 모두 | `beginner0`(왕초보)·`beginner`(초보)·`intermediate`(보통)·`advanced`(숙련자) |
| `terms` | 문자열 배열 | 용어사전 id. 용어사전에 있어야 함 |
| `updates` | 배열(선택) | `{ date:'YYYY-MM-DD', level:'minor'\|'added'\|'major', note, summary? }` — 사소·추가·중요. `summary`는 **major일 때 필수**(비어 있지 않은 문자열 1~3줄, 해요체, 바뀐 점 요약), 다른 등급에는 쓰지 않음. 아래 'updates 표시 규칙' |

### 수준별 내용 `byLevel.<수준>`
- `explain`: 문단 배열. 수준 차이는 말투가 아니라 내용 깊이로. 새 형식은 문단 최대 4개·문단당 최대 2문장(아래 '새 형식 분량·금지 표현 검사').
- `misconception`: 흔한 오해 하나(공백만이면 안 됨).
- `practice`(옛 형식 — 새 형식은 아래 '새 형식 실습'):
  - `common`: 모든 AI에 공통인 실습 설명.
  - `check`: 학습자가 결과에서 **확인·비교할 것**(필수, 공백 금지). 복붙하고 끝나는 실습 금지.
  - `selfCheck`: 잘했는지 스스로 판단하는 기준. **숙련자(`advanced`)는 2개 이상 필수**.
  - `material`: 붙여넣기·첨부용 예시 자료. **지어낸 가짜 자료만**. 학습자에게 개인 문서·업무 자료를 올리라고 하지 않는다.
  - `minPlan`: `'free'` | `'paid'`. `load`: `'light'` | `'medium'` | `'heavy'`.
  - `byAi`: `chatgpt`·`claude`·`gemini`·`none` **네 키 모두 필수**. 각 블록 `{ steps: string[], prompt?, paidOnly?, via? }`.
  - `freeAlt`: 무료 대안. `minPlan:'paid'`이거나 어느 블록이든 `paidOnly:true`면 **공백이 아닌 문자열 필수**(`minPlan:'free'`에 `paidOnly`만 있어도 필요).
### 새 형식 실습 `byLevel.<수준>.practice` (`format: 2`)
같은 실습을 AI마다 복사하지 않는다. 공통은 한 번, AI별 블록은 차이만.

| 필드 | 형식 | 설명 |
| --- | --- | --- |
| `common` | 문자열(선택) | 실습 소개 한 줄. 쓰면 공백 금지 |
| `steps` | 문자열 배열(필수) | **공통 단계**, 1개 이상, 공백 금지. 모든 AI에 한 번만 보인다 |
| `prompt` | 문자열(선택) | **공통 복붙 프롬프트**. 쓰면 공백 금지 |
| `check` | 문자열(필수) | 결과에서 확인·비교할 것 |
| `selfCheck`·`material`·`minPlan`·`load`·`freeAlt` | | 옛 형식과 같은 규칙(숙련자 `selfCheck` 2개 이상, 유료 실습이면 `freeAlt`). `material`(예시 자료)은 필요할 때만 |
| `byAi` | 객체(선택) | 키는 `chatgpt`·`claude`·`gemini`·`none` 중 **필요한 것만**. 블록은 `{ note?, steps?, paidOnly?, via? }` |

- **AI별 차이 블록** `byAi.<AI>`: 그 AI에서만 다른 점만 쓴다 — `note`(앱 이름·기능 이름·요금제 차이 한 줄), `steps`(그 AI에서만 필요한 단계), `paidOnly`, `via`(`none`만). `prompt`·`check` 같은 다른 키는 오류(공통에 한 번 쓴다). 네 값이 모두 없는 빈 블록도 오류(차이가 없으면 블록을 두지 않는다).
- `none.via`는 선택이다. 있으면 옛 형식과 같은 규칙(실제 AI 이름, via AI 블록이 `paidOnly`면 `none.paidOnly: true`). 가입 안내는 1장 첫 실습에만 둔다.
- **`canDo`**(아래)에서 새 형식 실습의 `none`에 `via`가 없으면: `minPlan:'free'`이고 어느 AI 블록도 `paidOnly`가 아닐 때만 `true`.
- **화면**(`app/learn/[lesson]/PracticeSectionView.ts`): 순서는 **내 AI마다 차이 블록(`note`·`steps`, 필요하면 `freeAlt`) → 공통 `steps` → 공통 `prompt` → 확인할 것**. AI별 준비(가입·기능 고르기)를 먼저 보여 줘야 위에서 아래로 따라 할 때 계정을 만들기 전에 프롬프트를 보내지 않는다. 공통 단계·프롬프트는 AI 수와 관계없이 한 번만 그린다(`tests/practice-section.test.mjs`가 렌더해 순서·횟수를 확인). 차이 블록은 `lib/lesson-view.ts` `aiBlockOf`가 `AiBlock` 모양(`{ steps, note?, paidOnly?, via? }`, 공통 prompt는 넣지 않음)으로 바꿔 넘긴다.

### 새 형식 분량·금지 표현 검사
`lib/lesson-style.ts` `lessonStyleProblems(lesson)` — `format: 2` 레슨만 검사하고 옛 형식이면 빈 배열. `tests/lesson-v2.test.mjs`가 실제 새 형식 레슨 전부에 오류 0건을 요구한다.
- `explain` 문단 ≤ 4(`EXPLAIN_MAX_PARAGRAPHS`), 문단당 문장 ≤ 2(`PARAGRAPH_MAX_SENTENCES`, `. ? !` 뒤 공백으로 나눔).
- 이모지 0(프롬프트·예시 자료 포함).
- `!` 0(`EXCLAMATION_MAX`, 프롬프트·예시 자료 원문 제외).
- 금지 비유(`BANNED_METAPHORS`: 서랍장·장난감·동화 등)·과한 칭찬(`BANNED_PRAISE`) 단어 0(프롬프트 포함). 한국어는 붙여 쓰므로 금지 단어를 품은 다른 낱말(`BANNED_WORD_EXCEPTIONS`: 자동화·운동화·필요정보 등)은 지운 뒤 찾는다. 오탐이 나면 이 목록에 낱말을 더한다.
- '볼까요?' 수준당 ≤ 1(`SUGGESTION_MAX`).

### 확인 문제
- `quiz`: 옛 형식은 **정확히 3개**, `kind`가 `situation`(상황 판단)·`misconception`(오해 잡기)·`apply`(적용) 각 1개.
  - 새 형식(`format: 2`)은 **1~3개**(`QUIZ_V2_MIN`·`QUIZ_V2_MAX`). 종류마다 많아야 1개이고 **`situation`은 꼭 1개**. 쉬운 레슨(예 1-1)은 상황 판단 + 오해 잡기 2문제로 줄인다. 화면 제목 옆 문제 수·점수 문구는 실제 문제 수를 따른다(`quizCountText`·`quizScoreText`).
  - 이미 있는 레슨의 문제 수를 줄이면 `lib/lesson-catalog.ts`의 `PAST_QUIZ_COUNTS`에 예전 수를 더한다. 서버 검사는 `total ≤ max(지금 수, 예전 수)`라서, 그 전에 남은 결과(예: 1-1의 `total: 3`)도 저장·이관(`/api/me/import`)에서 거부되지 않는다.
  - `choices`: 3~4개, 중복 금지, '모두 정답'·'정답 없음' 금지.
  - `answer`: **0부터 시작하는** `choices` 인덱스(첫 보기 = 0). 0 이상 `choices.length` 미만 정수.
  - `why`: 40자 이상. 정답 이유 + 가장 매력적인 오답이 틀린 이유.

### 도식 `diagram`
`{ kind:'compare'|'flow'|'layers'|'cycle', caption, rows?, nodes }`. `rows`는 compare의 행 이름(예 `['비유','실제']`). `nodes`는 하나 이상 `{ icon, label, note?, row?, col, emphasis?, detail? }` — `icon`은 Phosphor 아이콘 이름(예 `'chef-hat'`, duotone으로 그림), `row`·`col`은 0부터. 그림은 [design/README.md](design/README.md) IMAGES 절.

- `detail`(선택, 2026-12-07 추가): 칸을 누르면 펼쳐지는 자세한 설명. 1~2문장 해요체, 공백 포함 120자 이하(`DIAGRAM_DETAIL_MAX`). 없으면 지금처럼 누를 수 없는 칸이다. 검사(`checkDiagram`): 비어 있지 않은 문자열, 120자 이하, 같은 도식 안에서 `detail`이 있는 칸끼리 `label`이 달라야 한다(누르는 칸 이름이 겹치지 않게). 아이콘 도식(compare·flow·layers·cycle)에만 쓸 수 있고 `screen` 도식 `areas`에 넣으면 '모르는 필드' 오류. 학습자용 글이라 말투 검사(`tests/tone.test.mjs`)·분량·금지 표현 검사(`lessonStyleProblems`) 대상이다(`tests/diagram-detail.test.mjs`).

#### 안내 도식 `kind: 'screen'` (2026-12-06 추가)
실제 화면 캡처는 쓰지 않는다(화면이 자주 바뀌고 CI에서 찍을 수 없음). 사진·생성 이미지·로고·브랜드 그림도 쓰지 않는다. 대신 **화면 구조를 단순화한 가짜 화면 틀**로 'GitHub 저장소 화면은 어떻게 나뉘나', 'VS Code 화면은 어떻게 나뉘나'를 보여 준다. 타입 `ScreenDiagram`, 검사 `checkScreenDiagram`(`lib/curriculum.ts`), 배치 `screenLayout`(`lib/diagram-layout.ts`), 그리기 `components/Diagram.tsx` `Screen`.

```json
{ "kind": "screen", "caption": "VS Code 화면 구조(단순하게 그린 안내 그림)", "title": "VS Code · 코드연습 폴더", "cols": [3, 4, 6],
  "areas": [
    { "label": "파일 목록", "note": "열어 둔 폴더 안의 파일이에요.", "col": 1, "row": 0, "rowSpan": 3 },
    { "label": "편집 칸", "note": "고른 파일의 코드가 보여요.", "col": 2, "row": 0, "rowSpan": 2 }
  ] }
```
- `title`(필수): 틀 위쪽 바 글자. 서비스 이름은 **글자만** 쓴다(로고 없음).
- `areas`(2~6개, `SCREEN_LIMITS`): 칸 하나 = 틀 안 회색 상자(코발트 번호 + 굵은 이름표) + 아래 설명 목록 한 줄. **번호는 `areas` 순서(1부터)**라 설명 읽는 순서대로 적는다. `label`은 12자까지(390 화면 칸에 들어가게 — 설명은 `note`), `note` 필수. `col`·`row`는 0부터, `colSpan`·`rowSpan`은 1 이상(없으면 1). 격자는 4열·5행까지, 칸끼리 겹치면 오류. 다른 키(`icon`·`nodes`·`rows` 등)는 오류.
- `cols`(선택): 열 너비 비율, 열 수만큼 1~6 정수(예 왼쪽 좁은 아이콘 줄). 없으면 같은 너비.
- 화면: 틀은 그림이라 `aria-hidden`, 뜻은 아래 `<ol>` 번호 목록('이름표 + 설명')으로 전한다. 아이콘을 쓰지 않으므로 `diagramIconPaths`는 빈 목록. 1023px 이하에서는 틀 배치는 그대로 좁히고 칸 안 번호·이름표를 위아래로 쌓는다. 화면 검사(`npm run screens`)가 5-3을 390·1280에서 열어 칸 수·번호·목록·폭·이름표 잘림을 확인한다(`checkScreenDiagram`).
- 그림 아래 문단이나 앞 문단에서 '실제 화면이 아니라 구조만 단순하게 그린 것'이라고 밝힌다(버튼 모양·위치는 버전마다 다를 수 있음).

## AI별 블록 규칙
- 개념 설명은 공통. **AI마다 다른 것(버튼 위치·메뉴·기능 이름·요금제)은 `byAi.<AI>` 블록에만** 쓴다.
- 확실하지 않은 최신 UI 정보는 지어내지 말고 문자열 `TODO(확인 필요)`를 넣는다. 새 형식 공통 `steps`·`prompt`에 넣으면 화면은 표시를 지우고 공통 칸 아래에 '다를 수 있어요' 안내를 한 번 붙인다(`sharedPracticeUnverified`).
- **요금제는 '무료/유료' 두 단계만 판정한다.** 그래서 `minPlan:'paid'`나 `paidOnly:true` 실습에는 그 AI의 **모든 유료 단계(가장 낮은 유료 단계 포함)에서 되는 기능만** 쓴다. 특정 상위 유료 단계에만 있는 기능은 실습 본문에 쓰지 않는다(필요하면 `TODO(확인 필요)`와 `freeAlt`).
- **`none`(안 써봄) 블록**: 실제 AI가 없으므로 `via`(`'chatgpt'`|`'claude'`|`'gemini'`, **필수**)로 '가입해서 무료 요금제로 쓸 AI'를 정하고, 그 AI의 무료 경로로 가입·첫 대화부터 안내한다.
  - `via` AI 블록이 `paidOnly`이거나, 그 기능이 via AI 무료 요금제에 있는지 확실하지 않으면 `none.paidOnly: true`로 두고 `freeAlt`를 보여 준다(무료 가능 여부를 지어내지 않음).
  - `via`는 `none` 블록에서만 쓴다. 다른 블록에 있으면 오류.

## 실제 레슨의 필수 요소
실제 **옛 형식** 레슨 초안(`content/lessons/**`, `format` 없음)은 형식상 선택인 것도 갖춰야 한다: **`diagram`**, 그리고 수준마다 네 AI 블록 모두의 **`steps`(비어 있지 않음)·`prompt`**. 이 규칙은 `validateLesson`이 아니라 `tests/lessons.test.mjs`(레슨 파일 테스트)가 검사한다. 이 테스트는 `content/lessons/**/*.json` 전부에 대해 `validateLesson` 오류 0건(용어사전·Phosphor 아이콘 포함), id 전체 유일, 폴더 번호 = `module`, 파일명 = `<id>.json`, 필수 레슨(`REQUIRED_LESSON_IDS`) 존재, 옛 형식 레슨의 도식 노드 2개 이상, 옛 형식 레슨의 네 수준 × 네 AI의 `steps`·`prompt` 공백 아님을 확인한다. 새 형식 레슨은 도식·AI별 블록이 선택이라 이 두 검사에서 빠진다. 또 2-3(환각) 레슨은 형식 3이고 실습 프롬프트·확인할 것에 '출처'가 있어야 하고(예시 자료 칸 없음 — 2026-12-05 형식 3 개편), 3장(3-1~3-5)은 형식 3이고(2026-12-05 개편), 3-1 실습 프롬프트에 나쁜 요청과 좋은 요청이 함께 있어야 한다. 3-1·3-2·3-3 실습은 일반 대화만 쓰므로 `minPlan:'free'`이고 AI별 차이 블록이 없다. 3-3은 예시 자료 칸 없이 프롬프트 안에 짧은 지어낸 회의 메모를 쓴다. 3-4(메모리·프로젝트)는 AI별 기능 이름·위치를 실습 `byAi.<AI>.note`에만 두고, `paidOnly` 블록(무료 제공이 확실하지 않은 기능)은 note·steps에 `TODO(확인 필요)`가 있어야 하며 `freeAlt`가 있어야 한다. 3-5(사용량)는 개념 레슨이라 실습이 없다. 자세한 검사는 `tests/lesson-ch3.test.mjs`. 5장 앞부분(5-1~5-6)은 2026-12-06에 코드를 처음 보는 사람 기준으로 다시 썼다(형식 3): 5-1 코드란 무엇인가요(개념 레슨, 실습 없음) · 5-2 코드가 실행된다는 것(HTML을 메모장으로 만들어 브라우저로 여는 실습) · 5-3 코드 편집기 VS Code(VS Code 화면 구조 `screen` 안내 도식, 장 안 유일한 도식) · 5-4 터미널(VS Code 안 터미널) · 5-5 실행 방법 비교(5열 비교 표, AI 화면 안 실행 기능 이름은 실습 `byAi.<AI>.note`에만 두고 `TODO(확인 필요)`) · 5-6 VS Code에서 종류별 실행(HTML·파이썬·자바스크립트마다 번호 단계, 파이썬 평균 실습). 5-1~5-4에는 Git·GitHub·API를 쓰지 않고, 5-5는 비교 표에서 이름만 5-9로 가리킨다 — 자세한 검사는 `tests/lesson-ch5.test.mjs`. 6장(6-1~6-6)도 형식 3이고(2026-12-05 개편), 6-1은 모델 → AI 앱 → 외부 서비스 흐름 도식, 6-4는 에이전트 되풀이 cycle 도식을 둔다. 커넥터·스킬·플러그인의 AI별 이름·위치는 6-2·6-3 실습 `byAi.<AI>.note`에만 두고 `TODO(확인 필요)`를 남기며, 6-2는 `paidOnly` + `freeAlt`(계정 보안 설정의 연결 앱 점검)를 둔다. 6-5(하네스)·6-6(샌드박스)은 개념 레슨이라 실습이 없다. 자세한 검사는 `tests/lesson-ch6.test.mjs`. 8장(8-1~8-4, 직접 만들기)은 2026-12-06에 '만든 웹페이지를 내 컴퓨터와 GitHub 양쪽에서 열고, 배포(공개)는 선택'으로 다시 짰다(형식 3, id 그대로): 8-1 만들 것 정하기 · 8-2 받은 코드를 VS Code 새 폴더(first-page)의 index.html로 저장해 브라우저로 열기(5-3·5-6) · 8-3 그 폴더를 커밋하고 Publish Branch로 GitHub 비공개 저장소에 올린 뒤(5-9) Codespaces에서 `python3 -m http.server 8000`으로 열기, 로컬과 비교 표(push → 저장소 → Codespace → 브라우저 flow 도식) · 8-4 고치고 커밋·push(cycle 도식), 커밋으로 되돌리기(5-7), 초보가 보는 마지막 소제목 '(선택) 웹 주소로 공개하기'(5-12). 네 레슨 모두 무료 실습이고 AI별 차이 블록이 없다. 용어 '포트'(`port`)를 8모듈에 더했다 — 자세한 검사는 `tests/lesson-ch8.test.mjs`. 9장(9-1~9-4, 자동화·멀티 에이전트)도 형식 3이고(2026-12-05 개편), 구독 하나로 되는 방법(서브에이전트·새 대화 검수)을 본문에 두고 여러 AI를 잇는 오케스트레이터는 9-3 '조금 더'(보통·숙련자)에만 둔다. 도식은 9-2(일을 떼어 맡기기)·9-3(단계) 흐름 도식, 실습은 9-1~9-3(일반 대화만, `minPlan:'free'`, AI별 차이 블록 없음)에만 있고 9-4는 없다 — 자세한 검사는 `tests/lesson-ch9.test.mjs`. 2·3모듈 레슨의 문장은 해요체여야 한다(2장 형식 3 레슨도 포함)('합니다·습니다·입니다·됩니다'로 끝나는 문장 금지).

## updates 표시 규칙 (판정: `lib/lesson-updates.ts`)
- **날짜**: `date`는 한국 시간(Asia/Seoul) 그날 0시로 본다. 비교는 한국 날짜끼리만 하고, 기준 날짜와 **같은 날** 변경은 보이지 않는다.
- **레슨 화면**: 기준은 이 방문 직전의 방문 시각(서버 progress POST의 `previousSeenAt` 또는 브라우저 방문 기록의 값 — 방문 id별 첫 값). 처음 보는 레슨은 표시 없음. 기준보다 늦은 변경이 여러 개면 가장 높은 등급 하나(minor < added < major)만 표시한다.
  - major + 이 방문 전에 끝낸(doneAt 있는) 레슨 → **'다시 보기 권장'**과 major들의 `summary`(최신순).
  - 그 밖(minor·added, 끝내지 않은 레슨의 major) → 작은 **'업데이트됨'** 표시.
- **홈 '새 소식'**: 기준은 학습 시작 시각 `startedAt`(처음 seen 때 한 번 정함, 재방문으로 밀리지 않음). `startedAt`이 있고, added 날짜가 그 한국 날짜보다 늦고, 그 레슨을 아직 안 본 경우에만 카드로 보인다(최신순). 이미 본 레슨은 레슨 화면 규칙만 따른다.
- **쓰는 법**: added는 실제로 나중에 추가된 레슨에 git 기록상 추가 날짜로만 넣는다. 사실이 확실하지 않으면 지어내지 말고 `note`·`summary`에 `TODO(확인 필요)`를 남긴다(화면에서는 표시가 지워짐).
- **지금 들어 있는 값(2026-12-05)**: 1-1~1-4 minor(2026-12-05 새 작성 기준으로 다시 쓰기, 내용은 그대로)와 major(2026-12-05 '형식 3 개편(진도 유지)' — 주제까지 새로 썼으므로 끝낸 학습자에게 '다시 보기 권장'을 보이되 진도는 되돌리지 않음, `summary`에 '끝낸 진도는 그대로예요'), 1-1 minor(2026-12-04 1모듈 말투 통일, 실제 변경), 2-1~2-4 major(2026-12-05 '형식 3 개편(진도 유지)' — 2장 'AI는 어떻게 동작하나'를 형식 3으로 새로 씀, `summary`에 '끝낸 진도는 그대로예요', 퀴즈 수는 3문제 그대로). 예전 1-1의 화면 확인용 예시 major(2026-12-04)는 실제 중요 변경인 형식 3 개편 major로 대체해 지웠어요 — 화면 검사(`npm run screens`)의 '다시 보기 권장'도 이 실제 major로 확인해요, 3-3·3-4·3-5 added(git 기록상 마지막에 추가된 레슨, 2026-12-04), 3-1~3-5 major(2026-12-05 '형식 3 개편(진도 유지)' — 3장 '대화 잘하기'를 형식 3으로 새로 씀, `summary`에 '끝낸 진도는 그대로예요', 퀴즈 수는 3문제 그대로), 5-1~5-6 major(2026-12-05 '형식 3 개편(진도 유지)' — 5장 '개발 세계 지도'를 형식 3으로 새로 씀, `summary`에 '끝낸 진도는 그대로예요', 퀴즈 수는 3문제 그대로)와 major(2026-12-06 '5장 개편(진도 유지)' — 같은 id에 코드를 처음 보는 사람 기준 새 주제를 씀, 예전 기록은 그대로 두고 더함, `summary`에 새 제목과 '끝낸 진도는 그대로예요'), 6-1~6-6 major(2026-12-05 '형식 3 개편(진도 유지)' — 6장 'AI에게 손 달아주기'를 형식 3으로 새로 씀, `summary`에 '끝낸 진도는 그대로예요', 퀴즈 수는 3문제 그대로), 8-2~8-4 major(2026-12-06 '8장 개편(진도 유지)' — 같은 id에 로컬·GitHub 실행 기준 새 주제를 씀, 예전 기록은 그대로 두고 더함, `summary`에 새 제목과 '끝낸 진도는 그대로예요', 퀴즈 수는 3문제 그대로)와 8-1 minor(2026-12-06, 장 안내만 고침), 9-1~9-4 major(2026-12-05 '형식 3 개편(진도 유지)' — 9장 '자동화·멀티 에이전트'를 형식 3으로 새로 씀, `summary`에 '끝낸 진도는 그대로예요', 퀴즈 수는 3문제 그대로).

## 검사가 보장하는 것
`validateLesson(x, glossaryIds, iconNames?)`는 어떤 입력에도 예외 없이 오류 문장 배열을 돌려준다(빈 배열 = 통과).
- 보장(형식 3): learn·why·sections·mistakes·quiz의 존재·타입·개수 범위(practice는 있으면 검사), 소제목 `levels`·`terms`·`diagram` 형식, 본문 블록 종류·필드·표 칸 수·강조 종류·도식 자리, 실습 공통 steps 2~3개와 쓰지 않는 필드(`common`·`material`·`selfCheck`·`summary`·머리 `diagram`·`byLevel`) 금지.
- 보장(옛·새 형식): 위 필드의 존재·타입, summary 3줄, 네 수준, byAi 네 키(옛 형식), quiz 개수(옛 3개, 새 1~3개)·kind 규칙·answer 범위·보기 수·중복·금지 보기·why 길이, `misconception`·`practice.check` 공백 금지, 숙련자 `selfCheck` 2개 이상, 유료 실습의 `freeAlt`, `none.via` 값과 via AI가 `paidOnly`일 때 `none.paidOnly`, `terms`가 용어사전에 있음, id와 module 일치, diagram 형식, updates의 date 형식·level·note, major의 summary 1~3줄(없음·빈 배열·4줄 이상·빈 줄이면 오류)과 major가 아닌 항목의 summary 금지.
- **아이콘 존재 검사는 `iconNames`를 넘겼을 때만** 한다. `lib/`는 `node_modules`를 읽지 않으므로, `npm test`(CI)에서 `tests/helpers/icons.mjs`가 설치된 `@phosphor-icons/core`로 이름 집합을 만들어 넘긴다.
- 보장하지 않음: 내용의 정확성·퀴즈 품질(정의 암기 금지, 그럴듯한 오답) — 사람 검토와 CONTENT_GUIDE로 본다.

## 요금제 목록 `content/providers.json`
AI별 요금제 목록. 타입·검사기는 `lib/providers.ts`(파일을 직접 읽지 않고 목록을 인자로 받는다).

```json
[
  { "ai": "chatgpt", "plans": [
    { "id": "free", "label": "무료", "paid": false, "desc": "돈을 내지 않고 쓰는 기본 요금제예요." },
    { "id": "plus", "label": "Plus", "paid": true, "desc": "…" },
    { "id": "unknown", "label": "잘 모르겠음", "paid": false, "desc": "…" }
  ] },
  { "ai": "none", "plans": [] }
]
```
- 항목 `{ ai, plans: { id, label, paid, desc }[] }`. `chatgpt`·`claude`·`gemini`·`none` **각각 정확히 한 번**.
- 실제 AI(chatgpt·claude·gemini)는 `free`(무료)·유료 단계들(`paid:true`)·`unknown`(잘 모르겠음)을 가진다. **`free`·`unknown`은 반드시 `paid:false`** — '잘 모르겠음'은 무료로 취급한다.
- `none`(안 써봄)은 요금제를 묻지 않으므로 `plans: []`.
- plan 항목은 `id`(공백 아닌 문자열, AI 안에서 중복 금지)·`label`(공백 아닌 문자열)·`paid`(진짜 `true`/`false` — 문자열 `'false'`·숫자·누락은 오류) 필수.
- `desc`(공백 아닌 문자열) 필수: 완전 초보용 한 줄 설명. 해요체, 40자 안팎, **가격 숫자(원·달러) 금지**(자주 바뀜). 확인된 사실만 쓰고, 확실하지 않으면 끝에 `TODO(확인 필요)`를 붙인다 — 화면은 표시를 지우고 '확인 중' 안내를 붙인다. 시트·첫 설문은 칩 아래에 지금 고른 요금제의 설명 하나만 보여 준다(`components/PlanDesc.ts`).
- 요금제 이름이 확실하지 않으면 `label`에 `TODO(확인 필요)`를 붙인다. 이름·포함 기능이 자주 바뀌므로 월 1회 점검.
- 검사: `validateProviders(x)` — 예외 없이 오류 문장 배열(빈 배열 = 통과). `tests/providers.test.mjs`가 실제 파일을 검사한다.

## Profile (내 AI 구성)
```ts
type ProfileEntry = { ai: 'chatgpt' | 'claude' | 'gemini'; plan: string } | { ai: 'none' };
type Profile = { ais: ProfileEntry[] };
```
- `validateProfile(x, providers)` — 예외 없음. 오류: `ais`가 비었음, 모르는 ai, 같은 ai 중복, `none`이 다른 AI와 함께 있음(**`none`은 단독만**), `none`에 `plan`이 있음, 실제 AI에 `plan`이 없거나 providers의 그 AI 목록에 없음, providers 자체가 잘못됨.
- **요금제 판정은 무료/유료 두 단계뿐**이다. 유료 단계끼리(예 Plus와 Pro)는 구분하지 않는다. 그래서 유료 실습 본문에는 모든 유료 단계에서 되는 기능만 쓴다(위 'AI별 블록 규칙').

### `practiceAis(profile, providers)` — 안내 블록을 보여 줄 AI
- profile에 **적힌 순서 그대로**(정렬하지 않음) AI 목록을 돌려준다. 실습의 요금제와는 상관없다.
- `none` 단독이면 항상 `['none']` — 가입·첫 대화 안내 블록은 늘 보여 준다.
- profile이 `validateProfile`을 통과하지 못하면(목록에 없는 plan 포함) 또는 providers가 잘못되면 **빈 배열**.

### `canDo(profile, practice, ai, providers)` — 이 실습 본문을 내 구성으로 그대로 할 수 있나
- providers나 profile이 검사를 통과하지 못하면 `false`. `ai`가 profile에 없으면 `false`.
- **실제 AI**: 그 AI의 plan이 `paid:true`면 `true`. `paid:false`(free·unknown)면 `practice.minPlan==='paid'`이거나 `practice.byAi[ai].paidOnly===true`일 때 `false`, 아니면 `true`. 다른 AI 블록의 `paidOnly`는 상관없다.
- **`none`(안 써봄)**: '가입 안내가 가리키는 AI(`byAi.none.via`)의 **무료 요금제**로 그대로 할 수 있나'로 판정한다. 다음을 **모두** 만족할 때만 `true`:
  1. `practice.minPlan === 'free'`
  2. `byAi.none.paidOnly`가 `true`가 아님
  3. `byAi.none.via`가 `'chatgpt'`·`'claude'`·`'gemini'` 중 하나
  4. `byAi[via].paidOnly`가 `true`가 아님

  그 밖(minPlan `'paid'`, `none.paidOnly`, via 없음·잘못됨, via 블록 `paidOnly`)은 `false`.
  - 예외(새 형식 실습, `byAi.none.via` 없음): `minPlan === 'free'`이고 `none`을 포함해 어느 AI 블록도 `paidOnly`가 아니면 `true`.

### 화면 판정 규칙
1. 실습 영역에는 **AI 하나의 안내 블록만** 보여 준다(`practiceChoice`, `lib/lesson-view.ts`). 같은 실습을 AI마다 늘어놓지 않는다.
   - `practiceAis(profile, providers)` 중 실제 AI(chatgpt·claude·gemini)가 하나면 그 AI의 `byAi.<AI>` 블록.
   - 둘 이상이면 실습 칸 맨 위에 AI 고르기 탭(고른 순서)을 두고 고른 AI 하나의 블록. 고른 탭은 브라우저(`ait:practice-ai`)에 기억하고, 기억한 값이 없거나 지금 고른 AI가 아니면 처음 고른 AI를 연다. 탭이 있으면 탭이 '지금 어느 AI 기준인지'를 알려 주는 역할을 한다(따로 한 줄을 더 두지 않는다).
   - 고른 AI가 없거나 `none`(안 써봄)이면 `byAi.none` 블록(via 무료 가입 경로) 하나. AI를 안 골랐으면 그 위에 'AI 고르기' 안내를 둔다.
   - 새 형식은 고른 AI의 차이 블록을 그린 뒤 공통 `steps`·`prompt`를 한 번만 그리고, 옛 형식은 고른 AI 블록 안의 단계·프롬프트를 그린다. 어느 쪽이든 프롬프트는 레슨 화면에 한 번만 나온다.
2. 보여 주는 AI의 `canDo(profile, practice, ai, providers)`가 `false`이면 안내 블록과 함께 **`freeAlt`(무료 대안)**를 보여 준다(요금제 판정은 고른 AI 기준).
3. `none`도 같다: via AI 무료로 안 되는 실습이면 안내 블록 + `freeAlt`.

## 용어사전 `content/glossary.json`
용어(`Term`) 배열. 타입·검사기는 `lib/glossary.ts`.

| 필드 | 타입 | 규칙 |
|---|---|---|
| `id` | 문자열 | 소문자 영문·숫자와 하이픈(예 `context-window`), 중복 금지. 레슨 `terms`가 가리킴 |
| `word` | 문자열 | 화면에 보이는 용어 |
| `short` | 문자열 | 한 줄 쉬운 설명(초보 눈높이) |
| `analogy` | 문자열 | 일상 비유 한 줄 |
| `module` | 정수 1~10 | 처음 나오는 모듈 |

`validateGlossary(x)`는 예외 없이 오류 문장 배열을 돌려준다(빈 배열 = 통과). `glossaryIds(g)`는 `validateLesson`에 넘길 id 집합을 만든다. AI마다 다른 기능 이름·설정 위치는 용어 설명에 쓰지 않고 레슨의 AI별 블록에 쓴다.

## 짧은 예시 (가짜 내용, 일부 생략)
```json
{
  "id": "1-1",
  "module": 1,
  "title": "예시 레슨",
  "summary": ["첫 줄", "둘째 줄", "셋째 줄"],
  "diagram": {
    "kind": "compare",
    "caption": "식당 주방과 서버",
    "rows": ["비유", "실제"],
    "nodes": [
      { "icon": "chef-hat", "label": "주방", "row": 0, "col": 0 },
      { "icon": "hard-drives", "label": "서버", "note": "멀리 있는 컴퓨터", "row": 1, "col": 0, "emphasis": true }
    ]
  },
  "byLevel": {
    "beginner": {
      "explain": ["가짜 설명 문단"],
      "misconception": "내 폰이 다 처리한다고 생각하지만 실제로는 아니다",
      "practice": {
        "common": "가짜 메모를 붙여 넣고 요약을 받아 본다",
        "check": "요약에 할 일 세 개가 모두 있는지 비교한다",
        "material": "가짜 메모: 우유 사기, 화분 물 주기, 택배 받기",
        "minPlan": "free",
        "load": "light",
        "byAi": {
          "chatgpt": { "steps": ["TODO(확인 필요)"], "prompt": "이 메모를 세 줄로 정리해 줘" },
          "claude": { "steps": ["TODO(확인 필요)"], "prompt": "이 메모를 세 줄로 정리해 줘" },
          "gemini": { "steps": ["TODO(확인 필요)"], "prompt": "이 메모를 세 줄로 정리해 줘" },
          "none": { "via": "gemini", "steps": ["TODO(확인 필요)"], "prompt": "이 메모를 세 줄로 정리해 줘" }
        }
      },
      "quiz": [
        { "kind": "situation", "q": "…", "choices": ["가", "나", "다"], "answer": 0, "why": "정답 이유와 가장 매력적인 오답이 틀린 이유를 40자 이상으로 적는다." }
      ]
    }
  },
  "terms": ["server"]
}
```
(실제 파일은 네 수준 모두와 quiz 3개가 필요하다.)

### 새 형식 짧은 예시 (가짜 내용, 일부 생략)
```json
{
  "format": 2,
  "id": "1-2",
  "module": 1,
  "title": "예시 레슨",
  "summary": ["첫 줄", "둘째 줄", "셋째 줄"],
  "byLevel": {
    "beginner": {
      "explain": ["회사 공유 폴더에서 파일을 못 찾은 적이 있을 거예요. 파일은 있는데 위치를 모를 뿐이에요."],
      "misconception": "AI가 내 컴퓨터 파일을 알아서 본다고 생각하기 쉬워요. 실제로는 내가 골라 올려야 봐요.",
      "practice": {
        "steps": ["아래 프롬프트를 보내요.", "답을 레슨 설명과 비교해요."],
        "prompt": "파일과 폴더의 차이를 세 줄로 설명해 줘.",
        "check": "답의 설명이 레슨과 같은지 봐요.",
        "minPlan": "free",
        "load": "light",
        "byAi": {
          "claude": { "note": "Claude에서만 다른 점 한 줄" }
        }
      },
      "quiz": []
    }
  },
  "terms": []
}
```
