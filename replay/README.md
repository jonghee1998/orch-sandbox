# 재현(replay) 폴더

예전 엔진에서 느렸거나 검수에서 여러 번 걸린 계획을 새 엔진으로 다시 돌려 비교하려고, 그 계획이 시작한 커밋의
관련 파일만 이 아래에 복사해 둔다(원래 저장소 기준 경로를 그대로 유지).

- `ai-teaching-287/` — ai-teaching 계획 287이 시작한 커밋 6ad6026의 app·components·content·db·docs·lib·scripts·tests,
  package.json·tsconfig.json·next.config.ts·AGENTS.md·CLAUDE.md·.github/workflows/ci.yml(참고용, 시험장에서 돌지 않음).
  docs/design의 그림 파일은 뺐다.
- `quant-408/` — Quant-Auto-Trade 계획 408이 시작한 커밋 0d122f3의 app·components·lib·db·docs, tests의 Node 테스트(*.test.mjs)와 tests/db(SQL, 시험장 CI에서는 안 돎),
  quant/ingest(*.py, 소스 이름 참고용), 테스트가 읽는 quant/forecast 다섯 파일과 .github/workflows/kr-fund-backfill.yml(참고용, 시험장에서 돌지 않음),
  package.json·tsconfig.json·next.config.ts·AGENTS.md·CLAUDE.md. Python 테스트는 시험장에서 돌리지 않는다.
- `hub-686/` — 허브(ai-orchestrator) 계획 685 스텝 1(PR #686)이 시작한 커밋 47faada의 scripts/deploy-verify.mjs·scripts/deploy-workflow.test.mjs와
  그 테스트가 읽는 .github/workflows/deploy.yml·health.yml, src/(화면 빌드 입력 검사용), docs/projects.json. 12-18 1차 검수에서 '다시 고쳐'가 나온 건이다.
- `hub-666/` — 허브 계획 666(PR #668·#670)이 시작한 커밋 27794bf의 src/·scripts/orch/(테스트 빼고)·tsconfig.json·docs/projects.json. 같은 날 1차 검수에서 돌아온 두 건이다.
  허브 테스트는 TypeScript라 원래는 tsc로 묶어 돌리지만, 시험장엔 TypeScript가 없어서 `_ts/`의 이음으로 그대로 돈다
  (Node 22 `--experimental-transform-types` + 확장자 없는 경로·`@/` 별칭·`next/server`를 찾아 주는 `_ts/hooks.mjs`, 설치 없음).
- `RUN.json` — 폴더별 실행 방식(테스트 폴더·이름 규칙·node 옵션). 없으면 예전처럼 `tests/*.test.mjs`를 strip-types로 돈다.
- `run-tests.mjs` — 폴더마다 그 폴더를 작업 폴더로 삼아 원래 저장소의 `npm test`와 같은 명령을 돌린다.
  npm 패키지가 없어 못 도는 테스트는 각 폴더의 `SANDBOX_SKIP.txt`에 있다. 재현 계획을 돌릴 때만 `npm test`에 넣었고, 끝난 뒤에는 카나리 CI에 영향이 없도록 `npm run test:replay`로 따로 돌린다(다시 재현하려면 그동안만 `npm test`에 `&& node replay/run-tests.mjs <폴더…>`를 붙인다). 12-19 지금은 hub-686·hub-666 재현 중이라 `npm test`에 붙어 있다.

시험장에는 TypeScript·Next.js·PostgreSQL이 없어서 원래 계획의 `npm run typecheck`·`npm run build`·DB 테스트는 재현하지 않는다.
- `quant-408a`~`quant-408d`: `quant-408`에서 표 정의 SQL(`db/migrations`)만 뺀 복사본. 엔진 2.249.0(이어지는 단계 합치기)을 끄고 두 번·켜고 두 번 비교하는 데 쓰고, 끝나면 지웁니다(2026-12-25).
