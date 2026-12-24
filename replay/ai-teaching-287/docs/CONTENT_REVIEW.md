# 월 1회 내용 점검

AI 서비스의 버튼 위치·기능 이름·요금제는 자주 바뀌어요. 그래서 한 달에 한 번 레슨 내용을 점검해요. 아래 '점검 결과'는 `npm run content:check`(`scripts/content-check.mjs`)가 표시 사이에 덮어써요 — 표시 밖 글(이 절차)은 그대로 둬요.

## 점검 절차 (매달 한 번)

1. **도구 실행** — `npm run content:check`를 돌려요.
   - 전 레슨(`content/lessons/**/*.json`)의 `TODO(확인 필요)` 자리(레슨·필드 경로·앞뒤 글), 레슨별 마지막 `updates` 날짜와 오래됨 여부, 레슨별 피드백 수를 표로 써요.
   - 레슨 밖 파일(`content/providers.json`·`content/glossary.json`)의 `TODO(확인 필요)`도 같이 훑어 파일별로 써요. 없는 파일은 건너뛰고, JSON이 깨졌으면 파일 이름과 함께 실패해요.
   - 피드백 수는 실행하는 곳에 `DATABASE_URL`이 있을 때만 DB에서 읽어요(읽기만 함). 없거나 연결이 안 되면 '건너뜀'으로 적고 나머지는 그대로 만들어요. 운영 DB 연결 문자열은 운영자 컴퓨터에서만 쓰고 저장소·로그·이슈에 남기지 않아요. 피드백 **본문**은 결과에 쓰지 않고 개수만 써요(이 파일은 공개 저장소에 있어요).
   - 옵션: `--stale-days <일>`(기본 90), `--today YYYY-MM-DD`, `--no-db`, `--out <파일>`.
2. **확인 필요 항목 웹 확인** — 목록의 각 자리를 그 AI의 공식 도움말·요금제 페이지에서 확인해요. 레슨뿐 아니라 요금제 표시(`content/providers.json`)와 용어 풀이(`content/glossary.json`)의 자리도 대상이에요. 확인한 것만 고치고, 출처(공식 문서 이름·확인 날짜)를 PR 설명에 적어요. 확인이 안 되면 `TODO(확인 필요)`를 그대로 둬요(지어내지 않음). 피드백이 몰린 레슨도 같이 봐요.
3. **레슨 수정 계획** — 고칠 레슨·필드를 묶어 `docs/plans/`에 계획을 쓰고 오케스트레이터로 실행해요. 레슨 형식·말투는 [LESSON_FORMAT.md](LESSON_FORMAT.md)·[CONTENT_GUIDE.md](CONTENT_GUIDE.md)를 따라요.
4. **updates 등급 기록** — 고친 레슨마다 `updates`에 `{ date, level, note }`를 더해요. 등급은 사소(`minor`, 표시만)·추가(`added`, 홈 '새 소식')·중요(`major`, 끝낸 레슨에 '다시 보기 권장' — `summary` 필수). 규칙은 [LESSON_FORMAT.md](LESSON_FORMAT.md) 'updates 표시 규칙'. 바뀐 게 없으면 기록하지 않아요.
5. 다시 `npm run content:check`를 돌려 결과를 이 파일에 남기고 함께 커밋해요.
   - 재생성 규칙: 보고서 출력에 영향을 주는 변경(레슨의 `updates`·`TODO(확인 필요)` 변경, 레슨 추가·삭제, 레슨 제목 변경, `content/providers.json`·`content/glossary.json`의 TODO 변경)을 한 PR은 같은 PR에서 `npm run content:check -- --no-db --today <날짜>`를 다시 돌려 보고서를 맞춰요.
   - 이유: 보고서 비교 테스트(`tests/content-check.test.mjs`)가 레슨 수·ID·제목까지 줄 단위로 비교하기 때문이에요.

## 정기 실행 메모 (PM 몫)

- 지금은 사람이 매달 직접 실행해요. **정기 실행 워크플로(예: 매달 1일 `npm run content:check` → 결과로 이슈·PR 만들기)는 PM이 `.github/workflows/`에 추가**해요. 구현 AI는 `.github/`를 고치지 않아요.
- 워크플로에서 피드백 수까지 보려면 읽기 전용 DB 계정의 연결 문자열을 Secret으로 넣어야 해요. 넣지 않으면 피드백 수만 '건너뜀'이 돼요. 워크플로를 더하면 `docs/ORCH_MANUAL.md` '이 저장소 설정' 표와 `docs/PM_HANDOFF.md`도 같이 고쳐요.
- 정기 실행 초안은 [`docs/content-check-monthly.example.yml`](content-check-monthly.example.yml)에 있어요(매달 1일 한국 시간 오전 9시, DB 없이 실행 → 요약 표만 담은 이슈). 사람이 `.github/workflows/`로 옮기면 `docs/ORCH_MANUAL.md` 설정 표·`docs/PM_HANDOFF.md`도 고쳐요.

## 점검 결과

<!-- content-check:start -->
_생성: 2026-12-07 · `npm run content:check` · 이 표시 사이는 도구가 덮어써요(손으로 고치지 않음)_

### 요약

| 항목 | 값 |
| --- | --- |
| 레슨 수 | 59 |
| TODO(확인 필요) 자리 | 78 (레슨 24개) |
| 레슨 밖 파일의 TODO(확인 필요) 자리 | 12 (파일 1개 / 훑은 파일 2개) |
| 오래된 updates(없음 또는 90일 넘음) | 0 |
| 피드백 수 | 건너뜀(--no-db) |

### 레슨별 현황

| 레슨 | 제목 | 확인 필요 | 마지막 updates | 지난 일수 | 오래됨 | 피드백 |
| --- | --- | ---: | --- | ---: | --- | --- |
| 1-1 | AI에게 파일 주기 | 0 | 2026-12-06 | 1 |  | — |
| 1-2 | 내 대화는 어디에 저장되나요 | 0 | 2026-12-06 | 1 |  | — |
| 1-3 | AI는 어디서 돌아가나요 | 0 | 2026-12-07 | 0 |  | — |
| 1-4 | 클라우드와 올려도 되는 것 | 0 | 2026-12-06 | 1 |  | — |
| 2-1 | AI·LLM은 무엇인가요 | 0 | 2026-12-07 | 0 |  | — |
| 2-2 | 토큰과 컨텍스트 창 | 0 | 2026-12-07 | 0 |  | — |
| 2-3 | 환각: 그럴듯하게 지어낸 답 | 0 | 2026-12-07 | 0 |  | — |
| 2-4 | 모델 종류와 고르는 법 | 0 | 2026-12-07 | 0 |  | — |
| 3-1 | 좋은 요청의 네 가지 재료 | 0 | 2026-12-07 | 0 |  | — |
| 3-2 | 고쳐 묻기: 첫 답은 초안이에요 | 0 | 2026-12-06 | 1 |  | — |
| 3-3 | 긴 자료 맡기기: 붙여 넣기와 파일 첨부 | 0 | 2026-12-06 | 1 |  | — |
| 3-4 | 기억시키기: 메모리와 프로젝트 | 3 | 2026-12-06 | 1 |  | — |
| 3-5 | 사용량 아끼기: 무료 한도 안에서 잘 쓰기 | 0 | 2026-12-06 | 1 |  | — |
| 4-1 | 보고서·메일 요약하고 다듬기 | 0 | 2026-12-06 | 1 |  | — |
| 4-2 | 엑셀 — 표 정리하고 수식 받기 | 0 | 2026-12-06 | 1 |  | — |
| 4-3 | 출처 있는 검색 — 찾고, 열어 보고, 한 번 더 | 0 | 2026-12-06 | 1 |  | — |
| 4-4 | 이미지 — 사진 읽히기와 그림 만들기 | 1 | 2026-12-06 | 1 |  | — |
| 4-5 | 말로 쓰기 — 받아쓰기와 음성 대화 | 0 | 2026-12-06 | 1 |  | — |
| 4-6 | 반복하는 일은 프롬프트 틀로 | 0 | 2026-12-06 | 1 |  | — |
| 5-1 | 코드란 무엇인가요 | 0 | 2026-12-06 | 1 |  | — |
| 5-2 | 코드가 실행된다는 것 | 0 | 2026-12-06 | 1 |  | — |
| 5-3 | 코드 편집기: VS Code | 0 | 2026-12-06 | 1 |  | — |
| 5-4 | 터미널: 글자로 컴퓨터에게 일 시키기 | 0 | 2026-12-06 | 1 |  | — |
| 5-5 | AI가 만들어 준 코드를 실행하는 방법들 | 3 | 2026-12-06 | 1 |  | — |
| 5-6 | VS Code에서 실행하기: 종류별로 | 0 | 2026-12-06 | 1 |  | — |
| 5-7 | Git: 저장 지점 남기기 | 0 | 2026-12-06 | 1 |  | — |
| 5-8 | GitHub: 왜 올리고, 어떻게 생겼나 | 1 | 2026-12-06 | 1 |  | — |
| 5-9 | GitHub에 올리고, GitHub에서 실행하기 | 1 | 2026-12-06 | 1 |  | — |
| 5-10 | API와 API 키 | 0 | 2026-12-06 | 1 |  | — |
| 5-11 | 데이터베이스: 기록이 남는 곳 | 0 | 2026-12-06 | 1 |  | — |
| 5-12 | 배포: 남에게 보여 주고 싶을 때(선택) | 0 | 2026-12-06 | 1 |  | — |
| 5-13 | 시크릿 키와 환경변수 | 0 | 2026-12-06 | 1 |  | — |
| 6-1 | AI가 도구를 쓴다는 것: 검색·계산·파일 | 4 | 2026-12-07 | 0 |  | — |
| 6-2 | MCP와 커넥터: 다른 앱에 AI를 잇기 | 5 | 2026-12-07 | 0 |  | — |
| 6-3 | 플러그인·스킬 설치: 설치 전에 들어 있는 것을 봐요 | 4 | 2026-12-07 | 0 |  | — |
| 6-4 | 에이전트: 여러 단계를 혼자 하는 AI | 4 | 2026-12-07 | 0 |  | — |
| 6-5 | 하네스: 모델을 일하게 만드는 틀 | 3 | 2026-12-07 | 0 |  | — |
| 6-6 | 샌드박스와 권한: 승인 요청을 읽는 법 | 0 | 2026-12-07 | 0 |  | — |
| 7-1 | 코딩 에이전트란 — 말해 주는 AI와 직접 하는 AI | 6 | 2026-12-07 | 0 |  | — |
| 7-2 | 일하는 순서 — 읽기·계획·수정·테스트·PR | 1 | 2026-12-07 | 0 |  | — |
| 7-3 | 클라우드 vs 내 컴퓨터 — 에이전트는 어디서 일할까 | 6 | 2026-12-07 | 0 |  | — |
| 7-4 | 에이전트에게 일 맡기는 법 — 작게, 끝난 모습까지, 규칙은 파일로 | 1 | 2026-12-07 | 0 |  | — |
| 7-5 | 결과 검토하기 — 돌려 보고, 바뀐 곳을 보고, 되돌리기 | 3 | 2026-12-07 | 0 |  | — |
| 7-6 | 흔한 사고와 예방 — 비밀 키, 과한 권한, 확인 없는 반영 | 4 | 2026-12-07 | 0 |  | — |
| 8-1 | 만들 것 정하기: 화면 하나, 할 일 하나 | 0 | 2026-12-06 | 1 |  | — |
| 8-2 | 첫 웹페이지 만들어 내 컴퓨터에서 열기 | 0 | 2026-12-06 | 1 |  | — |
| 8-3 | GitHub에 올리고 GitHub에서 열어 보기 | 1 | 2026-12-07 | 0 |  | — |
| 8-4 | 고치고 다시 올리기, (선택) 남에게 보여 주기 | 0 | 2026-12-07 | 0 |  | — |
| 9-1 | 예약 실행: 정해 둔 시간에 AI가 혼자 일하게 하기 | 5 | 2026-12-06 | 1 |  | — |
| 9-2 | 서브에이전트: 구독 하나로 일을 나눠 맡기기 | 3 | 2026-12-07 | 0 |  | — |
| 9-3 | 계획·구현·검수 나누기: 만든 쪽이 아닌 눈으로 보기 | 3 | 2026-12-07 | 0 |  | — |
| 9-4 | 언제 자동화하지 말아야 하나: 비용·사고·사람 확인 | 0 | 2026-12-06 | 1 |  | — |
| 10-1 | 무엇을 만들까: 화면 세 개 안쪽의 작은 웹앱 | 0 | 2026-12-06 | 1 |  | — |
| 10-2 | 에이전트와 대화하는 법: 첫 요청부터 막혔을 때까지 | 0 | 2026-12-06 | 1 |  | — |
| 10-3 | 전체 구조 잡기: 코드·사이트·DB·시크릿 키가 이어지는 길 | 2 | 2026-12-07 | 0 |  | — |
| 10-4 | 가입하고 프로젝트 만들기: GitHub → Vercel → Neon | 9 | 2026-12-06 | 1 |  | — |
| 10-5 | 시크릿 키 연결하기: Vercel → 내 컴퓨터 → 다시 배포 | 2 | 2026-12-06 | 1 |  | — |
| 10-6 | 디자인 정하기: 참고 사이트부터 폰 화면 확인까지 | 0 | 2026-12-06 | 1 |  | — |
| 10-7 | 배포하고 고치기: main 반영부터 다음 할 일 목록까지 | 3 | 2026-12-06 | 1 |  | — |

### TODO(확인 필요) 목록

<details><summary>3-4 기억시키기: 메모리와 프로젝트 — 3개 (<code>content/lessons/3/3-4.json</code>)</summary>

| 필드 | 앞뒤 글 |
| --- | --- |
| `practice.byAi.chatgpt.note` | … 있어요. (메뉴 이름·위치·무료 요금제에서 되는지: TODO(확인 필요)) |
| `practice.byAi.claude.note` | … 있어요. (메뉴 이름·위치·무료 요금제에서 되는지: TODO(확인 필요)) |
| `practice.byAi.gemini.note` | …뉴 위치·대화를 묶어 두는지·무료 요금제에서 되는지: TODO(확인 필요)) |

</details>

<details><summary>4-4 이미지 — 사진 읽히기와 그림 만들기 — 1개 (<code>content/lessons/4/4-4.json</code>)</summary>

| 필드 | 앞뒤 글 |
| --- | --- |
| `practice.byAi.claude.note` | Claude는 대화창에서 그림 파일을 만들지 않아요. TODO(확인 필요) 이 실습은 ChatGPT나 Gemini의 무료 요금제… |

</details>

<details><summary>5-5 AI가 만들어 준 코드를 실행하는 방법들 — 3개 (<code>content/lessons/5/5-5.json</code>)</summary>

| 필드 | 앞뒤 글 |
| --- | --- |
| `practice.byAi.chatgpt.note` | …할 수 있어요. 여는 방법과 무료 요금제에서 되는지는 TODO(확인 필요) |
| `practice.byAi.claude.note` | …려 보여 줄 수 있어요. 여는 방법과 요금제별 차이는 TODO(확인 필요) |
| `practice.byAi.gemini.note` | …볼 수 있어요. 여는 방법과 무료 요금제에서 되는지는 TODO(확인 필요) |

</details>

<details><summary>5-8 GitHub: 왜 올리고, 어떻게 생겼나 — 1개 (<code>content/lessons/5/5-8.json</code>)</summary>

| 필드 | 앞뒤 글 |
| --- | --- |
| `practice.walkthrough.steps[4].ifStuck` | …니라 켜고 끄는 스위치로 보일 수 있어요(화면 모양: TODO(확인 필요)). 이름에 README가 들어간 칸을 켜요. |

</details>

<details><summary>5-9 GitHub에 올리고, GitHub에서 실행하기 — 1개 (<code>content/lessons/5/5-9.json</code>)</summary>

| 필드 | 앞뒤 글 |
| --- | --- |
| `sections[2].paragraphs[3]` | …달마다 무료 사용량이 있어요(정확한 시간·용량 한도는 TODO(확인 필요)). 무료 사용량 안에서 쓰고, 다 쓴 Codespac… |

</details>

<details><summary>6-1 AI가 도구를 쓴다는 것: 검색·계산·파일 — 4개 (<code>content/lessons/6/6-1.json</code>)</summary>

| 필드 | 앞뒤 글 |
| --- | --- |
| `sections[1].paragraphs[1].cost[2].value` | …무료 요금제에도 있어요. 횟수 한도는 공식 안내 확인 TODO(확인 필요) |
| `practice.byAi.chatgpt.note` | …메뉴에서 검색을 고를 수 있어요. (메뉴 이름·위치: TODO(확인 필요)) |
| `practice.byAi.claude.note` | … 메뉴에서 웹 검색을 켜고 꺼요. (메뉴 이름·위치: TODO(확인 필요)) |
| `practice.byAi.gemini.note` | … 보여 주는 버튼이 있는지 봐요. (버튼 이름·위치: TODO(확인 필요)) |

</details>

<details><summary>6-2 MCP와 커넥터: 다른 앱에 AI를 잇기 — 5개 (<code>content/lessons/6/6-2.json</code>)</summary>

| 필드 | 앞뒤 글 |
| --- | --- |
| `practice.walkthrough.steps[2].do` | …Edit Config)을 눌러요. (메뉴 이름·위치: TODO(확인 필요)) |
| `practice.walkthrough.steps[4].see` | … 메뉴에 filesystem이 보여요. (표시 위치: TODO(확인 필요)) |
| `practice.byAi.chatgpt.note` | … 서버를 잇는 기능은 요금제·메뉴가 확실하지 않아요. TODO(확인 필요) 그래서 이 실습은 무료로 되는 Claude 데스크톱 … |
| `practice.byAi.claude.note` | …이 무료 요금제에서 되는지는 공식 안내에서 확인해요. TODO(확인 필요) |
| `practice.byAi.gemini.note` | … 있어요. 설정 파일 위치는 공식 안내에서 확인해요. TODO(확인 필요) 처음이면 위 순서대로 Claude 데스크톱 앱으로 해… |

</details>

<details><summary>6-3 플러그인·스킬 설치: 설치 전에 들어 있는 것을 봐요 — 4개 (<code>content/lessons/6/6-3.json</code>)</summary>

| 필드 | 앞뒤 글 |
| --- | --- |
| `sections[1].paragraphs[1].cost[2].value` | 스킬이 되는 요금제는 공식 안내 확인 TODO(확인 필요) |
| `practice.byAi.chatgpt.note` | … 추가한 것을 보고 끄는 위치와 스킬 기능이 있는지는 TODO(확인 필요)예요. 목록을 못 찾으면 4단계부터 건너뛰어요. |
| `practice.byAi.claude.note` | …해 써요. (메뉴 이름·위치·무료 요금제에서 되는지: TODO(확인 필요)) 목록을 못 찾으면 4단계부터 건너뛰어요. |
| `practice.byAi.gemini.note` | …한 앱을 추가해 써요. 추가한 것을 보고 끄는 위치는 TODO(확인 필요)예요. 목록을 못 찾으면 4단계부터 건너뛰어요. |

</details>

<details><summary>6-4 에이전트: 여러 단계를 혼자 하는 AI — 4개 (<code>content/lessons/6/6-4.json</code>)</summary>

| 필드 | 앞뒤 글 |
| --- | --- |
| `sections[1].paragraphs[1].cost[2].value` | 요금제별 쓸 수 있는 횟수는 공식 안내 확인 TODO(확인 필요) |
| `practice.byAi.chatgpt.note` | …있어요. 무료 요금제에서 되는지와 쓸 수 있는 횟수: TODO(확인 필요) |
| `practice.byAi.claude.note` | …맡길 수 있어요. 기능 이름·무료 요금제에서 되는지: TODO(확인 필요) |
| `practice.byAi.gemini.note` | …맡길 수 있어요. 무료 요금제에서 쓸 수 있는 횟수: TODO(확인 필요) |

</details>

<details><summary>6-5 하네스: 모델을 일하게 만드는 틀 — 3개 (<code>content/lessons/6/6-5.json</code>)</summary>

| 필드 | 앞뒤 글 |
| --- | --- |
| `practice.byAi.chatgpt.note` | … 맞춤 지침을 적는 칸이 있어요. (메뉴 이름·위치: TODO(확인 필요)) |
| `practice.byAi.claude.note` | …반영할 선호를 적는 칸이 있어요. (메뉴 이름·위치: TODO(확인 필요)) |
| `practice.byAi.gemini.note` | … 보내요. (메뉴 이름·위치·무료 요금제에서 되는지: TODO(확인 필요)) |

</details>

<details><summary>7-1 코딩 에이전트란 — 말해 주는 AI와 직접 하는 AI — 6개 (<code>content/lessons/7/7-1.json</code>)</summary>

| 필드 | 앞뒤 글 |
| --- | --- |
| `sections[2].paragraphs[1].cost[2].value` | 무료로 되는 도구가 따로 있어요. 공식 안내 확인 TODO(확인 필요) |
| `practice.walkthrough.steps[2].ifStuck` | …고 공식 설치 안내에서 내 운영체제 방법을 확인해요. TODO(확인 필요) |
| `practice.walkthrough.steps[3].do` | …면 Google 계정 로그인을 골라요. (화면 문구: TODO(확인 필요)) |
| `practice.byAi.chatgpt.note` | …x, 켜기는 codex예요. 무료 요금제에서 되는지: TODO(확인 필요) 안 되면 위 Gemini CLI로 해요. |
| `practice.byAi.claude.note` | … 깔고 claude로 켜요. 무료 요금제에서 되는지: TODO(확인 필요) 안 되면 위 Gemini CLI로 해요. |
| `practice.byAi.gemini.note` | …로 쓸 수 있는 무료 한도는 공식 안내에서 확인해요. TODO(확인 필요) |

</details>

<details><summary>7-2 일하는 순서 — 읽기·계획·수정·테스트·PR — 1개 (<code>content/lessons/7/7-2.json</code>)</summary>

| 필드 | 앞뒤 글 |
| --- | --- |
| `practice.byAi.claude.note` | …지 않고 계획만 보여 주는 모드도 있어요. 켜는 법: TODO(확인 필요) |

</details>

<details><summary>7-3 클라우드 vs 내 컴퓨터 — 에이전트는 어디서 일할까 — 6개 (<code>content/lessons/7/7-3.json</code>)</summary>

| 필드 | 앞뒤 글 |
| --- | --- |
| `sections[1].paragraphs[1].cost[2].value` | 요금제마다 달라요. 공식 안내 확인 TODO(확인 필요) |
| `practice.walkthrough.steps[1].ifStuck` | …르면 하나만 열 수 있어요. (서비스 쪽 화면 문구: TODO(확인 필요)) |
| `practice.walkthrough.steps[4].do` | …nged) 칸을 열어요. (서비스의 PR 버튼 이름: TODO(확인 필요)) |
| `practice.byAi.chatgpt.note` | …atGPT 화면에서 맡겨요. 무료 요금제에서 되는지: TODO(확인 필요) |
| `practice.byAi.claude.note` | …aude Code로 맡겨요. 무료 요금제에서 되는지: TODO(확인 필요) |
| `practice.byAi.gemini.note` | …이전트는 Jules예요. 무료로 맡길 수 있는 횟수: TODO(확인 필요) |

</details>

<details><summary>7-4 에이전트에게 일 맡기는 법 — 작게, 끝난 모습까지, 규칙은 파일로 — 1개 (<code>content/lessons/7/7-4.json</code>)</summary>

| 필드 | 앞뒤 글 |
| --- | --- |
| `practice.walkthrough.steps[2].see` | … 규칙 파일을 읽었다는 표시가 보여요. (표시 문구: TODO(확인 필요)) |

</details>

<details><summary>7-5 결과 검토하기 — 돌려 보고, 바뀐 곳을 보고, 되돌리기 — 3개 (<code>content/lessons/7/7-5.json</code>)</summary>

| 필드 | 앞뒤 글 |
| --- | --- |
| `practice.walkthrough.steps[4].do` | …르고, 확인 창에서 한 번 더 눌러요. (버튼 이름: TODO(확인 필요)) |
| `practice.byAi.claude.note` | … 돌아가는 복원 기능이 있어요. 무엇까지 돌아가는지: TODO(확인 필요) 이 실습은 5단계처럼 VS Code로 되돌려요. |
| `practice.byAi.gemini.note` | …ore로 고치기 전으로 돌아갈 수 있어요. 켜는 법: TODO(확인 필요) 이 실습은 5단계처럼 VS Code로 되돌려요. |

</details>

<details><summary>7-6 흔한 사고와 예방 — 비밀 키, 과한 권한, 확인 없는 반영 — 4개 (<code>content/lessons/7/7-6.json</code>)</summary>

| 필드 | 앞뒤 글 |
| --- | --- |
| `practice.walkthrough.steps[3].ifStuck` | …본값인지는 도구마다 달라요. 공식 안내에서 확인해요. TODO(확인 필요) |
| `practice.byAi.chatgpt.note` | …순서예요. 특정 파일을 못 읽게 막는 설정이 있는지: TODO(확인 필요) |
| `practice.byAi.claude.note` | …)에서 특정 파일 읽기를 막을 수 있어요. 적는 법: TODO(확인 필요) |
| `practice.byAi.gemini.note` | …파일을 건너뛰는 설정이 있어요. 기본값과 바꾸는 법: TODO(확인 필요) |

</details>

<details><summary>8-3 GitHub에 올리고 GitHub에서 열어 보기 — 1개 (<code>content/lessons/8/8-3.json</code>)</summary>

| 필드 | 앞뒤 글 |
| --- | --- |
| `sections[0].paragraphs[2].steps[2].ifStuck` | 버튼이나 목록 이름이 다르면 TODO(확인 필요): VS Code 버전마다 달라요. VS Code 공식… |

</details>

<details><summary>9-1 예약 실행: 정해 둔 시간에 AI가 혼자 일하게 하기 — 5개 (<code>content/lessons/9/9-1.json</code>)</summary>

| 필드 | 앞뒤 글 |
| --- | --- |
| `practice.byAi.chatgpt.note` | …기능이 있어요. 메뉴 위치와 무료 요금제에서 되는지는 TODO(확인 필요) — ChatGPT 공식 도움말에서 확인해요. 기억을 … |
| `practice.byAi.claude.note` | …약 작업을 걸 수 있어요. 기능 이름과 되는 요금제는 TODO(확인 필요) — Claude Code 공식 안내에서 확인해요. 기… |
| `practice.byAi.claude.note` | …식 안내에서 확인해요. 기억을 쓰지 않는 대화 이름도 TODO(확인 필요)예요. |
| `practice.byAi.gemini.note` | …ions) 기능이 있어요. 되는 요금제와 메뉴 위치는 TODO(확인 필요) — Gemini 공식 도움말에서 확인해요. 기억을 쓰… |
| `practice.byAi.gemini.note` | … 도움말에서 확인해요. 기억을 쓰지 않는 대화 이름도 TODO(확인 필요)예요. |

</details>

<details><summary>9-2 서브에이전트: 구독 하나로 일을 나눠 맡기기 — 3개 (<code>content/lessons/9/9-2.json</code>)</summary>

| 필드 | 앞뒤 글 |
| --- | --- |
| `practice.byAi.chatgpt.note` | … 서브에이전트처럼 일을 나눠 맡기는 방법과 그 이름은 TODO(확인 필요) — Codex 공식 안내에서 확인해요. 못 찾으면 3… |
| `practice.byAi.claude.note` | …수 있어요. 작업 기록에 맡긴 줄이 어떻게 보이는지는 TODO(확인 필요) — Claude Code 공식 안내에서 확인해요. |
| `practice.byAi.gemini.note` | …ni CLI에서 서브에이전트를 쓰는 방법과 그 이름은 TODO(확인 필요) — Gemini CLI 공식 안내에서 확인해요. 못 … |

</details>

<details><summary>9-3 계획·구현·검수 나누기: 만든 쪽이 아닌 눈으로 보기 — 3개 (<code>content/lessons/9/9-3.json</code>)</summary>

| 필드 | 앞뒤 글 |
| --- | --- |
| `practice.byAi.chatgpt.note` | …)을 쓰지 않는 대화는 임시 채팅이에요. 켜는 자리는 TODO(확인 필요) — ChatGPT 공식 도움말에서 확인해요. |
| `practice.byAi.claude.note` | …de에서 기억을 쓰지 않는 대화의 이름과 켜는 자리는 TODO(확인 필요) — Claude 공식 도움말에서 확인해요. 못 찾으면… |
| `practice.byAi.gemini.note` | …ni에서 기억을 쓰지 않는 대화의 이름과 켜는 자리는 TODO(확인 필요) — Gemini 공식 도움말에서 확인해요. 못 찾으면… |

</details>

<details><summary>10-3 전체 구조 잡기: 코드·사이트·DB·시크릿 키가 이어지는 길 — 2개 (<code>content/lessons/10/10-3.json</code>)</summary>

| 필드 | 앞뒤 글 |
| --- | --- |
| `sections[1].paragraphs[1].rows[1][3]` | … 요금제(Hobby)로 시작해요. 한도는 공식 요금표 TODO(확인 필요) |
| `sections[1].paragraphs[1].rows[2][3]` | 무료 요금제로 시작해요. 한도는 공식 요금표 TODO(확인 필요) |

</details>

<details><summary>10-4 가입하고 프로젝트 만들기: GitHub → Vercel → Neon — 9개 (<code>content/lessons/10/10-4.json</code>)</summary>

| 필드 | 앞뒤 글 |
| --- | --- |
| `sections[1].paragraphs[1].steps[1].ifStuck` | …에서 authentication이 든 항목을 찾아요. TODO(확인 필요): 메뉴 이름 |
| `sections[2].paragraphs[1].steps[0].ifStuck` | …지 않고 바로 가입 방법이 나오면 다음 단계로 가요. TODO(확인 필요): 가입 화면 순서 |
| `sections[2].paragraphs[1].steps[2].ifStuck` | …repositories로 이 저장소만 골라 저장해요. TODO(확인 필요): 링크 이름 |
| `sections[2].paragraphs[1].steps[4].ifStuck` | …amework Preset이 Next.js인지 봐요. TODO(확인 필요): 설정 메뉴 위치 |
| `sections[3].paragraphs[1].steps[0].ifStuck` | … Storage 또는 Marketplace를 찾아요. TODO(확인 필요): 메뉴 위치 |
| `sections[3].paragraphs[1].steps[2].ifStuck` | …시 봐요. 무료 한도는 Neon 공식 요금표를 봐요. TODO(확인 필요): 무료 요금제 이름·한도 |
| `sections[3].paragraphs[1].steps[3].ifStuck` | …베이스 화면의 Connect Project를 눌러요. TODO(확인 필요): 버튼 이름 |
| `sections[3].paragraphs[1].steps[4].ifStuck` | …어떤 이름들이 생기는지는 Neon 연동 안내를 봐요. TODO(확인 필요): 만들어지는 변수 이름 |
| `sections[3].paragraphs[1].steps[5].ifStuck` | …이스 화면에서 Neon이 든 버튼이나 링크를 찾아요. TODO(확인 필요): 버튼 이름 |

</details>

<details><summary>10-5 시크릿 키 연결하기: Vercel → 내 컴퓨터 → 다시 배포 — 2개 (<code>content/lessons/10/10-5.json</code>)</summary>

| 필드 | 앞뒤 글 |
| --- | --- |
| `sections[1].paragraphs[1].steps[4].ifStuck` | …connection string) 보는 법을 찾아요. TODO(확인 필요): 버튼 이름 |
| `sections[2].paragraphs[1].items[0]` | …set password) 예전 주소를 못 쓰게 해요. TODO(확인 필요): 메뉴 이름은 Neon 공식 안내를 봐요. |

</details>

<details><summary>10-7 배포하고 고치기: main 반영부터 다음 할 일 목록까지 — 3개 (<code>content/lessons/10/10-7.json</code>)</summary>

| 필드 | 앞뒤 글 |
| --- | --- |
| `sections[0].paragraphs[2].steps[1].ifStuck` | …roduction Branch)가 main인지 봐요. TODO(확인 필요): 메뉴 위치 |
| `sections[2].paragraphs[2].items[0]` | … 든 줄을 찾고, 그 줄과 위아래 몇 줄을 복사해요. TODO(확인 필요): 로그 화면의 메뉴 이름은 Vercel 공식 안내를 … |
| `sections[2].paragraphs[3].text` | … Deployments에서 그 배포의 ⋯ 메뉴를 봐요(TODO(확인 필요): 메뉴 이름). |

</details>


레슨 밖 파일:

<details><summary><code>content/providers.json</code> — 12개</summary>

| 필드 | 앞뒤 글 |
| --- | --- |
| `[0].plans[1].label` | Go TODO(확인 필요) |
| `[0].plans[3].desc` | 돈을 내고 쓰는 유료 요금제예요. TODO(확인 필요) |
| `[0].plans[4].label` | 회사·학교 요금제(Team·Enterprise 등) TODO(확인 필요) |
| `[0].plans[4].desc` | 회사나 학교에서 받아 쓰는 요금제예요. TODO(확인 필요) |
| `[1].plans[1].desc` | 돈을 내고 쓰는 유료 요금제예요. TODO(확인 필요) |
| `[1].plans[2].desc` | 돈을 내고 쓰는 유료 요금제예요. TODO(확인 필요) |
| `[1].plans[3].label` | 회사·학교 요금제(Team·Enterprise 등) TODO(확인 필요) |
| `[1].plans[3].desc` | 회사나 학교에서 받아 쓰는 요금제예요. TODO(확인 필요) |
| `[2].plans[1].label` | Google AI Pro TODO(확인 필요) |
| `[2].plans[1].desc` | 돈을 내고 쓰는 유료 요금제예요. TODO(확인 필요) |
| `[2].plans[2].label` | Google AI Ultra TODO(확인 필요) |
| `[2].plans[2].desc` | 돈을 내고 쓰는 유료 요금제예요. TODO(확인 필요) |

</details>
<!-- content-check:end -->
