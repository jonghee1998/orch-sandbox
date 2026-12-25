# [plan] 진행 단계 4b: 학습 기록(설문·내 AI·진도·퀴즈·진단)

진행 단계 4의 두 번째 덩어리: 학습 기록. 4a 계정(로그인·세션·profiles/progress/quiz_results 표)이 반영된 뒤 진행합니다. 결정 근거: docs/PROJECT_PLAN.md(설문·수준·내 AI 구성·진도·내용 변경 표시), 화면은 docs/design/comp-account-sheet-d.png·comp-account-me-d.png.

```json
{
  "goal": "설문·내 AI 구성·진도·퀴즈를 저장하고(로그인 전 브라우저 → 로그인 시 계정), 내 AI 시트·수준 진단·내용 변경 표시를 만든다",
  "phase": "4",
  "model": "opus",
  "context": "4a에서 만든 lib/db.ts·lib/auth/*·profiles·progress·quiz_results 표를 쓴다(스키마 변경이 필요하면 새 마이그레이션 파일로만, 기존 파일 수정 금지). 로그인 전에는 localStorage(키 접두 'ait:', try/catch, 실패해도 화면은 동작)에 같은 모양으로 저장하고, 로그인·가입 직후 한 번 서버로 옮긴 뒤(서버 값이 있으면 더 최근 것 우선, 진도는 합집합) 브라우저 값을 지운다. 지금 URL 쿼리(?level·?ai)는 공유 링크용으로 남기되, 저장된 값이 기본이 된다. 학습자 문장 해요체. 테스트: 순수 로직은 npm test, DB는 tests/db.",
  "max_retries": 3,
  "auto_merge": true,
  "try": "로그인 전 설문 → 레슨 두 개 보기 → 가입 → 내 정보에 같은 구성·진도가 보이는지",
  "steps": [
    {"id":1,"title":"내 설정·진도 저장 계층(브라우저·서버 공통)","task":"lib/learner-store.ts: Profile(level, ais)·Progress(lessonId→{seenAt,doneAt})·QuizResult 타입과 브라우저 저장(localStorage)·서버 저장(API 호출) 두 구현, 병합 함수 mergeOnLogin(local, server) 순수 함수. app/api/me/profile(GET/PUT), app/api/me/progress(GET/POST 레슨 봄·완료), app/api/me/quiz(POST 결과). 남의 데이터 접근 불가 테스트.","done_when":["npm test(병합 규칙 테스트)·CI db 잡(API 테스트) 통과","typecheck·build 통과",".orch/SUMMARY.md 기록"],"stop_if":["고치려면 .github/ 또는 scripts/orch/ 수정이 필요함"]},
    {"id":2,"title":"첫 설문 저장과 첫 방문 흐름","task":"/start 설문 결과를 저장(로그인 여부에 따라)하고 첫 레슨(1-1)으로 이동. 홈은 저장된 수준·AI가 있으면 '이어서 하기'(마지막으로 본 레슨)와 모듈별 진도, 없으면 '시작하기'. 가입·로그인 성공 직후 mergeOnLogin 실행.","done_when":["화면 테스트(scripts/screens)에 이어서 하기 상태 캡처","npm test·typecheck·build·CI db 통과",".orch/SUMMARY.md 기록"],"stop_if":["고치려면 .github/ 또는 scripts/orch/ 수정이 필요함"]},
    {"id":3,"title":"상단 '내 AI' 시트와 수준 바꾸기","task":"comp-account-sheet-d.png 기준: 상단 알약·'바꾸기'를 누르면 시트(데스크톱 오른쪽, 모바일 아래)에서 AI 추가·빼기·요금제 고르기·저장. 같은 시트에 '내 수준' 바꾸기. 저장하면 레슨이 바로 그 구성·수준으로 다시 보임. 포커스 가두기·Esc 닫기·닫은 뒤 원래 버튼으로 포커스. 모바일 상단에서도 '바꾸기'가 보이게(메뉴 안에 숨기지 않음).","done_when":["시트 열기·저장·Esc 동작 테스트(Playwright 또는 컴포넌트 테스트)","두 크기 캡처, 가로 스크롤 없음","npm test·typecheck·build 통과",".orch/SUMMARY.md 기록"],"stop_if":["고치려면 .github/ 또는 scripts/orch/ 수정이 필요함"]},
    {"id":4,"title":"레슨 진도·퀴즈 채점","task":"레슨을 열면 seen 기록, 끝까지 내려가거나 '다 봤어요'를 누르면 done. 확인 문제는 고르면 바로 정답·해설(why) 표시, 세 문제 결과 저장. 왼쪽 목차·홈·내 정보에 완료 표시와 진도 막대 연결.","done_when":["퀴즈 채점·진도 저장 테스트","npm test·typecheck·build·CI db 통과",".orch/SUMMARY.md 기록"],"stop_if":["고치려면 .github/ 또는 scripts/orch/ 수정이 필요함"]},
    {"id":5,"title":"수준 진단 5문제","task":"설문의 '잘 모르겠어요'를 고르면 진단 5문제(content/diagnosis.json, 해요체, CONTENT_GUIDE 기준 상황형 문제, 정답 수 0~1 왕초보·2 초보·3~4 보통·5 숙련자)를 풀고 추천 수준을 보여 준 뒤 사용자가 확정. 검사기·테스트 포함.","done_when":["진단 검사·채점 테스트","npm test·typecheck·build 통과",".orch/SUMMARY.md 기록"],"stop_if":["고치려면 .github/ 또는 scripts/orch/ 수정이 필요함"]},
    {"id":6,"title":"내용 변경 표시와 내 정보 연결","task":"레슨 updates[]와 진도의 seenAt을 비교해 minor→'업데이트됨' 작은 표시, added→홈 '새 소식' 카드, major→끝낸 레슨에 '다시 보기 권장'과 바뀐 점 3줄(docs/PROJECT_PLAN.md '내용이 바뀌어도' 절). 내 정보 화면의 '내 AI 구성'·'진도' 칸을 실제 데이터로 연결, '진도 처음부터 다시'(확인 후 progress·quiz_results 삭제).","done_when":["등급별 표시 판정 순수 함수 테스트","npm test·typecheck·build·CI db 통과","docs/architecture.json·docs/PM_HANDOFF.md 갱신",".orch/SUMMARY.md 기록"],"stop_if":["고치려면 .github/ 또는 scripts/orch/ 수정이 필요함"]}
  ]
}
```
