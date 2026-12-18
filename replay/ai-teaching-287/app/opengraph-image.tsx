import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ImageResponse } from 'next/og';
import { OG_IMAGE, SITE_DESCRIPTION } from '../lib/seo';
import { SITE_NAME } from '../lib/site';

// 공유 미리보기 그림(1200×630, 글자만). 빌드 때 한 번 만드는 정적 이미지라 모든 페이지가 같이 써요.
// 글꼴은 npm 패키지 pretendard의 OTF를 읽어 넣어요(외부 글꼴 CDN 없음). 색은 DESIGN.md 팔레트(바탕·종이·먹색·코발트).

export const alt = OG_IMAGE.alt;
export const size = { width: OG_IMAGE.width, height: OG_IMAGE.height };
export const contentType = 'image/png';
export const dynamic = 'force-static';

const FONT_DIR = join(process.cwd(), 'node_modules/pretendard/dist/public/static');

export default async function OpengraphImage() {
  const [bold, regular] = await Promise.all([
    readFile(join(FONT_DIR, 'Pretendard-Bold.otf')),
    readFile(join(FONT_DIR, 'Pretendard-Regular.otf')),
  ]);
  return new ImageResponse(
    (
      <div style={{ width: '100%', height: '100%', display: 'flex', background: '#f3f4f6', padding: 56 }}>
        <div
          style={{
            flex: 1,
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'center',
            background: '#ffffff',
            border: '1px solid #e6e8ec',
            borderRadius: 20,
            padding: '0 88px',
          }}
        >
          <div style={{ width: 72, height: 8, borderRadius: 4, background: '#2f5fd0', marginBottom: 40 }} />
          <div style={{ fontFamily: 'Pretendard', fontWeight: 700, fontSize: 84, color: '#17202c', letterSpacing: -2 }}>
            {SITE_NAME}
          </div>
          <div
            style={{
              fontFamily: 'Pretendard',
              fontWeight: 400,
              fontSize: 38,
              lineHeight: 1.5,
              color: '#2a313c',
              marginTop: 28,
              maxWidth: 900,
            }}
          >
            {SITE_DESCRIPTION}
          </div>
        </div>
      </div>
    ),
    {
      ...size,
      fonts: [
        { name: 'Pretendard', data: bold, weight: 700, style: 'normal' },
        { name: 'Pretendard', data: regular, weight: 400, style: 'normal' },
      ],
    },
  );
}
