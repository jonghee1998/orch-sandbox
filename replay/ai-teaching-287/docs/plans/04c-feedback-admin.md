# [plan] 진행 단계 4c: 의견 보내기·관리자

진행 단계 4의 세 번째 덩어리: 의견 보내기와 관리자 화면. 4a 계정·4b 학습 기록이 반영된 뒤 진행합니다. 결정 근거: docs/PROJECT_PLAN.md '피드백은 언제 어디서나'·'관리자 화면'.

```json
{
  "goal": "모든 화면의 '의견 보내기'와 레슨 '이해 안 돼요', 관리자 화면(/admin: 진도·비밀번호 초기화·피드백)을 만든다",
  "phase": "4",
  "model": "opus",
  "context": "4a의 feedback 표·세션·시도 제한을 쓴다. 관리자 판정은 환경변수 ADMIN_LOGIN_IDS(쉼표 구분 아이디; docs/ORCH_MANUAL.md 설정표에 이미 있음) — 없거나 비면 아무도 관리자 아님. /admin과 관리자 API는 서버에서 매 요청 판정, 비관리자는 404. 관리자 화면에 비밀번호·복구 코드 해시를 보여 주지 않는다. 비밀번호 초기화는 임시 비밀번호를 한 번만 보여 주고 그 사용자의 세션을 모두 끊는다. 피드백은 로그인 없이도 보낼 수 있고(시도 제한), 본문 1000자 제한, 화면 경로·레슨·수준·AI를 자동 첨부. 학습자 문장 해요체.",
  "max_retries": 3,
  "auto_merge": true,
  "try": "비로그인으로 레슨에서 '이해 안 돼요' → 관리자 아이디로 로그인해 /admin 피드백 목록에 보이는지",
  "steps": [
    {"id":1,"title":"의견 보내기 API와 시트","task":"app/api/feedback(POST, 비로그인 가능, 시도 제한, 검증). 상단 바 '의견 보내기'(데스크톱)와 모바일 메뉴에서 여는 시트: 종류(이해 안 돼요·틀린 내용·오류·제안·기타)+자유 글, 보낸 뒤 '고마워요' 안내. 레슨의 '이해 안 돼요' 버튼은 종류가 미리 선택된 같은 시트를 연다.","done_when":["API 테스트(CI db)·시트 동작 테스트","두 크기 캡처","npm test·typecheck·build 통과",".orch/SUMMARY.md 기록"],"stop_if":["고치려면 .github/ 또는 scripts/orch/ 수정이 필요함"]},
    {"id":2,"title":"관리자 판정과 /admin 틀","task":"lib/admin.ts(isAdmin(loginId)), app/admin 레이아웃(비관리자 404), 탭: 가입자·피드백. 상단 바에 관리자일 때만 '관리' 링크.","done_when":["비관리자 404·관리자 접근 테스트","npm test·typecheck·build·CI db 통과",".orch/SUMMARY.md 기록"],"stop_if":["고치려면 .github/ 또는 scripts/orch/ 수정이 필요함"]},
    {"id":3,"title":"가입자별 진도와 비밀번호 초기화","task":"/admin 가입자 목록(이름·아이디·가입일·수준·마지막 본 레슨·완료 수), 상세(레슨별 seen/done, 퀴즈 정답률, 가장 오래 머문 레슨), 비밀번호 초기화 버튼(확인 → 임시 비밀번호 한 번 표시, 세션 전부 삭제).","done_when":["초기화 후 기존 세션 무효·새 비밀번호 로그인 테스트","npm test·typecheck·build·CI db 통과",".orch/SUMMARY.md 기록"],"stop_if":["고치려면 .github/ 또는 scripts/orch/ 수정이 필요함"]},
    {"id":4,"title":"피드백 모아보기","task":"/admin 피드백: 최신순 목록, 종류·레슨·처리 여부 필터, 레슨별 '이해 안 돼요' 개수 순위(월 점검 우선순위용), 처리 완료 표시(feedback에 handled_at 추가는 새 마이그레이션으로).","done_when":["집계 쿼리 테스트","npm test·typecheck·build·CI db 통과","docs/architecture.json·docs/PM_HANDOFF.md 갱신",".orch/SUMMARY.md 기록"],"stop_if":["고치려면 .github/ 또는 scripts/orch/ 수정이 필요함"]}
  ]
}
```
