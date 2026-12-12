// 검색·공유 미리보기용 정보(순수 함수, 파일 읽기 없음). app/layout·레슨 generateMetadata·sitemap·robots가 같이 써요.
// 주소(origin)는 Vercel이 자동으로 넣는 운영 도메인 변수에서 읽고, 없으면 로컬 주소를 써요(값을 지어내지 않아요).

import { SITE_NAME } from './site.ts';
import { UI_TEXT } from './ui-text.ts';
import { displayUnverified } from './unverified.ts';

/** 사이트 설명(홈 한 줄 소개와 같은 문장) */
export const SITE_DESCRIPTION: string = UI_TEXT.home.lede;

/** 하위 페이지 제목 틀: '레슨 제목 · AI 전문가 교육자료' */
export const TITLE_TEMPLATE = `%s · ${SITE_NAME}`;

const LOCAL_ORIGIN = 'http://localhost:3000';

/** 'example.com' 또는 'https://example.com/' → 'https://example.com'. 이상한 값이면 null */
export function normalizeOrigin(raw: string | undefined | null): string | null {
  const v = (raw ?? '').trim();
  if (!v) return null;
  try {
    const u = new URL(/^https?:\/\//.test(v) ? v : `https://${v}`);
    return u.origin;
  } catch {
    return null;
  }
}

/** 사이트 주소. 운영 도메인 → 배포별 주소 → 로컬 순서 */
export function siteOrigin(env: Record<string, string | undefined> = process.env): string {
  return normalizeOrigin(env.VERCEL_PROJECT_PRODUCTION_URL) ?? normalizeOrigin(env.VERCEL_URL) ?? LOCAL_ORIGIN;
}

/** 공유 미리보기 그림(app/opengraph-image.tsx). 페이지가 openGraph를 새로 정하면 상속이 끊겨서 직접 붙여요. */
export const OG_IMAGE = {
  url: '/opengraph-image',
  width: 1200,
  height: 630,
  alt: `${SITE_NAME} — ${SITE_DESCRIPTION}`,
};

/** 레슨 설명: 3줄 요약 첫 줄, 형식 3은 '왜 중요한가요' 첫 문단('TODO(확인 필요)' 표시는 지워요) */
export function lessonDescription(lesson: { summary?: string[]; why?: string[] }): string {
  const first = lesson.summary?.[0] ?? lesson.why?.[0];
  return first ? displayUnverified(first).text : SITE_DESCRIPTION;
}

/** 검색에 내보내는 고정 페이지(로그인·가입·복구·내 정보·관리자는 빼요) */
export const PUBLIC_PATHS = ['/', '/about', '/start', '/glossary', '/privacy', '/terms'] as const;

/** 사이트맵에 넣을 경로 전체: 고정 페이지 + 레슨 */
export function sitemapPaths(lessonIds: string[]): string[] {
  return [...PUBLIC_PATHS, ...lessonIds.map((id) => `/learn/${id}`)];
}

/** 검색 로봇이 들어가지 않을 곳: 관리자·내 정보·내 진도·API */
export const ROBOTS_DISALLOW = ['/admin', '/me', '/progress', '/api/'] as const;
