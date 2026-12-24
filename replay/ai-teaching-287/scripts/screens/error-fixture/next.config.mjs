// 오류 화면 검사용 별도 Next 프로젝트(배포 안 함 — Vercel은 저장소 루트 프로젝트만 빌드해요).
// 루트의 app/error.tsx·app/global-error.tsx를 그대로 마운트하려고 루트 폴더(app·components·lib·content)를 import해요.
// scripts/screens/run.mjs가 'next build scripts/screens/error-fixture' 뒤 'next start'로 띄워요.

/** @type {import('next').NextConfig} */
const nextConfig = {
  experimental: { externalDir: true },
};

export default nextConfig;
