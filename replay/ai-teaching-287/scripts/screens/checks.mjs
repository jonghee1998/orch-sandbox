// 화면 테스트(run.mjs)가 쓰는 순수 함수. 브라우저·서버 없이 tests/screens.test.mjs에서 검사해요.
import { aiName, aiPlanUnverified, aiWithPlan } from '../../lib/lesson-page.ts';
import { parseAiQuery, practiceChoice } from '../../lib/lesson-view.ts';
import { practiceNoteReasons } from '../../lib/practice-note.ts';
import { UI_TEXT } from '../../lib/ui-text.ts';
import { detailItems } from '../../components/DiagramExploreView.ts';
import { displayUnverified } from '../../lib/unverified.ts';

/**
 * 레슨 데이터·수준·ai 쿼리로 실습 블록 기대 목록을 계산해요(practiceChoice와 같은 규칙 — 고른 AI 하나만).
 * picked는 실습 칸 탭에서 고른 AI(브라우저에 기억한 값, 없으면 처음 고른 AI).
 * 각 항목: ai, title(aiWithPlan 글자), via(글자 또는 null), noteCount(0 또는 1), reasons(안내 이유 또는 null),
 * tabs(AI 고르기 탭 글자 — 고른 실제 AI가 둘 이상일 때만). ai 쿼리가 틀리면 빈 목록(화면은 저장값을 따라가요).
 */
export function expectedPracticeBlocks(lesson, level, aiQuery, providers, picked = null) {
  const profile = parseAiQuery(aiQuery, providers);
  if (!profile) return [];
  // 형식 3(format 3)은 실습이 모든 수준에 하나예요.
  const practice = lesson.format === 3 ? lesson.practice : lesson.byLevel[level].practice;
  // 형식 3의 실습은 선택이에요. 없으면 실습 칸이 없으니 블록도 0개예요.
  if (!practice) return [];
  const choice = practiceChoice(practice, profile, providers, picked);
  const item = choice.item;
  const reasons = practiceNoteReasons(item, aiPlanUnverified(choice.profile, providers, item.ai));
  return [
    {
      ai: item.ai,
      title: displayUnverified(aiWithPlan(choice.profile, providers, item.ai)).text,
      via: item.ai === 'none' && item.block.via ? `${aiName(item.block.via)} ${UI_TEXT.lesson.via}` : null,
      noteCount: reasons.length > 0 ? 1 : 0,
      reasons: reasons.length > 0 ? reasons.join(' ') : null,
      tabs: choice.tabs.map(aiName),
    },
  ];
}

/** 찍을 두 크기 */
export const SIZES = [
  { name: 'desktop', width: 1280, height: 800 },
  { name: 'mobile', width: 390, height: 844 },
];

/** 찍을 페이지. slug는 파일 이름(desktop-<slug>.png)에 쓰여요. */
export const PAGES = [
  { slug: 'home', path: '/' },
  { slug: 'start', path: '/start' },
  { slug: 'lesson-1-3', path: '/learn/1-3?level=beginner&ai=chatgpt:free', lesson: '1-3' },
  { slug: 'lesson-3-1', path: '/learn/3-1?level=advanced&ai=claude:pro', lesson: '3-1' },
  // 안내 도식(screen): 화면 구조를 가짜 화면 틀 + 번호 설명으로 그려요(5-3 VS Code, 5-7 소스 제어, 5-8 GitHub 저장소).
  { slug: 'lesson-5-3', path: '/learn/5-3?level=beginner&ai=chatgpt:free', lesson: '5-3', screenDiagram: true },
  { slug: 'lesson-5-7', path: '/learn/5-7?level=beginner&ai=chatgpt:free', lesson: '5-7', screenDiagram: true },
  { slug: 'lesson-5-8', path: '/learn/5-8?level=beginner&ai=chatgpt:free', lesson: '5-8', screenDiagram: true },
  // 레슨 본문 v3(시안 docs/design/comp-lesson-v3.html의 8-1): 메타 한 줄·이름표 없는 도입 문단·목차(누르면 소제목으로 이동)·글자 크기.
  { slug: 'lesson-8-1', path: '/learn/8-1?level=beginner&ai=chatgpt:free', lesson: '8-1', v3Layout: true },
  // 장마다 다른 구성(소제목 1개·체크 0개·실수 0개 + 장단점·따라 하기·준비물·시크릿 키 블록): 실제 레슨이 아직 안 쓰는 블록이라
  // 8-1 화면을 연 뒤 본문 자리에 픽스처(scripts/screens/v3-guide-fixture.mjs)를 그려 넣고 찍어요(목차·체크·실수 칸 없음, 화면 폭 안).
  { slug: 'lesson-v3-guide', path: '/learn/8-1?level=beginner0&ai=none', v3Guide: true },
  // AI를 둘 고르면 실습 칸 맨 위에 AI 고르기 탭이 생기고 실습은 하나만 보여요(처음엔 처음 고른 AI).
  { slug: 'lesson-1-3-two-ai', path: '/learn/1-3?level=beginner&ai=chatgpt:free,claude:free', practiceTabs: ['ChatGPT', 'Claude'] },
  // 계정 화면은 DB 없이 보이는 '입력 폼 상태'만 찍어요(복구 코드 표시 상태는 API·DB가 필요).
  { slug: 'signup', path: '/signup', account: 'signup' },
  { slug: 'login', path: '/login', account: 'login' },
  { slug: 'about', path: '/about' },
  { slug: 'glossary', path: '/glossary' },
  { slug: 'progress', path: '/progress' },
];

/**
 * 로그인이 필요한 화면 이동 검사(캡처 아님 — PAGES 장수에 넣지 않아요).
 * 비로그인(쿠키 없음, DB 없음)으로 from에 가면 to로 옮겨져야 해요.
 */
export const LOGIN_REDIRECTS = [{ from: '/me', to: '/login?next=/me' }];

/**
 * 화면 검사용 next start에 넘길 DATABASE_URL. 이미 있으면 그대로, 없으면 연결되지 않는 자리 표시 주소예요
 * (계정 화면이 '저장 기능 준비 중' 안내 대신 입력 폼을 그리게). 화면 검사는 세션 쿠키를 쓰지 않아 DB에 닿지 않아요.
 */
export const SCREENS_DB_PLACEHOLDER = 'postgres://127.0.0.1:9/screens-placeholder';

/**
 * 레슨 전체 실습 블록 순회를 몇 갈래로 나눠 돌지. 검사 수는 그대로, 레슨을 갈래마다 하나씩 가져가 동시에 열어요.
 * SCREENS_WORKERS(1 이상 정수)가 있으면 그 값, 없으면 CPU 수(최대 4). 1이면 예전처럼 한 줄로 돌아요.
 */
export const LESSON_WORKERS_MAX = 4;
export function lessonWorkers(env, cpus) {
  const v = Number(env?.SCREENS_WORKERS);
  if (Number.isInteger(v) && v >= 1) return v;
  const c = Number.isInteger(cpus) && cpus >= 1 ? cpus : 1;
  return Math.min(LESSON_WORKERS_MAX, c);
}

export function screensDatabaseUrl(env) {
  const url = env?.DATABASE_URL;
  return typeof url === 'string' && url.trim() ? url : SCREENS_DB_PLACEHOLDER;
}

/** 브라우저가 도착한 주소가 기대한 로그인 이동(경로 + next 값)과 같은지. 쿼리 인코딩 차이(%2F)는 같게 봐요. */
export function isLoginRedirect(finalUrl, expected) {
  let got;
  let want;
  try {
    got = new URL(finalUrl);
    want = new URL(expected, got.origin);
  } catch {
    return false;
  }
  if (got.pathname !== want.pathname) return false;
  return got.searchParams.get('next') === want.searchParams.get('next');
}

/** 모든 페이지의 상단 바 로그인 표시가 부르는 주소 */
export const ME_PATH = '/api/auth/me';

/** 화면 검사 중 /api/auth/me 응답이 'DB 없이 로그인 안 함'(200, user: null)인지 */
export function isLoggedOutMe(status, body) {
  return status === 200 && !!body && typeof body === 'object' && 'user' in body && body.user === null;
}

/**
 * 로그인한 상태의 상단 바 넘침 검사용 가짜 /api/auth/me 응답.
 * 이름은 허용 최대 길이(20자)의 한글이에요. 화면 검사에서 브라우저 요청을 가로채 돌려줘요(DB 없음).
 */
export const LONG_NAME_ME = { user: { loginId: 'sample01', displayName: '가나다라마바사아자차카타파하가나다라마바' } };

/** 페이지에서 이 경로로 로그인 상태(긴 이름)의 상단 바를 확인해요. */
export const LONG_NAME_PAGES = ['/', '/learn/1-3?level=beginner&ai=chatgpt:free'];

/**
 * '내 AI' 시트 흐름 검사(캡처는 PAGES 장수와 따로 sheet 한 장씩).
 * 공유 쿼리가 있는 레슨 주소에서 시트로 저장하면 주소에서 쿼리가 빠지고 저장값이 보여야 해요.
 * 시작 쿼리(advanced·Claude Pro)와 다른 값(beginner·ChatGPT 무료)으로 바꿔 저장해요.
 */
export const SHEET_FLOW = {
  slug: 'sheet',
  lesson: '1-3',
  from: '/learn/1-3?level=advanced&ai=claude:pro',
  startLevel: 'advanced',
  saveLevel: 'beginner',
  remove: 'claude',
  add: 'chatgpt',
  addPlan: 'free',
  next: '/learn/1-4',
};

/**
 * 시트 상자가 크기별 자리에 있는지: 데스크톱은 오른쪽 끝에 붙은 세로 패널(화면보다 좁음),
 * 모바일은 화면 아래에 붙고 폭을 다 쓰는 패널. viewport는 { width, height }.
 */
export function sheetPlacement(box, viewport, sizeName) {
  if (!box || !viewport) return false;
  const near = (a, b) => Math.abs(a - b) <= 2;
  if (sizeName === 'desktop') {
    return near(box.right, viewport.width) && near(box.top, 0) && near(box.bottom, viewport.height) && box.width < viewport.width / 2;
  }
  return near(box.left, 0) && near(box.right, viewport.width) && near(box.bottom, viewport.height) && box.top > 0;
}

/**
 * 상자(버튼 등)가 화면(폭·높이) 안에 다 보이는지. 시트 아래 저장·보내기 버튼 줄이
 * 화면 아래로 밀려 잘리지 않았는지 볼 때 써요. 크기가 0인 상자(숨김)는 보이지 않는 것으로 봐요.
 */
export function boxInViewport(box, viewport) {
  if (!box || !viewport) return false;
  const vals = [box.left, box.top, box.right, box.bottom, viewport.width, viewport.height];
  if (!vals.every(Number.isFinite)) return false;
  if (box.right - box.left <= 0 || box.bottom - box.top <= 0) return false;
  return box.left >= 0 && box.top >= 0 && box.right <= viewport.width && box.bottom <= viewport.height;
}

/**
 * 모바일 하단 탭 검사. cells: 칸마다 { box, hasIcon, label }.
 * 4칸, 칸마다 아이콘+글자, 칸 높이 44px 이상, 모두 화면 안이면 빈 배열(문제 없음).
 */
export function bottomTabsProblems(cells, viewport) {
  const out = [];
  if (!Array.isArray(cells) || cells.length !== 4) return [`칸 ${Array.isArray(cells) ? cells.length : 0}개(4개여야 해요)`];
  cells.forEach((c, i) => {
    const name = c?.label || `${i + 1}번째 칸`;
    if (!c?.hasIcon) out.push(`${name}: 아이콘 없음`);
    if (!c?.label) out.push(`${i + 1}번째 칸: 글자 없음`);
    if (!boxInViewport(c?.box, viewport)) out.push(`${name}: 화면 밖`);
    else if (c.box.bottom - c.box.top < 44) out.push(`${name}: 높이 ${Math.round(c.box.bottom - c.box.top)}px(44px 이상)`);
  });
  return out;
}

/** 상단 바 항목 상자가 화면 폭 안에 들어오는지 */
export function boxInside(box, viewportWidth) {
  return !!box && Number.isFinite(box.left) && Number.isFinite(box.right) && box.left >= 0 && box.right <= viewportWidth;
}

/**
 * 위쪽 바 상태 캡처(PAGES 장수와 따로). 크기마다 네 상태를 새 컨텍스트에서 열고 한 장씩 찍어요(header-<크기>-<slug>.png).
 * DB는 없어요: 로그인 상태는 /api/auth/me·/api/me/*를 page.route 가짜 응답으로 돌려줘요(운영 DB 접근 없음).
 * 이름·아이디는 모두 지어낸 값이에요.
 * - me: 가짜 /api/auth/me 응답(null이면 가로채지 않음 → DB 없이 200 user:null)
 * - storage: 미리 넣을 localStorage('ait:' 키 → 값)
 * - expect: 보여야 할 것 — account('login' | 'user'), admin(관리 링크), ais(알약 접근 이름에 들어갈 AI 이름)
 */
export const HEADER_USER_ME = { user: { loginId: 'sample02', displayName: '가나다라마바사아자차' }, admin: false };
export const HEADER_ADMIN_ME = { user: { loginId: 'admin-sample', displayName: '관리자예시' }, admin: true };
export const HEADER_TWO_AIS = {
  level: 'beginner',
  ais: [
    { ai: 'chatgpt', plan: 'plus' },
    { ai: 'claude', plan: 'free' },
  ],
  updatedAt: '2026-01-01T00:00:00.000Z',
};

export const HEADER_STATES = [
  { slug: 'guest', label: '비로그인', me: null, storage: {}, expect: { account: 'login', admin: false, ais: [] } },
  { slug: 'user', label: '로그인 일반 계정(긴 이름)', me: HEADER_USER_ME, storage: {}, expect: { account: 'user', admin: false, ais: [] } },
  { slug: 'admin', label: '로그인 관리자', me: HEADER_ADMIN_ME, storage: {}, expect: { account: 'user', admin: true, ais: [] } },
  {
    slug: 'two-ais',
    label: "'내 AI' 두 개(ChatGPT Plus·Claude 무료)",
    me: null,
    storage: { 'ait:profile': HEADER_TWO_AIS },
    expect: { account: 'login', admin: false, ais: ['ChatGPT', 'Claude'] },
  },
];

/**
 * 상태마다 여는 경로. 첫 경로(하단 탭 있는 레슨)에서 캡처하고, 둘째(하단 탭 없는 약관 — 상단 바에 의견 아이콘까지 있는 가장 붐비는 머리)는
 * 넘침 검사만 해요. 레슨은 쿼리 없이 열어 저장한 '내 AI'가 알약에 보이게 해요.
 */
export const HEADER_PATHS = ['/learn/1-3', '/privacy'];

/** 넘침 검사에 쓰는 위쪽 바 항목 선택자(보이는 것만 재요). '내 AI' 알약·'바꾸기'는 위쪽 바에 없어요. */
export const HEADER_ITEMS =
  'header.mast .brand, header.mast button.pill, header.mast button.change, header.mast [data-feedback-entry], header.mast a.who, header.mast a.who-icon, header.mast a.admin-link';

/** 넘침 검사에 쓰는 위쪽 바 묶음 선택자(scrollWidth ≤ clientWidth) */
export const HEADER_BOXES = ['header.mast', 'header.mast .mast-in', 'header.mast .me'];

export function headerShotName(size, slug) {
  return `header-${size}-${slug}.png`;
}

/**
 * 위쪽 바 넘침 판정. containers: [{ sel, scrollWidth, clientWidth }], items: [{ cls, left, right }], viewportWidth.
 * 문제 목록(글자)을 돌려줘요. 빈 배열이면 통과. 잰 값이 없거나 숫자가 아니면 문제로 봐요.
 */
export function headerOverflowProblems(containers, items, viewportWidth) {
  const problems = [];
  if (!Array.isArray(containers) || containers.length === 0) problems.push('묶음을 못 잼');
  for (const c of containers ?? []) {
    if (!c || !Number.isFinite(c.scrollWidth) || !Number.isFinite(c.clientWidth) || c.clientWidth <= 0) problems.push(`${c?.sel ?? '?'} 못 잼`);
    else if (c.scrollWidth > c.clientWidth) problems.push(`${c.sel} 넘침(${c.scrollWidth}>${c.clientWidth})`);
  }
  if (!Array.isArray(items) || items.length === 0) problems.push('항목을 못 잼');
  for (const b of items ?? []) {
    if (!boxInside(b, viewportWidth)) problems.push(`${b?.cls ?? '?'} 화면 밖(${Math.round(b?.left)}~${Math.round(b?.right)}px)`);
  }
  return problems;
}

export const LEVEL_KEYS = ['beginner0', 'beginner', 'intermediate', 'advanced'];

export function shotName(size, slug) {
  return `${size}-${slug}.png`;
}

/**
 * 문서 폭이 설정한 화면 폭(viewport, 예: 390)보다 넓으면 가로 스크롤이 생겨요.
 * window.innerWidth와 비교하면 안 돼요: 모바일(isMobile) 창에서는 넘치는 내용에 맞춰
 * innerWidth도 같이 커져서 넘침을 놓쳐요. 그래서 고정된 설정 폭과 비교해요.
 */
export function hasHorizontalScroll(docWidth, viewportWidth) {
  if (!Number.isFinite(docWidth) || !Number.isFinite(viewportWidth) || viewportWidth <= 0) return true;
  return docWidth > viewportWidth;
}

/** 브라우저에서 잰 폭들 중 가장 넓은 값(문서 폭) */
export function documentWidth(widths) {
  const nums = (widths ?? []).filter((n) => Number.isFinite(n));
  return nums.length ? Math.max(...nums) : NaN;
}

/** 넘침 판정이 실제 브라우저에서 동작하는지 먼저 확인하는 시험 페이지 */
export const OVERFLOW_PROBE = {
  wide:
    '<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"></head>' +
    '<body style="margin:0"><div style="width:2000px;height:20px">넓은 칸</div></body></html>',
  fit:
    '<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"></head>' +
    '<body style="margin:0"><div style="width:100%;height:20px">맞는 칸</div></body></html>',
};

/** 레슨 1-3 수준별 주소(AI는 chatgpt:free로 고정) */
export function levelPath(lessonId, level, ai = 'chatgpt:free') {
  return `/learn/${lessonId}?level=${level}&ai=${ai}`;
}

/** 레슨 데이터에서 수준별 explain[0](화면의 lede). 형식 3에는 lede가 없어 빈 글이에요(levelSignals를 써요). */
export function expectedLedes(lesson) {
  return Object.fromEntries(LEVEL_KEYS.map((lv) => [lv, lesson.byLevel?.[lv]?.explain?.[0] ?? '']));
}

/**
 * 수준을 바꿨을 때 화면에서 확인할 글.
 * - 옛·새 형식: { lede } — 그 수준 explain[0]이 p.lede로 보여요.
 * - 형식 3(format 3): lede가 없어요. { sections: {show, hide}, terms: {show, hide} }
 *   sections는 본문 소제목(.lv3 .v3-sec 제목): 그 수준에 보이는 소제목은 show, 다른 수준에만 있는 소제목('조금 더')은 hide.
 *   terms는 본문 용어 풀이(.lv3 .v3-terms): 왕초보만 show, 나머지 수준은 hide.
 *   용어사전(모바일에서 본문 안에 보임)에도 같은 풀이 문장이 있을 수 있어 main 전체가 아니라 이 두 본문 요소만 봐요.
 *   보통·숙련자처럼 차이가 없는 수준은 같은 값이에요.
 */
export function levelSignals(lesson) {
  if (lesson.format !== 3) {
    const ledes = expectedLedes(lesson);
    return Object.fromEntries(LEVEL_KEYS.map((lv) => [lv, { lede: ledes[lv] }]));
  }
  const sections = Array.isArray(lesson.sections) ? lesson.sections : [];
  const visible = (s, lv) => !Array.isArray(s.levels) || s.levels.includes(lv);
  const plains = (list) => list.flatMap((s) => (Array.isArray(s.terms) ? s.terms.map((t) => t.plain) : []));
  return Object.fromEntries(
    LEVEL_KEYS.map((lv) => {
      const mine = sections.filter((s) => visible(s, lv));
      const others = sections.filter((s) => !visible(s, lv));
      const terms = plains(mine);
      return [
        lv,
        {
          sections: { show: mine.map((s) => s.title), hide: others.map((s) => s.title) },
          terms: lv === 'beginner0' ? { show: terms, hide: [] } : { show: [], hide: terms },
        },
      ];
    }),
  );
}

/** '다시 보기 권장'의 바뀐 점 항목 날짜(YYYY-MM-DD)가 최신순(같은 날은 허용)인지 */
export function changesNewestFirst(dates) {
  return Array.isArray(dates) && dates.every((d, i) => i === 0 || d <= dates[i - 1]);
}

/** 화면에 보이는 글자와 비교하기 위해 공백을 하나로 줄여요. */
export function normalizeText(s) {
  return String(s ?? '').replace(/\s+/g, ' ').trim();
}

/**
 * 도식 칸들(.dg-col)의 상자로 배치 방향을 판정해요.
 * 모두 같은 줄(top 차이 < 4px)에서 왼쪽→오른쪽이면 'horizontal',
 * 모두 같은 열(left 차이 < 4px)에서 위→아래면 'vertical', 그 밖은 'unknown'.
 */
export function layoutDirection(boxes) {
  if (!Array.isArray(boxes) || boxes.length < 2) return 'unknown';
  const sameRow = boxes.every((b) => Math.abs(b.y - boxes[0].y) < 4);
  const sameCol = boxes.every((b) => Math.abs(b.x - boxes[0].x) < 4);
  const increasing = (key) => boxes.every((b, i) => i === 0 || b[key] > boxes[i - 1][key]);
  if (sameRow && increasing('x')) return 'horizontal';
  if (sameCol && increasing('y')) return 'vertical';
  return 'unknown';
}

/** 크기별로 기대하는 도식 방향 */
export function expectedDirection(sizeName) {
  return sizeName === 'desktop' ? 'horizontal' : 'vertical';
}

/**
 * 홈 진도 검사(4단계). 크기마다 다섯 상태를 새 브라우저 창(컨텍스트)에서 열고 한 장씩 찍어요(PAGES 장수와 따로).
 * DB는 없어요: 로그인 상태는 page.route 가짜 응답(/api/auth/me·/api/me/profile·/api/me/progress), 로그인 전은 localStorage.
 * - storage: 미리 넣을 localStorage('ait:' 키 → 값)
 * - account: 가짜 로그인 응답에 쓸 { profile, progress }
 * - blockStorage: localStorage 접근 자체가 오류(설정에서 막힘)
 * - expect: 'continue'면 href(이어서 하기)와 1모듈 진도 글자, 'start'면 '시작하기'(/start)
 */
export const HOME_SURVEY = { level: 'beginner', ais: [{ ai: 'chatgpt', plan: 'free' }], updatedAt: '2026-01-01T00:00:00.000Z' };
export const HOME_SEEN = {
  '1-1': { seenAt: '2026-01-02T00:00:00.000Z', doneAt: null },
  '1-2': { seenAt: '2026-01-03T00:00:00.000Z', doneAt: null },
};

/** 모듈 1의 레슨 수를 넣어 다섯 상태를 만들어요. */
export function homeFlows(module1Total) {
  const seenText = `2/${module1Total}`;
  return [
    {
      slug: 'home-local',
      label: '비로그인 + 브라우저에 설문·1-1·1-2 seen',
      storage: { 'ait:profile': HOME_SURVEY, 'ait:progress': HOME_SEEN },
      expect: { action: 'continue', href: '/learn/1-2', module1: seenText },
    },
    {
      slug: 'home-account',
      label: '로그인(가짜 응답) + 계정에 같은 기록',
      account: { profile: HOME_SURVEY, progress: HOME_SEEN },
      expect: { action: 'continue', href: '/learn/1-2', module1: seenText },
    },
    {
      slug: 'home-fresh',
      label: '설정만 있고 레슨 안 봄',
      storage: { 'ait:profile': HOME_SURVEY },
      expect: { action: 'continue', href: '/learn/1-1', module1: `0/${module1Total}` },
    },
    { slug: 'home-new', label: '설정 없음', storage: {}, expect: { action: 'start', href: '/start' } },
    { slug: 'home-blocked', label: 'localStorage 막힘', blockStorage: true, expect: { action: 'start', href: '/start' } },
  ];
}

/**
 * 내용 변경 표시 검사(6단계). 크기마다 두 상태를 새 컨텍스트에서 열고 한 장씩 찍어요(로그인 전, localStorage만).
 * 실제 레슨의 updates 날짜(2026-12-04)보다 이른 진도·startedAt을 넣어요:
 * - updates-news: 홈 '새 소식' — 1-1만 봤고 시작이 12월 1일 → 그 뒤 추가(added)된 안 본 레슨이 카드로 보여요.
 * - updates-review: 끝낸 레슨 1-1 — 12월 1일에 보고 끝냄 → 그 뒤 중요 변경(major)이라 '다시 보기 권장'.
 */
export const UPDATES_STARTED_AT = '2026-12-01T03:00:00.000Z';
export const UPDATES_PROGRESS = { '1-1': { seenAt: '2026-12-01T03:00:00.000Z', doneAt: '2026-12-01T03:20:00.000Z' } };

/** 한국 날짜(YYYY-MM-DD) */
function kstDay(iso) {
  return new Date(Date.parse(iso) + 9 * 3600 * 1000).toISOString().slice(0, 10);
}

/** 실제 레슨 목록에서 홈 '새 소식'에 나와야 할 레슨 id(lib/lesson-updates.ts homeNews와 같은 규칙, 순서 무시) */
export function expectedNewsIds(lessons, progress, startedAt) {
  if (!startedAt) return [];
  const since = kstDay(startedAt);
  return lessons
    .filter((l) => !(progress[l.id]?.seenAt || progress[l.id]?.doneAt))
    .filter((l) => (l.updates ?? []).some((u) => u.level === 'added' && u.date > since))
    .map((l) => l.id)
    .sort();
}

export function updateFlows() {
  const storage = { 'ait:profile': HOME_SURVEY, 'ait:progress': UPDATES_PROGRESS, 'ait:started-at': UPDATES_STARTED_AT };
  return [
    { slug: 'updates-news', label: "홈 '새 소식'", path: '/', storage, expect: { news: true } },
    { slug: 'updates-review', label: "끝낸 레슨 1-1 '다시 보기 권장'", path: '/learn/1-1', storage, expect: { notice: 'review' } },
  ];
}

/** 화면에서 읽은 홈 단추·진도({action, href, module1})가 기대와 같은지 */
export function homeMatches(got, expect) {
  if (!got || got.action !== expect.action || got.href !== expect.href) return false;
  if (expect.action === 'continue') return got.module1 === expect.module1;
  return got.module1 === null;
}

/**
 * '의견 보내기' 진입점 검사(캡처 없음 — PAGES 장수와 따로). 화면 틀별 대표 경로에서
 * 보이는 진입점(레슨 '이해 안 돼요' 버튼은 빼고)이 정확히 하나이고 그 종류가 기대와 같은지, 눌러서 시트가 열리는지 봐요.
 * mobile: 하단 탭이 있는 PageFrame은 'tabs'(하단 탭 넷째 칸), 나머지는 'header-mobile'(상단 바 아이콘 버튼).
 * /me는 로그인이 필요해 CI에서 못 열어요 — tests/feedback-sheet.test.mjs 렌더 테스트와 PM_HANDOFF 눈 확인으로 대신해요.
 */
export const FEEDBACK_ENTRY_PAGES = [
  { path: '/', frame: 'PageFrame', mobile: 'tabs' },
  { path: '/learn/1-3', frame: 'PageFrame', mobile: 'tabs' },
  { path: '/login', frame: 'AccountShell', mobile: 'header-mobile' },
  { path: '/privacy', frame: 'LegalDocView', mobile: 'header-mobile' },
  { path: '/start', frame: 'start', mobile: 'header-mobile' },
];

/**
 * 본문 글자 버튼(entry 'inline') 검사 — 상단 바·하단 탭 진입점 수에는 세지 않아요.
 * - main: 기본 서버(빌드 결과)의 소개·404(AccountShell). 상단 바 진입점도 크기별로 정확히 하나여야 해요.
 * - saveUnavailable: DATABASE_URL을 빈 값으로 띄운 두 번째 서버의 /login(저장 준비 중 안내, AccountShell).
 * - error: 오류 화면 fixture 서버(scripts/screens/error-fixture). 같은 제목이라 body 표시로 경계를 구분해요 —
 *   /boom은 그룹 layout 안의 app/error.tsx(body[data-fixture-root="main"] 남음),
 *   /layout-boom은 app/global-error.tsx(직접 그린 html·body라 data-fixture-root 없음). StatusShell 머리에는 진입점이 없어요.
 * shot: 크기별로 404 한 장, 오류 화면 한 장만 찍어요.
 */
export const INLINE_FEEDBACK_PAGES = {
  main: [
    { path: '/about', frame: 'about', mobile: 'header-mobile' },
    { path: '/no-such-page', frame: 'not-found', mobile: 'header-mobile', shot: 'not-found' },
  ],
  saveUnavailable: [{ path: '/login', frame: 'save-unavailable', mobile: 'header-mobile' }],
  error: [
    { path: '/boom', frame: 'app/error', fixtureRoot: 'main', shot: 'error' },
    { path: '/layout-boom', frame: 'app/global-error', fixtureRoot: null },
  ],
};

/** 오류 화면 fixture 결과가 기대한 경계인지: 제목이 같고, body 표시가 기대(main 남음 / 없음)와 같아야 해요. */
export function errorBoundaryOk(seen, page, title) {
  return !!seen && seen.title === title && seen.fixtureRoot === page.fixtureRoot;
}

/**
 * 두 번째(저장 준비 중)·세 번째(오류 fixture) next 서버의 env. process.env를 펼치지 않고 꼭 필요한 값만 담아요 —
 * 자리 표시 DB 주소·다른 비밀 값은 넘기지 않아요. DATABASE_URL은 빈 문자열로 '정의'해서,
 * Next가 프로젝트 폴더의 .env* 파일 값으로 채우지 못하게 해요(이미 정의된 값은 덮어쓰지 않아요).
 */
export function isolatedServerEnv(env) {
  const out = { NODE_ENV: 'production', NEXT_TELEMETRY_DISABLED: '1', DATABASE_URL: '' };
  for (const k of ['PATH', 'HOME', 'TMPDIR']) if (typeof env?.[k] === 'string' && env[k]) out[k] = env[k];
  return out;
}

/** 크기별로 보여야 할 진입점 종류(data-feedback-entry 값) */
export function expectedFeedbackEntry(sizeName, page) {
  return sizeName === 'desktop' ? 'header' : page.mobile;
}

/** 화면에서 읽은 보이는 진입점 목록이 기대(정확히 하나)와 같은지 */
export function feedbackEntryOk(visible, want) {
  return Array.isArray(visible) && visible.length === 1 && visible[0] === want;
}

/**
 * 의견 시트 캡처(PAGES 장수와 따로, 크기별 목록). path에서 entry 버튼으로 열고 한 장씩 찍어요.
 * - 데스크톱: 상단 바 버튼으로 연 시트, 레슨 '이해 안 돼요'로 연 시트
 * - 모바일: 하단 탭 넷째 칸로 연 시트(홈), 상단 바 모바일 버튼으로 연 시트(하단 탭 없는 /login), 레슨 버튼으로 연 시트
 */
export function feedbackShots(sizeName) {
  if (sizeName === 'desktop') {
    return [
      { slug: 'feedback-header', path: '/learn/1-3', entry: 'header' },
      { slug: 'feedback-lesson', path: '/learn/1-3', entry: 'lesson' },
    ];
  }
  return [
    { slug: 'feedback-tabs', path: '/', entry: 'tabs' },
    { slug: 'feedback-header', path: '/login', entry: 'header-mobile' },
    { slug: 'feedback-lesson', path: '/learn/1-3', entry: 'lesson' },
  ];
}

/**
 * 의견 보내기 흐름(레슨 버튼): 저장값(브라우저 ait:profile)과 다른 공유 쿼리로 레슨을 열고 '이해 안 돼요'로 열어요.
 * 첫 전송은 가짜 429 → 오류 문구·입력 유지, 다시 보내면 가짜 201 → '고마워요'. 보낸 본문의 level·ai는 쿼리 값이어야 해요.
 */
export const FEEDBACK_FLOW = {
  path: '/learn/1-3?level=advanced&ai=claude:pro',
  saved: { level: 'beginner', ais: [{ ai: 'chatgpt', plan: 'free' }], updatedAt: '2026-01-01T00:00:00.000Z' },
  body: '예시 문장이 잘 이해되지 않아요.',
  expect: { kind: 'confused', page: '/learn/1-3', lessonId: '1-3', level: 'advanced', ai: 'claude', levelLabel: '숙련자', aiLabel: 'Claude' },
};

// ── 도식 칸 설명(detail) 클릭 검사 ──
// 하이드레이션되는 진짜 레슨 페이지에서 칸 버튼을 눌러 봐요(v3Guide 픽스처는 정적 HTML이라 클릭 검사에 못 써요).
// 캡처는 PAGES와 따로 크기마다 한 장(desktop-/mobile-diagram-detail.png)이라 PAGES 30장 단언은 그대로예요.

/** 클릭 검사에 쓰는 실제 레슨(1-3: 첫 소제목의 요청 → 서버 → 응답 흐름 도식) */
export const DIAGRAM_DETAIL = { lesson: '1-3', path: '/learn/1-3', slug: 'diagram-detail' };

/** 크기별 펼친 상태 캡처(PAGES 장수와 따로, 크기마다 같은 목록) */
export function diagramDetailShots() {
  return [{ slug: DIAGRAM_DETAIL.slug, path: DIAGRAM_DETAIL.path }];
}

/**
 * 레슨의 첫 아이콘 도식에서 누를 칸을 골라요. 화면 순서(detailItems — 화면과 같은 규칙)로 detail 있는 칸만.
 * 결과: { items: [{key,label,detail}], first, second } — 첫 칸을 열고, 둘째 칸으로 바꾸고, 둘째 칸을 다시 눌러 닫아요.
 * 아이콘 도식이 없거나 detail 칸이 2개 미만이면 null(검사 실패로 다뤄요).
 */
export function diagramDetailPlan(lesson) {
  const d = (lesson?.sections ?? []).map((s) => s.diagram).find((x) => x && Array.isArray(x.nodes));
  if (!d) return null;
  const items = detailItems(d);
  if (items.length < 2) return null;
  return { items, first: items[0], second: items[1] };
}

/**
 * 버튼들의 펼침 상태가 기대와 같은지: openLabel 칸만 aria-expanded=true(null이면 모두 false).
 * buttons: [{ label, expanded }] — label은 버튼 aria-label, expanded는 aria-expanded 글자('true'|'false')나 불리언.
 */
export function detailExpandedOk(buttons, openLabel) {
  if (!Array.isArray(buttons) || buttons.length === 0) return false;
  const on = buttons.filter((b) => b.expanded === true || b.expanded === 'true').map((b) => b.label);
  return openLabel === null ? on.length === 0 : on.length === 1 && on[0] === openLabel;
}

/** 버튼 이름 목록이 고른 칸과 같은 순서인지(화면 순서 = detailItems 순서) */
export function detailButtonsMatch(labels, plan) {
  if (!plan || !Array.isArray(labels)) return false;
  return JSON.stringify(labels.map(normalizeText)) === JSON.stringify(plan.items.map((it) => normalizeText(it.label)));
}

/** 설명 칸 글이 그 칸의 이름과 detail을 담는지(공백 차이는 무시) */
export function detailPanelShows(panelText, item) {
  if (!item) return false;
  const t = normalizeText(panelText);
  return t.includes(normalizeText(item.label)) && t.includes(normalizeText(item.detail));
}
