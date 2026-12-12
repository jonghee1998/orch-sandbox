import type { NextConfig } from 'next';
// 보안 헤더(허브 상황판 2.41.0과 같은 네 가지): 남의 사이트 틀(iframe) 막기·파일 형식 속이기 막기·주소 흘림 줄이기·카메라 등 끔.
// 허브 매일 점검 S3가 이 네 이름을 확인한다. 화면을 깨뜨릴 수 있는 CSP는 사람이 정한 뒤 넣는다.
const securityHeaders = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
];
const nextConfig: NextConfig = {
  async headers() {
    return [{ source: '/:path*', headers: securityHeaders }];
  },
  // /api/me/**와 /api/feedback은 실행 중에 content/의 레슨·요금제 파일을 읽어 값을 검사한다(lib/lesson-catalog.ts).
  // 배포 묶음에 그 파일들이 꼭 들어가게 한다.
  outputFileTracingIncludes: {
    // Icon(components/Icon.tsx)은 node_modules의 Phosphor SVG를 파일로 읽는다. 정적 페이지는 빌드 때 읽지만
    // 요청마다 그리는 화면(/login·/signup·/me·/admin 등)은 실행 중에 읽으므로, 쓰는 굵기 다섯 가지(fill은 하단 탭의 지금 탭)를 배포 묶음에 넣는다.
    // 빠지면 Vercel에서 ENOENT(…/caret-down.svg)로 오류 화면이 뜬다.
    '/**': [
      './node_modules/@phosphor-icons/core/assets/regular/*.svg',
      './node_modules/@phosphor-icons/core/assets/duotone/*.svg',
      './node_modules/@phosphor-icons/core/assets/bold/*.svg',
      './node_modules/@phosphor-icons/core/assets/light/*.svg',
      './node_modules/@phosphor-icons/core/assets/fill/*.svg',
    ],
    '/api/me/**': ['./content/**/*.json'],
    // /api/feedback도 레슨 ID·AI 목록을 검사하려고 같은 파일을 읽는다.
    '/api/feedback': ['./content/**/*.json'],
  },
};
export default nextConfig;
