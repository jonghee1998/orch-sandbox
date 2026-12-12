# AGENTS

ai-teaching은 코딩을 모르는 초보자가 AI를 자유자재로 쓰게 돕는 교육 웹사이트(Next.js 15 + TypeScript, DB 없음)입니다. 개발은 ai-orchestrator 엔진(허브에만 있고, 이 저장소의 `.github/workflows/` 호출 파일이 `@engine-stable`로 부름)이 계획 Issue를 스텝 단위로 Claude에게 구현시키는 방식입니다. **공개 저장소**입니다.

## 검수 기준 (Codex 독립 검수)

스텝 PR을 볼 때 다음을 확인하고, 문제는 파일·줄과 함께 적습니다.

1. **실데이터·비밀값 노출 (차단)** — 실명·연락처·키가 코드·테스트·문서·SUMMARY에 들어갔는지.
2. **인증·세션 보안 (차단)** — 비밀번호·복구 코드 평문 저장/로그, 약한 해시, 세션 쿠키 속성(httpOnly·Secure·SameSite) 누락, 로그인 시도 제한 없음, 다른 사람 진도를 읽거나 쓰는 API, `DATABASE_URL`의 클라이언트 노출.
2. **내용 정확성 (차단)** — 레슨의 사실(AI 동작 원리, 서버·API·MCP·하네스·Codex 설명)이 틀렸거나, 확인 안 된 최신 UI 정보를 단정했는지. 확실하지 않으면 `TODO(확인 필요)`여야 함.
3. **내용 성의 (차단)** — docs/CONTENT_GUIDE.md 위반: 정의 암기 퀴즈, 한눈에 틀린 오답, '모두 정답', 해설에 오답 이유 없음, 흔한 오해 없음, 복붙만 하는 실습, 숙련자 내용이 왕초보 내용을 줄인 것뿐.
4. **초보자 눈높이** — 설명 없는 전문용어, 긴 문단, 게임 테마. 지원 AI 4개(ChatGPT·Claude·Gemini·안 써봄) 중 빠진 AI별 안내, 요금제 표시 누락, 유료 실습인데 무료 대안 없음.
5. **CLAUDE.md 규칙** — 지시받은 스텝만 했는지, `.github/`·`scripts/orch/` 수정, 유료 AI API 호출, 지시 없는 DB·로그인 추가가 없는지.
6. **버그** — 동작 오류, 진도 저장(브라우저 저장소 실패 시 처리), 접근성, 데스크톱(1280)·모바일(390) 어느 한쪽 화면 깨짐.
7. **문서 정합성·테스트** — 구조를 바꿨는데 `docs/impact-map.json`의 영향 문서가 안 바뀌었는지, 새 동작에 테스트가 없는지, `npm run typecheck`·`npm test`·`npm run build` 깨짐.

## 먼저 볼 파일

- [CLAUDE.md](./CLAUDE.md) — 구현 규칙
- [docs/PROJECT_PLAN.md](./docs/PROJECT_PLAN.md) — 목적·커리큘럼·원칙
- [docs/ORCH_MANUAL.md](./docs/ORCH_MANUAL.md) — 운영 방식
