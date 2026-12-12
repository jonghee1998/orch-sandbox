# 재현(replay) 폴더

예전 엔진에서 느렸거나 검수에서 여러 번 걸린 계획을 새 엔진으로 다시 돌려 비교하려고, 그 계획이 시작한 커밋의
관련 파일만 이 아래에 복사해 둔다(원래 저장소 기준 경로를 그대로 유지).

- `ai-teaching-287/` — ai-teaching 계획 287이 시작한 커밋 6ad6026의 app·components·content·db·docs·lib·scripts·tests,
  package.json·tsconfig.json·next.config.ts·AGENTS.md·CLAUDE.md·.github/workflows/ci.yml(참고용, 시험장에서 돌지 않음).
  docs/design의 그림 파일은 뺐다.
- `quant-408/` — Quant-Auto-Trade 계획 408이 시작한 커밋 0d122f3의 app·components·lib·db·docs, tests의 Node 테스트(*.test.mjs)와 tests/db(SQL, 시험장 CI에서는 안 돎),
  quant/ingest(*.py, 소스 이름 참고용), 테스트가 읽는 quant/forecast 다섯 파일과 .github/workflows/kr-fund-backfill.yml(참고용, 시험장에서 돌지 않음),
  package.json·tsconfig.json·next.config.ts·AGENTS.md·CLAUDE.md. Python 테스트는 시험장에서 돌리지 않는다.
- `run-tests.mjs` — 폴더마다 그 폴더를 작업 폴더로 삼아 원래 저장소의 `npm test`와 같은 명령을 돌린다.
  npm 패키지가 없어 못 도는 테스트는 각 폴더의 `SANDBOX_SKIP.txt`에 있다. 재현 계획을 돌릴 때만 `npm test`에 넣었고, 끝난 뒤에는 카나리 CI에 영향이 없도록 `npm run test:replay`로 따로 돌린다(다시 재현하려면 그동안만 `npm test`에 `&& node replay/run-tests.mjs`를 붙인다).

시험장에는 TypeScript·Next.js·PostgreSQL이 없어서 원래 계획의 `npm run typecheck`·`npm run build`·DB 테스트는 재현하지 않는다.
