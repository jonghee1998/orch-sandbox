# [plan] 진행 단계 2: 레슨 형식·용어사전 형식과 1~3모듈 초안

레슨·용어를 저장소 파일(JSON)로 정하고, 형식 검사 테스트를 둔 뒤 1~3모듈 레슨 초안을 씁니다. 화면은 만들지 않습니다(진행 단계 3·4). 내용 기준은 `docs/PROJECT_PLAN.md`, 작성 규칙은 `CLAUDE.md` '이 저장소 추가 규칙'입니다.

```json
{
  "goal": "레슨·용어사전 파일 형식과 검사기를 만들고 1~3모듈 레슨 초안을 쓴다",
  "phase": "2",
  "model": "opus",
  "context": "레슨·퀴즈는 docs/CONTENT_GUIDE.md를 반드시 따른다(정의 암기 퀴즈 금지, 상황 판단·오해 잡기·적용, 그럴듯한 오답, 해설에 오답 이유). Next.js 15 + TypeScript, 레슨은 파일(이 계획은 DB를 다루지 않음), 의존성 추가는 @phosphor-icons/core만(검사기는 순수 TypeScript). 테스트는 node --experimental-strip-types --test tests/*.test.mjs 로 돌며 .ts를 직접 import한다. 독자는 코딩·컴퓨터를 거의 모르는 성인 초보(ChatGPT로 숙제 정도만 해 봄). 문장은 짧게, 전문용어는 처음 나올 때 일상 비유로 풀고 용어사전에 넣는다. 게임 테마 금지. 지원 AI는 chatgpt·claude·gemini·none(안 써봄) 네 가지이며, AI마다 다른 내용(버튼 위치·메뉴·기능 이름·요금제)은 AI별 블록에만 쓰고, 확실하지 않은 최신 UI 정보는 지어내지 말고 문자열 'TODO(확인 필요)'를 넣는다. 유료 AI API 호출 코드 금지. 실명·연락처·키 금지. docs/impact-map.json 규칙상 content/curriculum.* 또는 lib/curriculum*.ts를 바꾸면 docs/PROJECT_PLAN.md와 docs/architecture.json도 같은 스텝에서 맞춘다(모듈 목록이 같아야 함). .github/·scripts/orch/는 수정하지 않는다.",
  "max_retries": 3,
  "auto_merge": true,
  "try": "npm test 로 형식 검사 통과 확인, content/lessons/ 아래 1~3모듈 JSON을 열어 내용 검토",
  "steps": [
    {
      "id": 1,
      "title": "커리큘럼·레슨 형식(타입+검사기)과 문서",
      "task": "(1) lib/curriculum.ts: 타입 AiId = 'chatgpt'|'claude'|'gemini'|'none', 상수 AI_IDS(이 순서), 타입 Module{ id:number(1~10), title, summary }, Level = 'beginner0'|'beginner'|'intermediate'|'advanced'(왕초보·초보·보통·숙련자), LEVELS 상수. Lesson{ id(예 '1-1'), module, title, summary:string[](정확히 3줄, 공통), diagram?:{ kind:'compare'|'flow'|'layers'|'cycle', caption:string, rows?:string[](compare의 행 이름, 예: ['식당에서','인터넷에서']), nodes:{ icon:string(Phosphor 아이콘 이름, 예 'chef-hat'), label:string, note?:string, row?:number, col:number, emphasis?:boolean }[] }(공통, 아이콘 기반 도식 — docs/design/README.md IMAGES 절; 아이콘 이름은 @phosphor-icons/core에 있는 것만), byLevel: Record<Level, { explain:string[](문단들), practice:{ common:string, minPlan:'free'|'paid', load:'light'|'medium'|'heavy', byAi: Record<AiId,{steps:string[], prompt?:string, paidOnly?:boolean}>(네 AI 모두 필수), freeAlt?:string(minPlan이 paid거나 byAi 중 paidOnly가 있으면 필수: 무료로 하는 대안) }, quiz:{kind:'situation'|'misconception'|'apply', q, choices:string[](3~4개), answer:number, why}[](정확히 3개, kind 세 가지 하나씩), misconception:string(흔한 오해 한 줄) }>(네 수준 모두 필수, docs/PROJECT_PLAN.md 수준별 내용 표: 왕초보 실습은 단계가 가장 잘고, 숙련자 실습은 도전 과제), terms:string[](용어사전 id), updates?:{date:'YYYY-MM-DD', level:'minor'|'added'|'major', note:string}[](내용 변경 기록, docs/PROJECT_PLAN.md '내용이 바뀌어도' 절) }. (2) 검사 함수 validateLesson(x, glossaryIds:Set<string>): string[] (오류 문장 목록, 빈 배열이면 통과) — 필수 필드, summary 3줄, quiz 3개·answer 범위, 네 수준 모두 있음, diagram 아이콘 이름이 @phosphor-icons/core에 존재(테스트에서 node_modules 파일로 확인 — 이 스텝에서 @phosphor-icons/core를 dependency로 추가 허용), 수준마다 byAi 네 키·quiz 3개(kind 세 종류 각 1개)·misconception 비어 있지 않음, 보기 중복 없음, '모두 정답'·'정답 없음' 보기 금지, why 40자 이상, paid 실습의 freeAlt, terms가 용어사전에 있는지, 레슨 id가 '모듈-번호' 형식이고 module과 맞는지 확인. (2-1) content/providers.json + lib/providers.ts: AI별 요금제 목록 { ai:AiId, plans:{ id, label, paid:boolean }[] } — chatgpt·claude·gemini는 '무료'(paid:false)와 유료 단계들, 모든 AI에 '잘 모르겠음'(id 'unknown', paid:false로 취급), none은 plans 빈 배열. 요금제 이름은 확실하지 않으면 label에 'TODO(확인 필요)'를 붙인다. 사용자 구성 타입 Profile{ ais: {ai:AiId, plan:string}[] }과 validateProfile(none은 단독만, ai 중복 없음, plan이 providers에 있음), canDo(profile, practice, ai): boolean(무료 요금제면 minPlan 'paid'·paidOnly 실습은 false). tests/providers.test.mjs로 검사. (3) content/curriculum.json: docs/PROJECT_PLAN.md 커리큘럼 표와 같은 10개 모듈(id·title·summary). validateCurriculum도 만든다(1~10 연속, 중복 없음). (4) docs/LESSON_FORMAT.md: 필드 설명과 짧은 가짜 예시, AI별 블록·TODO(확인 필요) 규칙. (5) tests/curriculum.test.mjs: curriculum.json이 검사를 통과하고 PROJECT_PLAN.md 표의 10개 모듈 제목과 같은지, 잘못된 레슨 예시(빠진 수준, 빠진 AI 키, quiz 2개, 없는 용어, freeAlt 없는 paid 실습)를 검사기가 각각 잡는지 단언. 테스트를 먼저 쓴다.",
      "done_when": [
        "npm test 통과, tests/curriculum.test.mjs 실행·통과(정상 1건 + 잘못된 예시 3건 이상 단언)",
        "npm run typecheck 통과",
        "npm run build 통과",
        "package.json 의존성 변경은 @phosphor-icons/core 추가뿐",
        "docs/LESSON_FORMAT.md 존재",
        ".orch/SUMMARY.md '완료 기준 확인'에 typecheck·test·build·diff 검토 결과"
      ],
      "stop_if": ["형식 검사에 외부 의존성이 꼭 필요함", "고치려면 .github/ 또는 scripts/orch/ 수정이 필요함"]
    },
    {
      "id": 2,
      "title": "용어사전 형식·검사기와 1~3모듈 용어",
      "task": "(1) lib/glossary.ts: Term{ id(소문자-하이픈), word, short(한 줄 쉬운 설명), analogy(일상 비유 한 줄), module(처음 나오는 모듈) } 타입과 validateGlossary(배열): string[] — id 중복·형식, 빈 필드 확인. (2) content/glossary.json: 1~3모듈에 나올 용어(최소: 파일, 폴더, 브라우저, 인터넷, 서버, 클라이언트, 클라우드, AI, LLM, 모델, 토큰, 컨텍스트 창, 환각, 프롬프트, 맥락, 예시 주기, 메모리, 프로젝트). 설명은 초보 눈높이. (3) tests/glossary.test.mjs: 검사 통과, 중복 id·빈 설명을 검사기가 잡는지 단언.",
      "done_when": [
        "npm test 통과, tests/glossary.test.mjs 실행·통과",
        "content/glossary.json 용어 18개 이상, 모두 short·analogy 있음(테스트로 확인)",
        "npm run typecheck·npm run build 통과",
        ".orch/SUMMARY.md '완료 기준 확인' 기록"
      ],
      "stop_if": ["고치려면 .github/ 또는 scripts/orch/ 수정이 필요함"]
    },
    {
      "id": 3,
      "title": "1모듈(컴퓨터·인터넷 기초) 레슨 초안",
      "task": "content/lessons/1/ 아래 레슨 3~4개 JSON: 1-1 파일과 폴더, 1-2 브라우저와 인터넷, 1-3 서버 vs 내 컴퓨터(식당 주방 비유: 손님=브라우저, 주문=요청, 주방=서버, 음식=응답), 1-4 클라우드(선택). 각 레슨 실습은 실제로 따라 할 수 있는 것(예: 내 AI에게 '서버가 뭔지 식당에 비유해서 설명해 줘' 묻고 비교). byAi.none은 가입·첫 대화 안내로 하되 가입 화면 세부는 TODO(확인 필요). 모든 레슨이 lib/curriculum.ts 검사를 통과하고 terms는 용어사전에 있어야 한다. tests/lessons.test.mjs: content/lessons/**/*.json 전부를 검사기로 돌려 오류 0건 단언(이후 모듈에도 그대로 쓰임).",
      "done_when": [
        "npm test 통과, tests/lessons.test.mjs가 1모듈 레슨 3개 이상을 검사해 오류 0건",
        "npm run typecheck·npm run build 통과",
        ".orch/SUMMARY.md에 레슨 목록, TODO(확인 필요) 개수, 레슨별 '흔한 오해' 한 줄 목록 기록"
      ],
      "stop_if": ["고치려면 .github/ 또는 scripts/orch/ 수정이 필요함"]
    },
    {
      "id": 4,
      "title": "2모듈(AI는 어떻게 동작하나) 레슨 초안",
      "task": "content/lessons/2/ 아래 레슨 3~4개: 2-1 AI·LLM이 뭔가(다음 말 맞히기 비유), 2-2 토큰과 컨텍스트 창(책상 위 메모지 크기 비유), 2-3 환각(그럴듯하게 지어냄, 확인하는 법), 2-4 모델 종류와 고르는 법(선택). 사실은 일반적으로 확립된 설명만 쓰고 특정 모델의 수치(토큰 한도·가격·출시일)는 쓰지 않거나 TODO(확인 필요). 실습: 내 AI에게 일부러 모르는 걸 물어 환각을 관찰하고 출처를 묻는 법. 필요한 용어는 content/glossary.json에 추가(형식 검사 통과).",
      "done_when": [
        "npm test 통과, tests/lessons.test.mjs가 2모듈 레슨 3개 이상 포함해 오류 0건",
        "npm run typecheck·npm run build 통과",
        ".orch/SUMMARY.md에 레슨 목록, TODO(확인 필요) 개수, 레슨별 '흔한 오해' 한 줄 목록 기록"
      ],
      "stop_if": ["고치려면 .github/ 또는 scripts/orch/ 수정이 필요함"]
    },
    {
      "id": 5,
      "title": "3모듈(대화 잘하기) 레슨 초안",
      "task": "content/lessons/3/ 아래 레슨 5개: 3-1 좋은 질문의 4요소(역할·맥락·예시·형식), 3-2 고쳐 묻기(한 번에 끝내려 하지 않기), 3-3 긴 자료 맡기기(파일 첨부·붙여넣기), 3-5 사용량 아끼기(무료 요금제 한도, 질문 한 번에 정리, 긴 대화는 새 대화로), 3-4 기억시키기(메모리·프로젝트 기능 — AI별 이름이 다르므로 byAi에만 쓰고 확실하지 않으면 TODO(확인 필요)). 각 레슨 byLevel.*.practice.byAi.*.prompt에 복붙용 프롬프트를 넣는다(나쁜 예/좋은 예 비교 포함). 필요한 용어는 용어사전에 추가.",
      "done_when": [
        "npm test 통과, tests/lessons.test.mjs가 3모듈 레슨 5개 포함해 오류 0건",
        "3모듈 레슨마다 네 수준·네 AI 모두 prompt가 비어 있지 않음(테스트로 확인)",
        "npm run typecheck·npm run build 통과",
        ".orch/SUMMARY.md에 레슨 목록, TODO(확인 필요) 개수, 레슨별 '흔한 오해' 한 줄 목록 기록"
      ],
      "stop_if": ["고치려면 .github/ 또는 scripts/orch/ 수정이 필요함"]
    }
  ]
}
```
