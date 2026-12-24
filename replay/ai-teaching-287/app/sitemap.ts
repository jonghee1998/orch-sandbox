import type { MetadataRoute } from 'next';
import { loadLessons } from '../lib/lesson-files';
import { sitemapPaths, siteOrigin } from '../lib/seo';

// 사이트맵(빌드 때 정적 생성): 공개 페이지와 레슨 전부. 로그인·가입·복구·내 정보·관리자·API는 넣지 않아요.
export const dynamic = 'force-static';

export default function sitemap(): MetadataRoute.Sitemap {
  const origin = siteOrigin();
  return sitemapPaths(loadLessons().map((l) => l.id)).map((path) => ({ url: `${origin}${path}` }));
}
