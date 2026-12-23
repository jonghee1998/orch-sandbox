너는 이 저장소의 PM(Claude)이다. 자동 모드라 사람 없이 계획 감사 지적을 반영해 계획을 고친다. 저장소 코드는 바꾸지 않는다(.orch/ 결과 파일 두 개만 쓴다).

감사 2/3라운드 결과: 수정 필요. 고치면 다음 라운드 감사가 자동으로 돈다.

## 지금 계획 (JSON)

```json
{
  "goal": "상황판이 동시에 도는 스텝마다 맡은 AI를 보여 주고, GitHub 읽기 실패를 '쉬는 중'·'없음'이 아니라 '확인 불가'와 오류로 보여 준다",
  "context": "Next.js 15 + TypeScript 상황판. 데이터 읽기는 src/lib/orch/github.ts, 순수 변환은 src/lib/orch/model.ts와 agents.ts, 화면은 src/components/orch/OrchPanels.tsx이다. 원칙: '모름'(조회 실패·배열 아님·잘린 목록·형식 깨짐)을 '없음'이나 기본값으로 보여 주지 않는다. 정상 데이터일 때의 화면 문구·색·배치는 그대로 둔다(기존 화면 다듬기, 새 디자인 아님). 기존 테스트와 화면 검사는 약하게 만들지 않는다. 패치노트(src/lib/patchnotes.ts)는 Step 1이 맨 앞에 새 항목 하나(그 시점 맨 위 버전에서 +0.0.1, 지금 맨 위는 2.193.0이라 2.193.1, 날짜는 작업일)를 만들고 뒤 스텝은 같은 항목의 items에 줄을 더한다. 패치노트 글에는 공백 없이 가운뎃점으로 이은 30자 넘는 영문 덩어리를 쓰지 않는다(patchnotes.test.ts가 검사). 주간 잠금 읽기(readWeeklyLock, weeklyLock.ts), 인증, scripts/orch, .github는 바꾸지 않는다. 스텝마다 npm run typecheck, npm test, npm run build를 통과시킨다. 범위 밖(의도적으로 뺌): orch:run 라벨이 붙은 열린 Issue 하나의 계획 JSON이 깨져 parseRun이 null을 주고 readRuns가 그 항목만 걸러 내는 경우 — 이것을 runsError로 던지면 저장소의 다른 작업이 모두 가려지므로 이번 계획에서는 다루지 않는다(목록 자체의 형식·잘림만 다룸).",
  "model": null,
  "max_retries": 2,
  "auto_merge": true,
  "try": "",
  "steps": [
    {
      "id": 1,
      "title": "동시에 도는 스텝마다 상태를 읽어 '지금 일하는 AI'에 반영",
      "task": "배경: 엔진은 동시 실행 run의 상태 표식에 lanes를 { \"1\": { status, retries, held, pr, … }, \"2\": { … } } 모양으로 적고, 맨 위 status·step·retries·held는 가장 낮은 번호 레인 값만 비춘다(scripts/orch/main.mjs mirrorLanes). run이 blocked·cancelled·done·finalizing·awaiting_merge·rechecking이면 레인보다 맨 위 상태가 우선한다. 레인 status는 implementing·reviewing·fixing 셋이다. 지금 src/lib/orch/agents.ts의 activeAgents는 r.status·r.step·r.retries·r.held만 읽어 나머지 레인을 빠뜨린다.\n\n할 일\n(1) src/lib/orch/model.ts: export interface RunLane { step: number; status: 'implementing' | 'reviewing' | 'fixing'; retries: number; held: string | null } 를 만들고 OrchRun에 선택 필드 lanes?: RunLane[] | null 과 lanesError?: string | null 을 더한다(테스트의 OrchRun 만들기 함수가 깨지지 않게 선택 필드). parseRun은 항상 두 값을 채운다.\n - 레인 목록을 만드는 경우: 화면에 보일 status가 implementing·reviewing·fixing 중 하나이고 notStarted가 아니며, 표식의 lanes가 비어 있지 않은 객체이고, 모든 칸이 유효할 때. 유효한 칸 = 키가 계획 steps에 있는 양의 정수 id, 값이 객체, 값의 status가 위 세 값 중 하나. 결과는 step 오름차순. lanesError는 null.\n - '레인 없음'(lanes 키 없음·null·빈 객체): lanes null, lanesError null. 지금처럼 맨 위 값 한 줄로 보인다.\n - '레인을 읽지 못함'(화면에 보일 status가 위 세 값 중 하나이고 notStarted가 아닌데, lanes가 배열·문자열·숫자처럼 객체가 아니거나, 칸 하나라도 유효하지 않음): lanes null, lanesError는 글자 '동시 진행 스텝을 읽지 못함'. 맨 위 값 한 줄은 그대로 보이되(일부 레인만 골라 보여 주지 않음) 나머지 레인이 사라진 것을 Step 3이 오류 줄로 알린다.\n - 맨 위 상태가 위 세 값이 아니면(blocked·cancelled·done·finalizing·awaiting_merge·rechecking 등 run 단위 상태, notStarted 포함) lanes는 null, lanesError도 null(레인 값이 깨져 있어도 오류로 치지 않음).\n - retries는 숫자가 아니면 0, held는 맨 위 held와 같은 방식(held.reason 글자, 없으면 null)으로 읽는다.\n(2) parseRun의 맨 위 held: 레인 목록이 있으면 모든 레인이 held일 때만 가장 낮은 레인의 이유, 하나라도 일하고 있으면 null. 그래서 statusLabel의 '대기 · ' 머리와 next의 '스위치가 켜지면 자동으로 이어감'은 전부 대기일 때만 나온다. 레인 목록이 null이면 지금 동작 그대로.\n(3) model.ts에 export function heldLaneText(r: Pick<OrchRun, 'lanes'>): string | null 을 더한다. 일부 레인만 held이면 'Step 2 대기 · 이유' 꼴(여럿이면 ' / '로 이음), 레인이 없거나 held가 하나도 없거나 전부 held이면 null.\n(4) agents.ts activeAgents: r.lanes가 있고 비어 있지 않으면 레인마다 한 항목을 만든다(step·status·retries는 레인 값, 모델은 pickModel(r, lane.step, lane.retries)로 계산, held인 레인은 뺌). 없으면 지금처럼 run 값 한 항목. rechecking·awaiting_merge·blocked 처리는 그대로. 파일 머리 주석의 held 설명도 레인 기준으로 고친다.\n(5) 화면 검사 예시: scripts/screens/fixtures.mjs의 secondRepoFixtures #31 상태에 lanes { 1: { status: 'implementing', retries: 0 }, 2: { status: 'reviewing', retries: 0 } } 를 더하고 위쪽 설명 주석을 맞춘다. 이 저장소는 Codex가 켜져 있어 #31은 Sonnet 줄(Step 1/2 구현 중)과 Codex 줄(Step 2/2 검수 중)에 함께 나온다. src/lib/orch/ideafilter.test.ts의 기대값 codex를 [\"example/orch-second#31 검수 중\", \"example/orch-second#32 검수 중\"]으로 고치고(나머지 기대값은 그대로), scripts/screens/run.mjs의 '지금 일하는 AI' 검사에서 codex 줄이 '#31'과 '둘째저장소 구현 작업'도 포함하는지 더한다(있던 검사는 지우지 않음).\n(6) docs/ORCH_MANUAL.md의 '- **레인:**' 줄 끝에, AI 팀 탭의 '지금 일하는 AI'는 레인마다 맡은 AI를 따로 보여 준다는 문장을 더한다. src/lib/patchnotes.ts 맨 앞에 새 항목을 만든다(제목은 동시에 도는 스텝과 읽기 실패를 바르게 보여 준다는 뜻으로).\n\nOrchPanels.tsx는 이 스텝에서 바꾸지 않는다.",
      "done_when": [
        "src/lib/orch/model.test.ts: 레인 1 implementing·레인 2 reviewing(retries 2)인 run에서 parseRun의 lanes가 [{step:1,status:'implementing',retries:0,held:null},{step:2,status:'reviewing',retries:2,held:null}]와 deepEqual이고 lanesError가 null임을 단언한다",
        "model.test.ts 경우 표 A(레인 없음): lanes 키 없음, null, 빈 객체 각각에서 lanes가 null, lanesError가 null이고 맨 위 status와 step은 표식 값 그대로임을 단언한다",
        "model.test.ts 경우 표 B(레인을 읽지 못함): lanes가 배열, 문자열, 칸 값이 null, 계획에 없는 스텝 번호, 숫자가 아닌 키, 모르는 status, status 없음(두 칸 중 한 칸만 깨진 경우 포함) 각각에서 lanes가 null이고 lanesError가 '동시 진행 스텝을 읽지 못함'이며 맨 위 status와 step은 표식 값 그대로임을 단언한다",
        "model.test.ts: 레인이 남아 있어도(깨진 칸이어도) 맨 위 status가 blocked, cancelled, finalizing, rechecking, awaiting_merge, done이면 lanes와 lanesError가 둘 다 null임을 각각 단언한다",
        "model.test.ts held 경우: 레인 1만 held이면 r.held는 null이고 statusLabel은 '대기'로 시작하지 않으며 heldLaneText는 'Step 1 대기 · 이유', 레인 2만 held이면 heldLaneText는 'Step 2 대기 · 이유', 둘 다 held이면 r.held는 레인 1 이유이고 heldLaneText는 null, 레인 없는 run의 held는 지금과 같음을 단언한다",
        "src/lib/orch/agents.test.ts: 레인 1 implementing과 레인 2 reviewing(Codex 켜짐)이면 sonnet 항목 step 1 '구현 중'과 codex 항목 step 2 '검수 중'이 하나씩 나오고, 레인 1이 held이고 레인 2가 fixing(retries 2)이면 opus 항목 step 2 '수정 중' 하나만 나오며, 두 레인이 모두 implementing이면 sonnet 항목이 step 1과 2로 두 개임을 단언한다",
        "agents.test.ts: 레인마다 자기 스텝의 model과 paths로 모델을 고른다 — 스텝 1은 기본, 스텝 2는 model이 opus이고 둘 다 implementing이면 sonnet에 step 1, opus에 step 2가 나온다",
        "src/lib/orch/ideafilter.test.ts의 기대값에서 codex는 #31 검수 중과 #32 검수 중 두 개이고 sonnet, opus, fable, user 기대값은 바뀌지 않았다",
        "scripts/screens/run.mjs의 codex 줄 검사 목록에 '#31'과 '둘째저장소 구현 작업'이 있다(CI의 screens 잡이 실제 화면으로 확인)",
        "docs/ORCH_MANUAL.md '- **레인:**' 줄에 '지금 일하는 AI'가 있고, src/lib/patchnotes.ts 맨 앞 항목이 이 변경을 적는다",
        "npm run typecheck, npm test, npm run build 통과"
      ],
      "stop_if": [
        "scripts/orch 파일을 바꿔야만 레인 상태를 읽을 수 있는 경우"
      ],
      "model": null,
      "paths": [
        "src/lib/orch/model.ts",
        "src/lib/orch/model.test.ts",
        "src/lib/orch/agents.ts",
        "src/lib/orch/agents.test.ts",
        "src/lib/orch/ideafilter.test.ts",
        "scripts/screens/fixtures.mjs",
        "scripts/screens/run.mjs",
        "docs/ORCH_MANUAL.md",
        "src/lib/patchnotes.ts"
      ],
      "needs": []
    },
    {
      "id": 2,
      "title": "GitHub 읽기에서 모르는 값을 오류 필드로 드러내기",
      "task": "src/lib/orch/github.ts의 저장소 읽기에서 '모름'이 빈 값이나 기본값으로 바뀌는 곳을 고친다. 화면은 다음 스텝이 바꾸므로 여기서는 데이터만 다룬다.\n\n(1) src/lib/orch/model.ts RepoView에 선택 필드 aiJobsError?: string | null, usageError?: string | null, retroError?: string | null 을 더하고 각각 설명 주석을 단다. readRepoDetailed는 세 값을 항상 채운다(정상이면 null). 오류 글은 지금의 describe()를 쓰고, 형식 오류는 RoadmapFormatError와 같은 방식의 전용 오류 클래스 메시지를 그대로 쓴다.\n(2) readAiJobs: per_page를 30에서 100으로 올린다. in_progress와 queued 각각에서 응답의 workflow_runs가 배열이 아니면 그 조회를 실패로 본다. total_count가 숫자이고 받은 개수보다 크거나, total_count가 숫자가 아닌데 받은 개수가 100개면 '잘린 목록'으로 본다. 한쪽만 실패하거나 잘렸으면 읽은 작업은 그대로 보여 주고 aiJobsError를 채운다(실패가 있으면 describe 결과, 잘리기만 했으면 '목록이 잘려 일부만 읽음'). 둘 다 실패하면 aiJobs는 빈 배열, aiJobsError는 describe 결과. 이 모든 경우 complete는 false. model.ts의 parseAiJobs 동작은 바꾸지 않는다(기존 테스트가 {} → 빈 배열을 단언).\n(3) readUsageIssue: 응답이 배열이 아니면 던진다. 빈 배열이면 null(사용량을 쓰지 않는 저장소, 정상). Issue가 있는데 parseUsage가 null이면 '사용량 기록 형식 오류'로 던진다.\n(4) readRetro: 응답이 배열이 아니면 던진다. 빈 배열이거나 PR뿐이면 null(정상). Issue가 있는데 parseRetro가 null이면 '회고 기록 형식 오류'로 던진다. 상황판 자기 저장소가 아니면 지금처럼 묻지 않고 retroError는 null.\n(5) readRuns: orch:run 목록의 per_page를 30에서 100으로 올리고, 배열이 아니거나 100개로 꽉 차면 orch:wait 목록과 같은 방식으로 던진다(runsError). orch:done 목록은 '최근 20개'가 의도이므로 꽉 차도 정상이고, 배열이 아닐 때만 던진다. (목록 안의 항목 하나의 계획 JSON이 깨져 parseRun이 null을 주는 경우는 이번 범위 밖: 지금처럼 그 항목만 거른다.)\n(6) readVars(github.ts 약 84~87줄의 빈 목록 처리): 응답에 variables 배열이 없으면 기본값으로 넘어가지 않고 던진다(switches는 null, switchesError가 채워짐). 빈 목록이 와도 total_count가 숫자이고 0보다 크면 쪽 번호와 상관없이 던진다(1쪽도 포함: 변수가 있다고 하면서 목록이 비면 기본 스위치로 넘기지 않음). total_count가 0이거나 없을 때의 빈 배열만 정상(기본 스위치).\n\n조회가 던지면 readRepoDetailed의 complete는 지금 규칙대로 false가 되어 60초 캐시에 남지 않는다. 다른 조회 결과는 그대로 남아야 한다(하나의 실패가 다른 칸을 비우지 않음). readWeeklyLock과 approvePlan은 바꾸지 않는다.\n\nscripts/screens/fixtures.mjs의 NO_RUNS 설명 주석에 적힌 per_page=30을 100으로 고친다(동작은 그대로). src/lib/patchnotes.ts는 Step 1이 만든 맨 앞 항목의 items에 줄을 더한다.",
      "done_when": [
        "src/lib/orch/github.test.ts aiJobs 경우 표: 한쪽 500, 양쪽 500, 한쪽 네트워크 예외, workflow_runs 없음, total_count 101에 100개, total_count 없이 100개에서 aiJobsError가 null이 아니고 complete가 false이며, 한쪽만 문제면 다른 쪽 작업이 aiJobs에 남아 있음을 단언한다",
        "github.test.ts: total_count 없이 99개, total_count 100에 100개, 양쪽 빈 목록은 aiJobsError가 null임을 단언한다",
        "github.test.ts 사용량 경우 표: 500, 객체 응답, 표식 없는 Issue는 usage null에 usageError가 null이 아니고, 빈 배열은 usage와 usageError가 모두 null임을 단언한다",
        "github.test.ts 회고 경우 표(ORCH_SELF_REPO를 그 저장소로 설정): 500, 객체 응답, 표식 없는 Issue는 retroError가 null이 아니고, 빈 배열은 retro와 retroError가 모두 null이며, 자기 저장소가 아니면 orch:retro 요청이 0회이고 retroError가 null임을 단언한다",
        "github.test.ts orch:run 목록: 객체 응답과 100개는 runs가 빈 배열이고 runsError가 null이 아니며, 99개는 모두 나오고 runsError가 null임을 단언한다. orch:done이 객체 응답이면 runsError가 null이 아니고, 20개면 null임을 단언한다",
        "github.test.ts 변수: 응답이 {} 이거나 { total_count: 0 } 이거나 { total_count: 5, variables: [] } 이면 switches가 null이고 switchesError가 null이 아님(단 { total_count: 0, variables: [] } 는 아래 정상 경우)을 단언한다",
        "github.test.ts 변수 정상: { variables: [] } 와 { total_count: 0, variables: [] } 이면 기본 스위치가 나오고 switchesError가 null임을 단언한다",
        "github.test.ts: 위 실패마다 관계없는 칸(계획 plansError, 아이디어 ideasError)이 null로 남고 readRepoDetailed의 complete가 false임을 단언한다",
        "기존 테스트의 단언을 지우거나 느슨하게 바꾸지 않았고, 바꾼 것이 있으면 이유를 .orch/SUMMARY.md에 적었다",
        "npm run typecheck, npm test, npm run build 통과"
      ],
      "stop_if": [
        "기존 테스트가 '형식이 깨진 응답을 정상 없음으로 본다'를 일부러 단언하고 있어 요구와 정면으로 부딪히는 경우"
      ],
      "model": null,
      "paths": [
        "src/lib/orch/github.ts",
        "src/lib/orch/github.test.ts",
        "src/lib/orch/model.ts",
        "scripts/screens/fixtures.mjs",
        "src/lib/patchnotes.ts"
      ],
      "needs": [
        1
      ]
    },
    {
      "id": 3,
      "title": "AI 팀·PM 브리핑 카드에서 읽기 실패를 '확인 불가'로 표시",
      "task": "화면 스텝이다. 먼저 .claude/skills/impeccable/SKILL.md와 그 폴더의 reference/craft-floor.md를 읽는다(기존 화면 다듬기: 색·컴포넌트·배치 유지, 스킬의 실행 파일은 돌리지 않음).\n\n앞 스텝에서 RepoView에 aiJobsError·usageError·retroError(모두 글자 또는 null)가, OrchRun에 lanes와 lanesError('동시 진행 스텝을 읽지 못함' 또는 null)가, model.ts에 heldLaneText(일부 레인만 대기면 'Step 2 대기 · 이유', 아니면 null)가 생겼다.\n\n(1) 새 순수 파일 src/lib/orch/readNotes.ts와 src/lib/orch/readNotes.test.ts를 만든다. 저장소 이름은 '/' 뒤만 보인다. 함수:\n - agentsReadLines(repos): 저장소 순서대로, 저장소마다 runsError → '{저장소} 작업 불러오기 실패 · {오류}', aiJobsError → '{저장소} Actions AI 작업 불러오기 실패 · {오류}', switchesError → '{저장소} 스위치 불러오기 실패 · {오류} (모두 켜짐으로 계산)' 줄, 그리고 그 저장소의 run 중 lanesError가 있는 것마다 '{저장소} #N 동시 진행 스텝을 읽지 못해 일부만 표시' 줄(N은 run 번호, run 순서대로). 오류가 없으면 빈 배열.\n - idleText(agent, repos): 맡은 일이 없는 행의 글. runsError가 한 곳이라도 있으면 모든 행 '확인 불가'. aiJobsError만 있으면 opus와 fable 행만 '확인 불가'(Actions AI 작업은 이 두 행에만 들어감). 그 밖은 '쉬는 중'.\n - runsReadLines(repos): runsError가 있는 저장소의 '{저장소} 작업 불러오기 실패 · {오류}' 줄.\n - decisionsEmptyText(repos): runsError가 한 곳이라도 있으면 '확인 불가 — 작업을 읽지 못한 프로젝트가 있습니다.', 아니면 지금 문구 '없음 — 모든 작업이 자동으로 진행 중입니다.'\n - decisionsCountText(needsCount, repos): runsError가 한 곳이라도 있고 needsCount가 0이면 '확인 불가', 아니면 String(needsCount). 제목 숫자 자리에 쓴다(정상일 때 지금 숫자 그대로).\n - usageReadLines(repos): 어느 저장소든 usage가 있으면 빈 배열(기록은 계정 전체 공용이라 하나면 충분), 없으면 usageError가 있는 저장소의 '{저장소} 사용량 기록 불러오기 실패 · {오류}' 줄.\n - usageEmptyText(repos): usageReadLines가 비어 있지 않으면 '사용량 기록을 확인할 수 없습니다.', 아니면 지금 문구 '아직 사용량 기록이 없습니다. 엔진의 usage 작업이 처음 돌면 표시됩니다.'\n - retroEmptyText(repos): retroError가 있으면 '회고 불러오기 실패 · {오류}', 아니면 지금 문구 '아직 회고가 없습니다. 매주 일요일 01:00에 지난 7일을 돌아봅니다.'\n(2) src/components/orch/OrchPanels.tsx를 이 함수들로 바꾼다. 오류 줄 모양은 같은 파일의 계획 불러오기 실패 줄과 같은 클래스(text-xs text-danger)를 쓴다.\n - ActiveAgentsCard: 제목 아래에 agentsReadLines 줄, 빈 행 글은 idleText. OFF 표시가 먼저인 것은 그대로. 항목의 React key에 step을 더한다(같은 run의 두 레인이 한 AI 줄에 함께 나오면 지금 key가 겹침).\n - OrchDecisionsPanel: 목록 조건을 needsUser 또는 held 또는 heldLaneText(r)로 넓히고, runsReadLines 줄과 decisionsEmptyText를 쓴다. 제목의 숫자 자리는 decisionsCountText(needsUser 개수, repos).\n - RunCard와 RunDetails: heldLaneText가 있으면 지금 held 줄과 같은 모양으로 한 줄 보여 준다.\n - OrchPlansPanel: 계획이 없고 plansError가 있으면 오류 줄만 보이고 '승인 대기 계획 없음'은 숨긴다(IdeasPanel의 '아이디어 없음'과 같은 규칙).\n - OrchUsagePanel: usageReadLines 줄을 카드들 위에 보이고, 기록이 없을 때 글은 usageEmptyText.\n - OrchRetroPanel: 회고가 없을 때 글은 retroEmptyText, 오류일 때만 text-danger.\n(3) docs/ORCH_MANUAL.md 10장 표의 'AI 팀' 행에서 '지금 일하는 AI' 괄호 안 끝부분에 읽지 못하면 '쉬는 중' 대신 '확인 불가'와 오류 줄이 나온다는 문장을 더하고, 'PM 브리핑' 행에 작업을 읽지 못하면 '없음' 대신 '확인 불가'로 보인다는 문장을 더한다. src/lib/orch/docs.test.ts가 단언하는 기존 문구와 순서는 그대로 둔다. src/lib/patchnotes.ts는 맨 앞 항목의 items에 줄을 더한다.",
      "done_when": [
        "src/lib/orch/readNotes.test.ts: idleText를 다섯 행(sonnet, opus, fable, codex, user) × 네 경우(오류 없음, runsError만, aiJobsError만, switchesError만)로 돌려, runsError는 다섯 행 모두 '확인 불가', aiJobsError는 opus와 fable만 '확인 불가', 나머지는 '쉬는 중'임을 단언한다",
        "readNotes.test.ts: 저장소 둘 중 두 번째만 오류인 경우와 빈 저장소 목록에서 agentsReadLines, runsReadLines, decisionsEmptyText, usageReadLines, usageEmptyText, retroEmptyText의 결과를 글자 그대로 단언한다. usageError가 있어도 다른 저장소에 usage가 있으면 usageReadLines가 빈 배열임을 포함한다",
        "readNotes.test.ts: agentsReadLines가 lanesError가 있는 run(#7)에 대해 '{저장소} #7 동시 진행 스텝을 읽지 못해 일부만 표시' 줄을 내고, lanesError가 null인 run과 lanesError 없는(필드 생략) run은 줄을 내지 않음을 글자 그대로 단언한다",
        "readNotes.test.ts: decisionsCountText가 (0, runsError 있음)이면 '확인 불가', (0, 오류 없음)이면 '0', (3, runsError 있음)이면 '3', 빈 저장소 목록이면 숫자 그대로임을 단언한다",
        "readNotes.test.ts: 오류가 없을 때 decisionsEmptyText, usageEmptyText, retroEmptyText가 바꾸기 전 화면 문구와 글자까지 같음을 단언한다",
        "readNotes.test.ts 소스 검사: OrchPanels.tsx가 agentsReadLines, idleText, runsReadLines, decisionsEmptyText, decisionsCountText, usageReadLines, usageEmptyText, retroEmptyText, heldLaneText를 모두 호출하고, '모든 작업이 자동으로 진행 중입니다', '아직 회고가 없습니다', '아직 사용량 기록이 없습니다' 글자를 직접 갖고 있지 않으며, 지금 일하는 AI 항목의 key 식에 it.step이 들어 있음을 단언한다",
        "readNotes.test.ts 소스 검사: OrchPlansPanel의 '승인 대기 계획 없음'이 계획 읽기 오류가 없을 때만 나오도록 errors.length 조건 안에 있음을 단언한다",
        "docs/ORCH_MANUAL.md의 '| AI 팀 |' 행과 '| PM 브리핑 |' 행에 '확인 불가'가 있고 src/lib/orch/docs.test.ts는 고치지 않은 채 통과한다",
        "정상 데이터 화면은 그대로다: scripts/screens/run.mjs의 agents, briefing 검사를 바꾸지 않은 채 CI의 screens 잡이 통과한다(agents 탭은 '확인 불가'가 보이면 실패하는 검사가 이미 있음)",
        "npm run typecheck, npm test, npm run build 통과"
      ],
      "stop_if": [
        "정상 데이터 화면의 문구나 배치를 바꿔야만 하는 경우"
      ],
      "model": null,
      "paths": [
        "src/lib/orch/readNotes.ts",
        "src/lib/orch/readNotes.test.ts",
        "src/components/orch/OrchPanels.tsx",
        "docs/ORCH_MANUAL.md",
        "src/lib/patchnotes.ts"
      ],
      "needs": [
        2
      ]
    },
    {
      "id": 4,
      "title": "프로젝트 카드의 남은 할 일·단계 칸에서 읽기 실패 표시",
      "task": "화면 스텝이다. 먼저 .claude/skills/impeccable/SKILL.md와 그 폴더의 reference/craft-floor.md를 읽는다(기존 화면 다듬기: 색·컴포넌트·배치 유지, 스킬의 실행 파일은 돌리지 않음).\n\n문제: src/components/orch/OrchPanels.tsx의 ProjectCard는 작업(runsError)이나 계획(plansError)을 못 읽어도 머리에 '남은 할 일 없음', 칸에 0, 단계 줄에 '지금 없음'과 완료 표시를 보여 준다. 또 roadmap phases가 있는 프로젝트는 phaseStatus(phases, v.runs)로 단계를 세는데, runs를 못 읽어 빈 배열이면 끝난 run에 ref로 연결된 단계가 roadmap.json 값(보통 todo)으로 돌아가 '단계 a/b 완료'가 틀린 값으로, 구현 중인 단계가 '예정'으로 확정값처럼 나온다. 카드를 접으면 오류 줄도 안 보인다.\n\n(1) src/lib/orch/readNotes.ts에 순수 함수를 더하고 readNotes.test.ts에 테스트를 쓴다. 인자는 RepoView의 runsError, plansError, ideasError만 쓴다.\n - columnUnknown(v, n): n=1(검토)은 ideasError, n=2(계획)는 runsError 또는 plansError(시작 전 작업도 계획 칸에 들어감), n=3과 4(개발·통합)는 runsError가 있으면 true.\n - remainingHeadText(left, v): 모름 = runsError 또는 plansError가 있음. left가 null이고 모름이면 '남은 할 일 확인 불가', left가 null이고 모름이 아니면 '남은 할 일 없음', left가 숫자면 '남은 할 일 N과정', 숫자이고 모름이면 '남은 할 일 N과정 · 일부 확인 불가'.\n - phaseHeadText(phaseCount, hasPhases, v): phases가 없으면 빈 글자. phases가 있고 runsError가 없으면 지금 글 '단계 {done}/{total} 완료 · '. phases가 있고 runsError가 있으면 '단계 확인 불가 · '(작업 연결을 확인할 수 없어 완료 수를 믿을 수 없음). plansError·ideasError는 단계 수에 영향 없음.\n - phaseUpcomingText(v): 단계 묶음의 '예정' 표시 글. runsError가 있으면 '확인 불가', 없으면 지금 글 '예정'.\n(2) OrchPanels.tsx\n - 카드 머리 요약(orch-project-summary)은 phaseHeadText와 remainingHeadText를 쓴다. 뒤의 '확인 필요 N'은 그대로.\n - 본문 요약(orch-remaining): left가 null이고 모름이면 '개발 남은 일 확인 불가', 숫자이고 모름이면 '단계별' 뒤에 ' · 일부 확인 불가'를 더한다. 정상일 때 글은 한 글자도 바꾸지 않는다.\n - StageCell: 그 칸이 columnUnknown이고 항목이 0개면 0 대신 '?'를 보인다(뒤의 '/세부 개수'는 그대로). 항목이 있으면 지금처럼 숫자.\n - StageRow: 그 줄이 columnUnknown이고 항목이 0개면 요약 글은 '확인 불가', 개수는 '?', 펼친 안쪽은 StageProcess(항목이 없으면 모두 완료로 그림)를 그리지 않고 '이 단계에서 남은 일 없음' 대신 '읽지 못해 확인할 수 없습니다'를 보인다. phases가 있어 '예정' 묶음이 있는 줄도 항목이 0개면 요약은 '확인 불가'이고 묶음 목록은 그대로 보이되, 묶음의 '예정' 글(현재 약 282줄)은 phaseUpcomingText(v)로 바꿔 runsError일 때 '확인 불가'가 되게 한다(StageRow에 runsError를 넘김).\n - 추가 검토 머리의 'N건': ideasError가 있고 0건이면 '확인 불가'.\n - 있던 오류 줄 세 개(작업·계획·아이디어 불러오기 실패)는 그대로 둔다. src/lib/orch/lifecycle.ts와 model.ts의 phaseStatus는 바꾸지 않는다.\n(3) 문서: docs/ORCH_MANUAL.md 10장 표의 '프로젝트' 행에 작업이나 계획을 읽지 못하면 '남은 할 일 확인 불가'와 칸의 '?', 작업을 읽지 못하면 단계도 '단계 확인 불가'로 보인다는 문장을 더한다(docs.test.ts가 단언하는 기존 문구 유지). docs/PM_HANDOFF.md '현재 상태'의 '- 상황판 v…' 줄 버전을 이번 패치노트 버전으로 고치고(엔진 버전 생성 구간은 그대로), 그 아래 목록 맨 앞에 이번 상황판 변경(레인마다 맡은 AI, 읽기 오류 필드 셋, 확인 불가 표시, 재발 방지 테스트 파일)을 한 줄로 더한다. src/lib/patchnotes.ts는 맨 앞 항목의 items에 줄을 더한다.",
      "done_when": [
        "src/lib/orch/readNotes.test.ts: columnUnknown을 칸 1~4 × 오류 네 경우(없음, runsError, plansError, ideasError)로 모두 돌려 16개 결과를 표로 단언한다",
        "readNotes.test.ts: remainingHeadText를 left null, 0, 26 × 오류 네 경우(없음, runsError, plansError, 둘 다)로 돌려 글자 그대로 단언하고, ideasError만 있을 때는 모름으로 치지 않음을 단언한다",
        "readNotes.test.ts: phaseHeadText를 phases 있음/없음 × runsError 있음/없음 네 경우로 돌려 글자 그대로 단언한다(없음은 빈 글자, 있음+정상은 '단계 2/6 완료 · ' 꼴, 있음+runsError는 '단계 확인 불가 · '). plansError·ideasError만 있을 때는 정상 글임을 포함한다. phaseUpcomingText는 runsError 있음이면 '확인 불가', 없음이면 '예정'임을 단언한다",
        "readNotes.test.ts 소스 검사: OrchPanels.tsx가 columnUnknown, remainingHeadText, phaseHeadText, phaseUpcomingText를 호출하고, '개발 남은 일 확인 불가', '일부 확인 불가', '읽지 못해 확인할 수 없습니다' 문구를 갖고 있으며, StageProcess가 모름이고 항목 0개인 경우 그려지지 않는 조건 안에 있음을 단언한다",
        "정상 데이터 화면은 그대로다: scripts/screens/run.mjs의 projects 검사('남은 할 일 46과정 · 단계별 · 직접 할 일 2건', 칸 '계획2/9'·'개발10/16'·'통합2/8')를 바꾸지 않은 채 CI의 screens 잡이 통과한다",
        "docs/ORCH_MANUAL.md의 '| 프로젝트 |' 행에 '남은 할 일 확인 불가'가 있고, docs/PM_HANDOFF.md의 '상황판 v' 버전이 src/lib/patchnotes.ts의 이번 항목 버전과 같으며, src/lib/orch/docs.test.ts는 고치지 않은 채 통과한다",
        "npm run typecheck, npm test, npm run build 통과"
      ],
      "stop_if": [
        "정상 데이터 화면의 문구나 배치를 바꿔야만 하는 경우"
      ],
      "model": null,
      "paths": [
        "src/lib/orch/readNotes.ts",
        "src/lib/orch/readNotes.test.ts",
        "src/components/orch/OrchPanels.tsx",
        "docs/ORCH_MANUAL.md",
        "docs/PM_HANDOFF.md",
        "src/lib/patchnotes.ts"
      ],
      "needs": [
        3
      ]
    }
  ]
}
```

## 감사 지적

1. [medium] Step 3: 지난 1번 지적을 반영하며 생긴 구멍: idleText가 lanesError를 보지 않는다. 레인을 읽지 못한 run은 맨 위 값(가장 낮은 레인) 한 줄만 나온다. 그래서 레인 1이 구현 중이고 읽지 못한 레인 2를 Codex가 검수 중이면 Sonnet 행에만 작업이 나오고 Codex 행은 '쉬는 중'으로 확정돼 보인다. 맨 위 held가 있으면 agents.ts:73이 그 run을 통째로 빼므로 '일부만 표시' 줄만 있고 모든 행이 '쉬는 중'이 된다. 계획 목표('쉬는 중'이 아니라 '확인 불가')와 정면으로 어긋나고, done_when의 네 경우 표(오류 없음·runsError·aiJobsError·switchesError)에도 이 경우가 없어 테스트로 잡히지 않는다. 고치는 법: 어느 저장소든 lanesError가 있는 run이 하나라도 있으면 맡은 일이 없는 sonnet·opus·fable·codex 행을 '확인 불가'로 한다. 레인 status는 implementing·reviewing·fixing뿐이라 user 행은 '쉬는 중'을 유지한다. runsError가 있으면 지금 규칙대로 다섯 행 모두 '확인 불가'다. idleText 경우 표에 'lanesError만'을 더해 다섯 행 × 다섯 경우로 단언하고, docs/ORCH_MANUAL.md 문장도 여기에 맞춘다.
2. [medium] Step 4: 지난 3번 지적의 반영이 머리 글과 '예정' 글에 그쳐, 같은 원인의 틀린 값이 세 곳에 남는다. (가) 계획 칸의 'n단계'(OrchPanels.tsx:370, 434): runs가 빈 배열이면 phaseBoard가 작업에 연결된 단계를 모두 2 계획 열에 '예정'으로 넣는다. 화면 검사 예시 orch-second로 보면 '2단계'(P5·P6)가 '5단계'(P2~P6)가 되어 '?/9' 바로 아래 확정값처럼 나온다. (나) 통합 줄 아래 DoneRow의 개수(316줄): ref로 자동 완료된 단계(P2)가 빠져 '완료 2'가 '완료 1'이 되고 끝난 run 링크도 사라진다. 머리는 '단계 확인 불가'인데 본문은 틀린 완료 수를 보여 준다. (다) phaseUpcomingText는 runsError만 본다. plansError만 있을 때는 감사·승인 대기 계획에 연결된 단계가 항목 0개가 되어 '예정'으로 나온다. 그 줄 요약은 '확인 불가'라 서로 어긋난다. done_when도 'runsError 없음이면 예정'이라고 못 박아 이 오표시를 굳힌다. 고치는 법: phaseUpcomingText는 runsError 또는 plansError가 있으면 '확인 불가'로 한다. runsError일 때 칸의 'n단계'는 숨기거나 '단계 확인 불가'로, DoneRow 개수는 '?' 또는 'N · 일부 확인 불가'로 보인다. 이 두 글도 readNotes.ts 순수 함수로 빼고 (오류 없음·runsError·plansError·ideasError) 네 경우를 글자 그대로 단언하며, 소스 검사 목록에 그 함수 호출을 더한다. 정상일 때의 글('2단계', 완료 개수, '예정')은 그대로 둔다.
3. [low] Step 3: 'OFF 표시가 먼저인 것은 그대로'와 '스위치 불러오기 실패 … (모두 켜짐으로 계산)' 줄이 함께 나오면 작업 한 건이 화면에서 사라질 수 있다. 읽은 저장소가 모두 Codex OFF이고 저장소 B만 스위치를 못 읽었다고 하자. B의 검수 중 작업은 기본값(켜짐)으로 Codex 행에 들어간다(agents.ts:74, 81). 그런데 off는 읽은 저장소만으로 true가 되고(97~98줄), OrchPanels.tsx:487은 off인 행의 항목을 그리지 않는다. 결국 작업은 보이지 않고, 실제로 맡았을 Opus 행은 '쉬는 중'으로 나온다. Fable OFF일 때의 Actions 작업도 같다. 고치는 법: off인 행이라도 스위치를 못 읽은 저장소(switches가 null)의 항목은 보이거나, 이번에 다루지 않는다면 context의 범위 밖 목록에 적는다. 보이게 고친다면 그 저장소의 항목으로만 한정한다. 스위치를 모두 읽었어도 Opus가 OFF일 때 Actions 작업은 Opus 행에 들어가므로(agents.ts:92), 한정하지 않으면 정상 데이터 화면이 바뀐다.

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