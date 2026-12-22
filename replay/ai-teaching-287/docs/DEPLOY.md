# 배포·DB 설정 가이드

운영자가 검증 Preview부터 운영 공개까지 이 문서 하나로 따라 해요. 값(연결 문자열·비밀번호·실제 아이디·호스트·도메인)은 이 문서·저장소·이슈·로그 어디에도 적지 않아요. 아래 `<호스트>`·`<역할>`·`adminexample` 같은 것은 모두 자리표시예요.

문서 속 psql·`npm run admin-account`·Vercel 설정은 운영자가 자기 컴퓨터와 Vercel·Neon 화면에서 할 일이에요.

## 한눈에 보는 순서

[PM_HANDOFF.md '다음 할 일' 0.](PM_HANDOFF.md#다음-할-일)의 1~5와 같은 순서예요. 자세한 눈 확인 목록은 그 항목에 있어요(여기에 복사하지 않아요).

1. ① **검증 Preview**: 가짜 데이터 전용 Neon에 마이그레이션을 적용하고, Vercel Preview 배포에서 눈으로 확인해요.
2. ② **운영 Neon 마이그레이션 적용·기록**과 **운영 관리자 발급**: 운영자 컴퓨터에서만 해요. 아래 [마이그레이션 적용](#마이그레이션-적용)·[관리자 발급](#관리자-발급).
3. ③ **약관·개인정보 처리방침 확인**: /terms·/privacy 초안을 읽고 필요하면 고쳐요.
4. ④ **공개 승인**: ①~③이 끝나면 운영자가 승인하고 날짜를 PM_HANDOFF '결정한 것'에 적어요.
5. ⑤ 그다음에만 **Production 환경변수**(`DATABASE_URL`·`ADMIN_LOGIN_IDS`)를 설정하고 새로 배포해요.

**②~④ 동안 Production 앱(Vercel Production 환경변수)에는 운영 연결 문자열을 넣지 않아요.**

## Vercel 프로젝트와 Git 연결

- Vercel에서 이 저장소를 Import로 연결하면, 기본으로 main 브랜치 푸시는 Production 배포, 다른 브랜치·PR은 Preview 배포가 돼요([Vercel Git 문서](https://vercel.com/docs/git)).
- 그래서 연결한 순간부터 main은 Production에 나가요. 공개 승인 전 안전장치는 이렇게 둬요.
  - **Production에는 `DATABASE_URL`·`ADMIN_LOGIN_IDS`를 넣지 않아요.**
  - 그러면 `lib/save-availability.ts`의 `isSaveAvailable`이 false라 /login·/signup·/recover·/me는 '준비 중' 안내를 보여요.
  - 레슨·홈·용어·진도(브라우저 저장)는 그대로 써요.
  - `ADMIN_LOGIN_IDS`가 없으니 관리자는 아무도 아니에요(/admin은 404).
- 자동 배포를 끄는 설정(Ignored Build Step 등)의 정확한 메뉴: TODO(확인 필요) — [Vercel Git 문서](https://vercel.com/docs/git)에서 확인해요.

## 환경변수

이름 목록의 기준은 [ORCH_MANUAL.md '이 저장소 설정'](ORCH_MANUAL.md#이-저장소-설정) 표예요. 값은 Vercel 화면과 운영자 컴퓨터에만 넣어요.

| 이름 | Preview(검증) | Production(승인 전) | Production(승인 후) | 운영자 컴퓨터(admin-account·psql) |
| --- | --- | --- | --- | --- |
| `DATABASE_URL` | 가짜 데이터만 있는 검증 DB 연결 문자열 | 넣지 않음 | 운영 Neon 연결 문자열 | admin-account는 `DATABASE_URL`·`ADMIN_LOGIN_IDS`를 읽어요(export 필요). psql은 `DATABASE_URL`을 쓰지 않고 PG* 변수 + `~/.pgpass`를 써요 |
| `ADMIN_LOGIN_IDS` | 가짜 관리자 아이디 | 넣지 않음 | 운영 관리자 아이디(운영자 셸과 같은 값) | admin-account 실행 때만 export |
| `VERCEL_PROJECT_PRODUCTION_URL` | Vercel 시스템 변수(직접 넣지 않음) | Vercel 시스템 변수 | Vercel 시스템 변수 | 쓰지 않음 |
| `VERCEL_URL` | Vercel 시스템 변수(배포별 주소) | Vercel 시스템 변수 | Vercel 시스템 변수 | 쓰지 않음 |

- `VERCEL_PROJECT_PRODUCTION_URL`·`VERCEL_URL`은 Vercel이 넣는 시스템 변수예요. `lib/seo.ts`의 `siteOrigin`이 이 순서로 읽고, 둘 다 없으면 로컬 주소를 써요. 빌드·실행 때 노출되는 조건(프로젝트 설정의 시스템 변수 자동 노출 등)은 [시스템 환경변수 문서](https://vercel.com/docs/environment-variables/system-environment-variables)를 봐요. 정확한 조건: TODO(확인 필요).
- **Preview의 `DATABASE_URL`은 가짜 데이터만 있는 대상만 써요.** 운영과 별도인 Neon 프로젝트, 또는 운영 데이터를 복제하지 않고 만든 검증 전용 브랜치예요.
  - 운영 DB에서 갈라낸 일반 Neon 브랜치는 부모 데이터(실사용자 정보)가 복제될 수 있어 쓰지 않아요([Neon 글](https://neon.com/blog/handle-pii-staging-databases)).
  - 운영 연결 문자열은 Preview에 넣지 않아요.
- **Neon Marketplace 연동**([Vercel Marketplace Neon](https://vercel.com/marketplace/neon)): 어떤 환경(Production·Preview·Development)에 어떤 DB의 변수를 넣는지 TODO(확인 필요).
  - 그래서 첫 배포 전에 Vercel 환경변수 화면에서 변수마다 대상 환경과 가리키는 Neon 프로젝트·브랜치를 확인해요([환경변수 관리 문서](https://vercel.com/docs/environment-variables/managing-environment-variables)).
  - 승인 전 Production에 연결 문자열이 들어가 있으면 지워요.
- **DB 없는 Preview**([PM_HANDOFF.md '다음 할 일'](PM_HANDOFF.md#다음-할-일) 0.의 1. (a2) 확인용):
  - 공통 Preview 변수·연동 변수가 적용되지 않는 대상에서 **새로** 배포해야 재현돼요. 그 브랜치에만 Preview 변수를 비우는 방법, 또는 연동 없는 별도 Vercel 프로젝트를 써요.
  - 브랜치별 Preview 변수 지정 방법은 [환경변수 문서](https://vercel.com/docs/environment-variables)를 봐요. 정확한 화면: TODO(확인 필요).
  - 기존 배포 다시 띄우기(redeploy)는 옛 변수를 쓸 수 있어요. 변수를 바꾼 뒤에는 새 배포로 확인해요.

## 마이그레이션 적용

**순서**: 검증 대상에 먼저 적용해요. 운영은 [한눈에 보는 순서](#한눈에-보는-순서) ②예요 — 검증 확인이 끝난 뒤, 공개 승인보다 앞, Production 앱 연결보다 앞.

**파일**: `db/migrations/*.sql`을 이름순으로 적용해요.

1. `001_accounts.sql`
2. `002_admin_issued.sql`
3. `002_learner.sql`
4. `003_feedback_handled.sql`

**연결 대상 지정**(비밀이 명령 줄 인수·셸 이력에 남지 않게):

- psql은 앱의 `DATABASE_URL`을 쓰지 않아요.
- 연결 문자열을 psql 명령 인수로 넘기지 않아요. 같은 컴퓨터의 프로세스 목록에 비밀번호가 보일 수 있어요.
- 대신 Neon 콘솔의 연결 정보에서 호스트·역할·DB 이름을 보고 PG* 환경변수로 대상을 정해요.

```sh
export PGHOST=<호스트> PGPORT=5432 PGUSER=<역할> PGDATABASE=<DB 이름> PGSSLMODE=require
```

- `PGSSLMODE=require`: Neon은 SSL 연결을 요구한다고 알려져 있어요([Neon 보안 연결 문서](https://neon.com/docs/connect/connect-securely)). TODO(확인 필요) — 문서의 권장 sslmode 값을 확인해요.
- 비밀번호는 권한 600인 `~/.pgpass` 한 줄, 또는 psql이 묻는 비밀번호 입력 창으로만 넣어요.

```sh
chmod 600 ~/.pgpass
```

`~/.pgpass`에 넣는 줄 모양(자리표시): `<호스트>:5432:<DB 이름>:<역할>:<비밀번호>`

- `PGPASSWORD`를 명령 줄에 쓰지 않아요.
- CI도 같은 PG* 변수 방식이에요(`.github/workflows/ci.yml` Migrations 단계, 임시 DB).

**적용 전 확인**: 접속한 호스트·DB가 Neon 콘솔에서 의도한 프로젝트·브랜치·DB인지 맞춰 봐요. 결과 값은 어디에도 옮겨 적지 않아요.

```sh
psql -c '\conninfo'
```

(또는 `psql -c 'SELECT current_database()'`)

**적용**: 파일마다 하나씩, 대상은 위 PG* 변수예요.

```sh
psql -v ON_ERROR_STOP=1 --single-transaction -f db/migrations/<파일>
```

- `--single-transaction`이라 한 파일이 통째로 한 트랜잭션이에요. 중간에 실패하면 그 파일은 하나도 적용되지 않아요.
- 지금 파일들에는 자체 BEGIN/COMMIT 트랜잭션 문·CONCURRENTLY가 없어 이 방식이 맞아요(`002_learner.sql`의 BEGIN은 DO 블록 안이에요). 앞으로 그런 문이 든 파일을 더하면 이 절을 고쳐요.
- 실패하면 거기서 멈추고 다음 파일로 가지 않아요.
- 운영에 성공(종료 코드 0)한 파일만 [PM_HANDOFF.md '다음 할 일'](PM_HANDOFF.md#다음-할-일)의 '적용 기록(운영 Neon)'에 `YYYY-MM-DD 파일명 적용`으로 적어요(값·호스트 없이).
- 이미 적용한 파일은 고치지 않아요. 바꿀 게 생기면 새 번호 파일을 더해요.

**끝나면**:

```sh
unset PGHOST PGPORT PGUSER PGDATABASE PGSSLMODE
```

운영 비밀번호 줄은 `~/.pgpass`에서 지워요.

## 관리자 발급

운영 마이그레이션 적용 뒤(②, Production 앱 연결 전) 운영자 컴퓨터에서 해요. 검증 환경에서는 가짜 아이디로 먼저 해 봐요.

```sh
read -rs DATABASE_URL
export DATABASE_URL
export ADMIN_LOGIN_IDS=adminexample
npm run admin-account -- adminexample
unset DATABASE_URL ADMIN_LOGIN_IDS
```

- `read -rs DATABASE_URL`: 연결 문자열을 숨김 입력으로 받아요. 셸 이력에 남지 않아요.
- `export DATABASE_URL`: `scripts/admin-account.mjs`는 `process.env`를 읽으므로 내보내야 자식 프로세스가 읽어요.
- 환경변수는 명령 줄 인수와 달리 다른 사용자의 프로세스 목록에 보이지 않아요.
- 예시 아이디 `adminexample`은 `lib/auth/validate.ts`의 `LOGIN_ID_RE`(영문 소문자·숫자 4~20자)에 맞춘 자리표시예요. 하이픈이 든 아이디는 거부돼요. 실제 아이디는 문서에 적지 않아요.
- 'admin'으로 시작하는 아이디는 공개 가입으로는 못 만들지만, 이 스크립트는 예약어 검사를 하지 않아 발급돼요.
- `ADMIN_LOGIN_IDS`는 ⑤에서 Vercel Production에도 같은 값으로 넣어요.
- 출력된 비밀번호·복구 코드는 그 터미널에서 한 번만 보여요. 저장소·이슈·로그·SUMMARY 어디에도 남기지 않아요.
- 자세한 규칙(일반 계정 거부, `--reset`)은 [ORCH_MANUAL.md '관리자 계정 발급' 항목](ORCH_MANUAL.md#db-마이그레이션과-학습-기록-api)을 봐요.

## 배포 뒤 바로 볼 것

- ⓐ DB 없는 배포의 /login 제목이 '지금은 저장 기능을 준비 중이에요'인지 봐요(`lib/status-text.ts` saveUnavailable).
- ⓑ DB 변수가 있는 Preview에서 /login에 폼이 보이는 건 `DATABASE_URL` 값이 있다는 뜻일 뿐이에요. `isSaveAvailable`은 값 유무만 보고, DB 연결 성공을 뜻하지 않아요. 실제 연결 확인은 [PM_HANDOFF.md '다음 할 일'](PM_HANDOFF.md#다음-할-일) 0.의 1.처럼 가짜 계정 가입·로그인이 성공해야 해요.
- ⓒ SEO: 다음 세 가지가 모두 같은 origin으로 시작하는지 봐요.
  - 레슨 주소 하나(예: /learn/<레슨 id>)의 HTML 속 `<link rel="canonical">`
  - /sitemap.xml의 `<loc>`
  - /robots.txt의 'Sitemap:' 줄
  - 비교 기준은 도메인 문자열 그대로가 아니라 `lib/seo.ts` `siteOrigin`이 정규화한 값이에요('https://' + 운영 도메인의 origin, 끝 '/' 없음).

## 되돌리기

Production 계정 기능을 급히 막을 때예요.

1. ① Production `DATABASE_URL`을 지우고 **새 배포**를 만들어요. 새 배포의 계정 화면은 준비 중 안내로 바뀌어요(DB 데이터는 그대로).
2. ② 그러나 이전 배포(배포별 고유 주소)는 옛 환경변수를 그대로 가지고 있어 계속 DB에 붙을 수 있어요. 둘 중 하나를 해요.
   - 이전 배포 주소 접근 차단(Deployment Protection 등 — 정확한 메뉴는 TODO(확인 필요))
   - Neon에서 그 연결에 쓴 DB 역할 비밀번호를 바꿔(자격 증명 폐기) 옛 연결 문자열을 무효로 만들어요([비밀 교체 문서](https://vercel.com/docs/environment-variables/rotating-secrets)).
3. ③ 확인: 새 Production 주소의 /login이 준비 중 안내인지, 이전 배포 주소에서 로그인 시도가 막히는지(차단 또는 오류) 봐요.

새 연결 문자열은 다시 공개할 때만 Production에 넣어요.
