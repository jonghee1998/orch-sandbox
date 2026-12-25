// 장마다 다른 구성(체크·실수 없는 레슨 + 장단점·따라 하기·준비물·시크릿 키 블록)을 보여 주는 형식 3 픽스처.
// 실제 레슨 파일이 아니라 화면 검사(run.mjs의 PAGES v3Guide — 8-1 화면의 본문 자리에 이 픽스처를 그려 넣어요)와
// 단위 테스트(tests/lesson-v3-guide.test.mjs)가 같이 써요. 문장은 형식 확인용으로 지어낸 것이고, 키 이름·값은 가짜예요.
// 요금·한도 숫자는 지어내지 않아요(값은 '공식 요금표 확인'처럼 씀).

import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { LessonMeta, LessonV3View } from '../../app/learn/[lesson]/LessonV3View.ts';

export const GUIDE_BLOCKS = {
  checklist: {
    type: 'checklist',
    title: '시작 전에 준비할 것',
    items: [
      { text: 'GitHub 계정', note: '코드를 올려 둘 곳이에요.' },
      { text: '배포 서비스 계정', note: '완성한 페이지를 인터넷에 올릴 곳이에요.' },
      { text: 'AI 서비스의 API 키', note: '쓴 만큼 요금이 붙어서, 한도부터 정해 둬요.' },
    ],
  },
  secret: {
    type: 'secret',
    name: 'EXAMPLE_API_KEY',
    where: ['.env.local 파일', '배포 서비스의 환경 변수'],
    never: ['코드 파일 안', 'GitHub에 올리는 파일', '채팅·메신저'],
  },
  proscons: {
    type: 'proscons',
    pros: [
      { title: '키가 코드 밖에 있어요.', body: '저장소를 공개해도 키는 드러나지 않아요.' },
      { title: '키를 바꾸기 쉬워요.', body: '환경 변수만 고치면 코드는 그대로예요.' },
    ],
    cons: [
      { title: '넣을 곳이 두 군데예요.', body: '내 컴퓨터와 배포한 곳에 따로 넣어야 해요.' },
      { title: '빠뜨리면 바로 멈춰요.', body: '배포한 곳에 키가 없으면 AI 기능이 오류를 내요.' },
    ],
    cost: [
      { label: '토큰', value: '주고받는 글자만큼' },
      { label: '대기 시간', value: '답이 길수록 길어요' },
      { label: '요금', value: '공식 요금표 확인' },
    ],
  },
  walkthrough: {
    type: 'walkthrough',
    goal: '내 컴퓨터에서 키를 읽는 페이지를 띄워요.',
    need: ['프로젝트 폴더', '터미널', '가짜 키 한 줄'],
    steps: [
      { do: '프로젝트 폴더 맨 위에 .env.local 파일을 만들어요.', see: '파일 목록에 .env.local이 보여요.' },
      { do: '파일에 EXAMPLE_API_KEY=가짜-키 한 줄을 적고 저장해요.', ifStuck: '= 앞뒤에 빈칸 없이 붙여 써요.' },
      { do: '터미널에서 npm run dev를 실행해요.', see: '터미널에 주소가 한 줄 나와요.', ifStuck: '터미널이 프로젝트 폴더에 있는지 먼저 봐요.' },
    ],
    done: '브라우저에서 페이지가 열리고, 코드 어디에도 키가 적혀 있지 않아요.',
  },
};

/** 소제목 하나·체크 0개·실수 0개·실습 없음 + 새 블록 네 개(목차·'체크'·'자주 하는 실수' 칸이 없어야 해요) */
export function guideV3() {
  return structuredClone({
    format: 3,
    id: '10-9',
    module: 10,
    title: '키를 안전하게 두고 띄우기',
    learn: ['키를 두는 곳과 두면 안 되는 곳', '내 컴퓨터에서 키를 읽는 순서'],
    why: ['키를 코드에 그대로 적으면 저장소를 공개하는 순간 누구나 그 키로 요금을 쓸 수 있어요. 이 레슨은 키를 둘 곳을 정하고 내 컴퓨터에서 한 번 띄워 봐요.'],
    sections: [
      {
        title: '키를 둘 곳부터 정해요',
        paragraphs: [
          '가입할 곳과 키 둘 곳을 먼저 정해요. 순서가 꼬이면 키를 코드에 붙여 넣기 쉬워요.',
          GUIDE_BLOCKS.checklist,
          GUIDE_BLOCKS.secret,
          GUIDE_BLOCKS.proscons,
          GUIDE_BLOCKS.walkthrough,
        ],
      },
    ],
    mistakes: [],
    quiz: [],
    terms: [],
  });
}

/** 화면 검사용: 픽스처 본문(.lv3)과 메타 한 줄 HTML. 8-1 화면의 같은 자리를 이것으로 바꿔 찍어요. */
export function guideV3Html(level = 'beginner') {
  const lesson = guideV3();
  return {
    title: lesson.title,
    meta: renderToStaticMarkup(h(LessonMeta, { lesson, chapter: '10장 졸업 프로젝트' })),
    body: renderToStaticMarkup(h(LessonV3View, { lesson, level })),
  };
}
