import type { MetadataRoute } from 'next';
import { ROBOTS_DISALLOW, siteOrigin } from '../lib/seo';

// robots.txt(빌드 때 정적 생성): 관리자·내 정보·내 진도·API는 검색 로봇이 들어가지 않게 해요.
export const dynamic = 'force-static';

export default function robots(): MetadataRoute.Robots {
  const origin = siteOrigin();
  return {
    rules: { userAgent: '*', allow: '/', disallow: [...ROBOTS_DISALLOW] },
    sitemap: `${origin}/sitemap.xml`,
  };
}
