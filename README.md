# orch-sandbox

계획 승인 한 번으로 스텝들이 끝까지 자동 진행되는 AI 개발 오케스트레이터의 시험 저장소입니다.

- **Claude**가 구현 (claude-code-action, 구독 OAuth 토큰)
- **Codex**가 독립 검증 (PR 자동 리뷰, `codex-review-state` 마커)
- **GitHub Actions 상태 머신**이 다음 행동을 결정 (`scripts/orch/`)
- **사람**은 시작 승인, 그리고 위험한 변경일 때만 최종 확인

## 사용법

1. Issue를 만들고 본문에 ```` ```json ```` 계획을 넣습니다 (템플릿: "Orchestrator 계획").
2. `orch:go` 라벨을 붙입니다. 끝입니다.
3. 진행 상황은 그 Issue 본문의 **진행 상황** 체크리스트와 댓글 로그에 쌓입니다.
4. 끝나면 최종 PR에 **완공 보고서**(만든 것 / 확인 방법 / 검사 결과 / 주의할 점 / 확인 못 한 것)가 붙습니다.
   - **위험 낮음** → 최종 CI 통과 후 **자동 머지**, 완료 처리
   - **위험 높음** → 머지하지 않고 승인 대기 + 알림
5. 알림(ntfy): 자동 머지 완료, 승인 필요, 중단.

**위험 높음 기준**: DB 구조 변경, 로그인·결제·권한 관련 코드, `.github/`·배포·빌드 설정, `.env`, 외부 패키지 추가·변경(잠금 파일 포함), 오케스트레이터 자체 변경, 변경 파일 40개 초과. 계획에 `"auto_merge": false`를 넣으면 위험이 낮아도 항상 승인을 기다립니다.

| 하고 싶은 것 | 방법 |
| --- | --- |
| 시작 | 계획 Issue에 `orch:go` 라벨 |
| 중단 후 재개 | 원인 해결 후 `orch:go` 라벨 다시 붙이기 |
| 취소 | `orch:cancel` 라벨 또는 Issue 닫기 |
| 위험 높은 run 완료 | 완공 보고서 확인 후 최종 PR(`orch/run-N` → `main`) 머지 |

## 흐름

```
orch:go ─▶ Claude 구현 (orch/run-N-step-K) ─▶ PR → orch/run-N
              ▲                                   │
              │ FAIL (최대 max_retries회 수정)      ▼
              └──────────────────────── Codex 리뷰 + CI
                                                  │ PASS
                                                  ▼
                            스텝 PR 자동 머지 → 다음 스텝 … 마지막 스텝
                                                  ▼
                            최종 PR orch/run-N → main + 완공 보고서
                              ├ 위험 낮음: CI 통과 → 자동 머지 → 완료
                              └ 위험 높음: 사용자 승인 대기
```

판정 규칙
- **PASS**: 현재 PR head SHA에 대한 Codex 리뷰가 `completed` + `has_unresolved_findings=false`이고, CI가 실패하지 않음.
- **FAIL**: Codex 미해결 지적이 있거나 CI 실패 → Claude에게 수정 요청 (`max_retries` 기본 3회).
- **중단**: 수정 한도 초과, Claude가 `.orch/BLOCKED.md` 보고, 변경 없음, Codex 리뷰 실패(사용량 한도), 응답 없음(구현 75분 / 검증 120분).

**ON/OFF 스위치**: 저장소 변수 `ORCH_SONNET` / `ORCH_OPUS` / `ORCH_CODEX` / `ORCH_PAUSED` / `ORCH_WINDOW`로 새 작업을 막거나 대체 경로로 돌립니다. 실행 중인 작업은 끝까지 마칩니다. 자세한 사용법은 [운영 매뉴얼](docs/ORCH_MANUAL.md).

**구현 모델 선택** (스텝마다): `steps[].model` → 계획의 `model` → 자동 순으로 정합니다. 자동이면 스텝 제목·내용에 DB·인증·결제·권한·보안·배포 관련 말이 있을 때 Opus, 아니면 Sonnet을 씁니다. Sonnet으로 검수에 2번 실패한 스텝은 다음 수정부터 Opus로 올립니다. 완공 보고서의 '검사 결과' 표에 스텝별 구현 모델이 나옵니다.

**Codex를 쓸 수 없을 때** (리뷰 status=`failed`, 예: 사용량 한도): `claude-review` 워크플로가 Claude **Opus**로 같은 커밋을 독립 검수합니다. 구현 세션과 분리된 새 세션이고 읽기 전용입니다. 판정 댓글은 `github-actions[bot]`이 쓴 것만 믿으며, 구현 job은 이 계정으로 댓글을 쓸 수 없습니다. head마다 한 번만 요청합니다.

Codex 판정은 `chatgpt-codex-connector[bot]`(id 199175422, type Bot)가 쓴 마커만 믿고, 커밋 SHA가 현재 head와 같아야 합니다. 이전 커밋에 대한 PASS는 무시합니다.

## 구성

| 파일 | 역할 |
| --- | --- |
| `.github/workflows/orchestrator.yml` | 이벤트(라벨, Codex 댓글, CI 완료, 20분 watchdog) → 상태 전이 |
| `.github/workflows/claude-work.yml` | 오케스트레이터만 dispatch. Claude 실행 → 커밋·푸시 → PR/재검증 요청 |
| `.github/workflows/claude-review.yml` | Codex 불가 시 Claude(Opus) 대체 검수 |
| `.github/workflows/ci.yml` | `npm test` |
| `scripts/orch/core.mjs` | 순수 로직 (계획 검증, 상태 마커, Codex/CI 판정, 프롬프트) |
| `scripts/orch/main.mjs` | GitHub I/O와 상태 전이 |
| `scripts/orch/*.test.mjs` | 단위 테스트 + 가짜 GitHub 상태 머신 테스트 |

상태는 계획 Issue 본문 끝의 `<!-- orch-state:v1 {...} -->` 마커에 저장됩니다. 상태를 쓰는 작업은 `orch-state-<repo>` concurrency 그룹으로 한 번에 하나만 실행됩니다.

## 샘플 라이브러리 (src/)

오케스트레이터 시험용 작은 함수 모음입니다.

| 파일 | 함수 |
| --- | --- |
| `src/text.mjs` | `wordCount`·`charCount`·`topWords`·`sentenceCount` |
| `src/strings.mjs` | `slugify` |
| `src/roles.mjs` | `roleLabel`·`canEdit` |
| `src/auth/password.mjs` | `passwordStrength` |
| `src/duration.mjs` | `parseDuration`·`parseHms` |

`slugify(text)`는 제목을 주소용 글자로 바꿉니다. 모든 언어의 글자와 숫자를 남기고, 나머지(공백·문장 부호·기호·이모지)는 이어진 만큼 `-` 하나로 바꿉니다. 앞뒤 `-`는 없애고 대문자는 소문자로 바꿉니다.

- `'Hello, World 2026!'` → `'hello-world-2026'`, `'한글 제목'` → `'한글-제목'`
- `'日本語の タイトル'` → `'日本語の-タイトル'`, `'café'` → `'café'`, `'Привет, Мир!'` → `'привет-мир'`, `'हिन्दी में'` → `'हिन्दी-में'`
- `'I ❤️ NY'` → `'i-ny'`, `'!!!'` → `''`. 문자열이 아니거나 남길 글자가 없으면 빈 글자를 돌려줍니다.
- 글자에 붙는 부호(악센트, 힌디어·태국어 모음 등)도 남깁니다. `ㅋㅋ` 같은 낱자, `²`·`½`·`①`·`Ⅳ` 같은 숫자 문자도 남깁니다.
- 글자 모양만 바꾸는 보이지 않는 문자(ZWJ, 이체자 선택자)는 `-`로 바꾸지 않고 지웁니다.
- 지원하지 않는 것: 로마자로 바꾸기(`日本` → `nihon`), 악센트 떼기(`é` → `e`), 전각 글자를 반각으로 바꾸기(`Ａ` → `a`), 띄어쓰기 없는 글의 단어 나누기, 언어별 소문자 규칙(터키어 `I` → `ı`), 길이 제한, 겹치는 결과 구분, 퍼센트 인코딩(ASCII만 되는 곳에 쓸 때는 `encodeURIComponent`를 따로 씁니다).

`parseDuration(text)`는 시간 길이 글을 분 단위 정수로 바꾸고, 알아볼 수 없으면 `null`을 돌려줍니다.

- `'1시간 30분'` → `90`, `'90분'` → `90`, `'1h30m'` → `90`, `'90'` → `90`
- `'1.5시간'` → `null`, `'1시간 반'` → `null`
- 지원 단위는 시간/`h`, 분/`m` 뿐입니다. 소수·`반`·`1:30`·초·일은 지원하지 않습니다.

`parseHms(text)`는 `시:분:초` 글을 초 단위 정수로 바꾸고, 알아볼 수 없으면 `null`을 돌려줍니다.

- `'01:02:03'` → `3723`, `'24:00:00'` → `86400`
- `'00:60:00'` → `null`, `'1:30'` → `null`
- 시는 1~4자리이고 24 이상도 됩니다. 분·초는 두 자리 00~59입니다. 앞뒤 공백은 허용합니다.

`sentenceCount(text)`는 글의 문장 수를 세고, 문자열이 아니면 `null`, 글자·숫자가 없으면 `0`을 돌려줍니다.

- `'Hi. Bye!'` → `2`, `'끝났다. 다음'` → `2`, `'버전 3.14 입니다.'` → `1`
- 끝 부호 `.` `!` `?` `…` 뒤에 공백이나 글의 끝이 와야 문장 끝으로 봅니다(닫는 부호 `" ' ” ’ ) ]`는 허용). 줄바꿈만으로는 나누지 않습니다.
- 줄임말(`Mr.`)·번호 매기기(`1.`)·전각 부호(`。！？`)는 지원하지 않습니다.

`topWords(text, n)`는 글에서 가장 자주 나온 단어를 `{ word, count }` 목록으로 돌려줍니다(기본 n=3).

- 소문자로 바꿔 세고, 글자·숫자 사이의 작은따옴표(`'`)와 굽은 따옴표(`’`)는 단어의 일부입니다. 굽은 따옴표는 곧은 따옴표로 바꿔 같은 단어로 셉니다. 단어 앞·뒤에 붙은 따옴표와 홀로 있는 따옴표는 단어에 넣지 않습니다.
- 동점은 알파벳순입니다.
- `topWords("don't Don't")` → `[{ word: "don't", count: 2 }]`

## 필요한 설정

| Secret | 용도 |
| --- | --- |
| `CLAUDE_CODE_OAUTH_TOKEN` | Claude 구독 실행 (`claude setup-token`) |
| `BOT_PAT` | Fine-grained PAT, 이 저장소만. Contents / Issues / Pull requests: Read and write. 이 토큰으로 만든 PR·푸시라야 CI와 Codex가 반응합니다 |
| `NTFY_TOPIC` (선택) | 완료·중단 폰 알림 |

그 밖에 Codex 설정에서 이 저장소의 Code review를 켜 두어야 합니다.

## 안전장치

- `orch:go` 라벨은 저장소 소유자가 붙이고, 계획 Issue도 소유자가 작성한 경우에만 동작합니다.
- Claude는 push, PR, 워크플로 수정 권한 없이 실행됩니다. `.github/`·`scripts/orch/`를 바꾸면 푸시를 거부합니다.
- 스텝 PR 머지는 판정한 head SHA로 고정합니다. 그 사이 커밋이 추가되면 머지가 거부됩니다.
- `main` 자동 머지는 위험 낮음 + 최종 CI 통과 + 판정 시점 head SHA 고정일 때만 합니다. 배포는 하지 않습니다.
