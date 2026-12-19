// 화면 검사 범위 고르기. 스텝 PR(base가 통합 브랜치 orch/run-<N>)에서는 바뀐 화면만,
// main으로 가는 PR·base를 모를 때·확실하지 않을 때는 항상 전체(full)를 찍어요.
// decideScope는 순수 함수라 tests/screens-scope.test.mjs에서 브라우저·git 없이 검사해요.
import { execFileSync } from 'node:child_process';
import { A11Y_EXTRA_PAGES } from './a11y.mjs';
import { DIAGRAM_DETAIL, HEADER_STATES, INLINE_FEEDBACK_PAGES, PAGES, SIZES, diagramDetailShots, feedbackShots, homeFlows, updateFlows } from './checks.mjs';

/** app/<이름>/** 가 곧바로 '/<이름>' 한 화면에 대응하는 이름(허용 목록) */
export const SCOPED_APP_DIRS = ['login', 'signup', 'start', 'about', 'glossary', 'progress', 'recover', 'privacy', 'terms'];

/** 쿼리·해시를 뗀 경로 */
function pathnameOf(path) {
  return String(path).split(/[?#]/)[0];
}

/** 화면 검사가 아는 모든 경로(PAGES + A11Y_EXTRA_PAGES, 쿼리 포함 원래 글자) */
function knownPaths(pages, extraPages) {
  return [...pages.map((p) => p.path), ...extraPages];
}

/** 화면과 상관없는 파일: docs/**, tests/**, 모든 *.md */
function isIgnored(file) {
  return file.startsWith('docs/') || file.startsWith('tests/') || file.endsWith('.md');
}

/**
 * 바뀐 파일 목록으로 찍을 화면을 골라요. 위에서부터 먼저 맞는 규칙을 써요.
 * 결과: {mode:'full', reason} | {mode:'scoped', paths, lessons, reason} | {mode:'none', reason}
 * pages·extraPages는 테스트용(기본값은 checks.mjs의 PAGES, a11y.mjs의 A11Y_EXTRA_PAGES).
 */
export function decideScope({ baseRef, changedFiles, forceFull = false, pages = PAGES, extraPages = A11Y_EXTRA_PAGES } = {}) {
  if (forceFull) return { mode: 'full', reason: 'SCREENS_FULL=1' };
  const base = String(baseRef ?? '').trim();
  if (base === '' || base === 'main' || base === 'refs/heads/main') {
    return { mode: 'full', reason: base === '' ? 'base 브랜치 없음' : 'main으로 가는 PR' };
  }
  if (!Array.isArray(changedFiles)) return { mode: 'full', reason: '바뀐 파일 목록을 구하지 못함' };

  const files = changedFiles.map((f) => String(f).trim().replace(/\\/g, '/')).filter((f) => f !== '');
  if (files.some((f) => f.startsWith('scripts/screens/'))) {
    return { mode: 'full', reason: '검사 코드 변경: scripts/screens' };
  }

  const known = knownPaths(pages, extraPages);
  const paths = [];
  const lessons = [];
  for (const file of files) {
    if (isIgnored(file)) continue;
    if (file === 'app/page.tsx') {
      paths.push('/');
      continue;
    }
    const appDir = file.match(/^app\/([^/]+)\/.+$/);
    if (appDir && SCOPED_APP_DIRS.includes(appDir[1])) {
      paths.push(`/${appDir[1]}`);
      continue;
    }
    if (appDir && appDir[1] === 'learn') {
      const learnPaths = pages.map((p) => p.path).filter((p) => p.startsWith('/learn/'));
      if (learnPaths.length === 0) return { mode: 'full', reason: `레슨 화면이 검사 목록에 없음: ${file}` };
      paths.push(...learnPaths);
      continue;
    }
    const lessonFile = file.match(/^content\/lessons\/(\d+)\/(\d+-\d+)\.json$/);
    if (lessonFile && lessonFile[2].startsWith(`${lessonFile[1]}-`)) {
      const id = lessonFile[2];
      lessons.push(id);
      paths.push(...known.filter((p) => pathnameOf(p) === `/learn/${id}`));
      continue;
    }
    return { mode: 'full', reason: `공용 파일: ${file}` };
  }

  const uniquePaths = [...new Set(paths)];
  const uniqueLessons = [...new Set(lessons)];
  // 고른 경로는 모두 검사 목록(쿼리 뗀 경로 기준)에 있어야 해요. 하나라도 없으면 안전하게 전체.
  const knownPathnames = new Set(known.map(pathnameOf));
  const unknown = uniquePaths.find((p) => !knownPathnames.has(pathnameOf(p)));
  if (unknown !== undefined) return { mode: 'full', reason: `검사 목록에 없는 화면: ${unknown}` };

  if (uniquePaths.length === 0 && uniqueLessons.length === 0) {
    return { mode: 'none', reason: '화면에 영향 없는 파일만 바뀜' };
  }
  return {
    mode: 'scoped',
    paths: uniquePaths,
    lessons: uniqueLessons,
    reason: `바뀐 화면만: ${[...uniquePaths, ...uniqueLessons.map((l) => `레슨 ${l}`)].join(', ')}`,
  };
}

/** 기본 명령 실행기: 셸 없이 실행하고 표준 출력을 글자로 돌려줘요. 실패하면 던져요. */
export function defaultExec(cmd, args) {
  return execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

/**
 * base 브랜치와 HEAD 사이에 바뀐 파일 목록. checkout이 depth 1이라 base 커밋을 직접 받아요.
 * baseRef가 없거나 이상하거나 git 명령이 하나라도 실패하면 null(→ 전체 검사).
 */
export function getChangedFiles({ baseRef, exec = defaultExec } = {}) {
  const base = String(baseRef ?? '').trim();
  // 옵션처럼 보이거나 브랜치 이름에 안 쓰는 글자가 있으면 git에 넘기지 않아요.
  if (base === '' || base.startsWith('-') || !/^[\w./-]+$/.test(base)) return null;
  try {
    exec('git', ['fetch', '--depth=1', 'origin', base]);
    const out = exec('git', ['diff', '--name-only', 'FETCH_HEAD', 'HEAD']);
    return String(out ?? '')
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l !== '');
  } catch {
    return null;
  }
}

/** 환경변수(GITHUB_BASE_REF·SCREENS_FULL)를 읽어 범위를 정해요. */
export function resolveScope({ env = process.env, exec = defaultExec } = {}) {
  const baseRef = String(env.GITHUB_BASE_REF ?? '').trim();
  const forceFull = env.SCREENS_FULL === '1';
  // 어차피 전체인 경우에는 git을 부르지 않아요.
  const needsDiff = !forceFull && baseRef !== '' && baseRef !== 'main' && baseRef !== 'refs/heads/main';
  const changedFiles = needsDiff ? getChangedFiles({ baseRef, exec }) : null;
  return decideScope({ baseRef, changedFiles, forceFull });
}

/** run.mjs 첫 줄: '[screens] 범위: full|scoped|none — <이유 또는 경로>' */
export function scopeLine(scope) {
  return `[screens] 범위: ${scope.mode} — ${scope.reason}`;
}

// ── 범위 → 돌릴 검사 묶음 ──

/**
 * run.mjs의 검사 묶음 이름. scoped 규칙(SCOPED_BUNDLE_RULES)이 없는 새 묶음은 기본으로 켜요(안전 쪽).
 * - lessonHtml: 레슨 HTML 크기, allLessons: 레슨 전체 실습 블록 순회(둘 다 lessons의 레슨만)
 * - firstLoad: 첫 화면 요청 수(고른 PAGES만)
 * - sheet·homeFlows·updateFlows·feedback·headerStates·longName: 홈('/')을 고를 때만
 * - loginRedirects·entryGate·saveUnavailable: 로그인('/login')을 고를 때만(saveUnavailable은 두 번째 서버)
 * - inlineFeedback·errorFixture: 본문 의견 버튼·오류 화면 fixture(세 번째 서버) — full에서만
 * - diagramDetail: 도식 칸 설명 클릭 검사(실제 레슨 DIAGRAM_DETAIL) — 그 레슨 화면이나 레슨 파일을 고를 때만
 */
export const BUNDLE_KEYS = [
  'lessonHtml',
  'allLessons',
  'firstLoad',
  'sheet',
  'homeFlows',
  'updateFlows',
  'loginRedirects',
  'entryGate',
  'feedback',
  'headerStates',
  'longName',
  'inlineFeedback',
  'saveUnavailable',
  'errorFixture',
  'diagramDetail',
];

const HOME_BUNDLE = (s) => s.pathnames.has('/');
const LOGIN_BUNDLE = (s) => s.pathnames.has('/login');

/** scoped일 때 묶음별로 켤지 정하는 규칙(s: {pathnames, pages, lessons}) */
const SCOPED_BUNDLE_RULES = {
  lessonHtml: (s) => s.lessons.length > 0,
  allLessons: (s) => s.lessons.length > 0,
  firstLoad: (s) => s.pages.length > 0,
  sheet: HOME_BUNDLE,
  homeFlows: HOME_BUNDLE,
  updateFlows: HOME_BUNDLE,
  feedback: HOME_BUNDLE,
  headerStates: HOME_BUNDLE,
  longName: HOME_BUNDLE,
  loginRedirects: LOGIN_BUNDLE,
  entryGate: LOGIN_BUNDLE,
  saveUnavailable: LOGIN_BUNDLE,
  // 이 화면들을 고르는 규칙이 없어요(app/error.tsx·not-found.tsx는 decideScope에서 full) → scoped에선 항상 꺼요.
  inlineFeedback: () => false,
  errorFixture: () => false,
  diagramDetail: (s) => s.pathnames.has(DIAGRAM_DETAIL.path) || s.lessons.includes(DIAGRAM_DETAIL.lesson),
};

/**
 * 범위(decideScope 결과)로 돌릴 검사를 골라요. 순수 함수.
 * 결과: {mode, pages, a11yPaths, lessons, bundles}
 * - pages: 찍을 PAGES 항목, a11yPaths: 접근성 검사 경로(PAGES + A11Y_EXTRA_PAGES 중)
 * - lessons: 레슨 id 목록, null이면 레슨 전부(full)
 * - bundles: BUNDLE_KEYS별 켜짐(true)/꺼짐(false)
 * full(또는 모르는 mode)이면 지금처럼 전부, none이면 아무것도 안 해요.
 */
export function selectChecks(scope, { pages = PAGES, extraPages = A11Y_EXTRA_PAGES, bundleKeys = BUNDLE_KEYS } = {}) {
  const mode = scope?.mode;
  if (mode === 'none') {
    return { mode, pages: [], a11yPaths: [], lessons: [], bundles: Object.fromEntries(bundleKeys.map((k) => [k, false])) };
  }
  if (mode !== 'scoped') {
    return {
      mode: 'full',
      pages: [...pages],
      a11yPaths: knownPaths(pages, extraPages),
      lessons: null,
      bundles: Object.fromEntries(bundleKeys.map((k) => [k, true])),
    };
  }
  const pathnames = new Set((scope.paths ?? []).map(pathnameOf));
  const lessons = [...(scope.lessons ?? [])];
  const picked = pages.filter((p) => pathnames.has(pathnameOf(p.path)));
  const a11yPaths = knownPaths(pages, extraPages).filter((p) => pathnames.has(pathnameOf(p)));
  const s = { pathnames, pages: picked, lessons };
  const bundles = Object.fromEntries(bundleKeys.map((k) => [k, SCOPED_BUNDLE_RULES[k] ? SCOPED_BUNDLE_RULES[k](s) : true]));
  return { mode, pages: picked, a11yPaths, lessons, bundles };
}

/**
 * 고른 검사로 나와야 할 스크린샷 장수. 꺼진 묶음은 0장, PAGES는 SIZES.length × 고른 PAGES 수.
 * full이면 예전 고정값(SIZES.length * PAGES.length 등)과 같아요. 순수 함수.
 */
export function expectedShotCounts(selection, { sizes = SIZES } = {}) {
  const on = (k) => (selection.bundles[k] ? 1 : 0);
  const n = sizes.length;
  return {
    pages: n * selection.pages.length,
    sheet: n * on('sheet'),
    diag: n * selection.pages.filter((p) => p.slug === 'start').length,
    // 홈 진도 상태 수는 모듈 1 레슨 수와 상관없어요(진도 글자만 달라져요).
    home: n * homeFlows(1).length * on('homeFlows'),
    update: n * updateFlows().length * on('updateFlows'),
    feedback: sizes.reduce((sum, s) => sum + feedbackShots(s.name).length, 0) * on('feedback'),
    inline: n * Object.values(INLINE_FEEDBACK_PAGES).flat().filter((p) => p.shot).length * on('inlineFeedback'),
    header: n * HEADER_STATES.length * on('headerStates'),
    diagramDetail: n * diagramDetailShots().length * on('diagramDetail'),
  };
}
