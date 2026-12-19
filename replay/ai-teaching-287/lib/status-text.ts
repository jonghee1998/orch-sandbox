// 빈 화면·오류 화면(app/not-found·error·global-error)과 'DB 미연결' 안내 문구. 학습자가 읽어서 해요체만 써요.
// 오류 화면에는 오류 내용(message·digest·stack)을 보여 주지 않아요 — 내부 정보가 새지 않게(tests/status-pages.test.mjs).
// 클라이언트 컴포넌트(app/error.tsx 등)도 쓰므로 서버 전용 코드를 import하지 않아요.

/** 화면 이동 링크(홈·레슨 목록). 레슨 목록은 홈의 '배울 순서' 칸이에요. '의견 보내기'는 링크가 아니라 시트를 여는 버튼이에요. */
export const STATUS_LINKS = Object.freeze({
  home: '/',
  lessons: '/#modules-title',
});

export const STATUS_TEXT = {
  links: {
    home: '처음 화면으로 가요',
    lessons: '레슨 목록 보기',
    feedbackBefore: '계속 이러면 ',
    feedback: '의견 보내기',
    feedbackAfter: '로 알려 주세요.',
  },
  notFound: {
    title: '찾는 페이지가 없어요',
    lede: '주소가 바뀌었거나 잘못 입력됐을 수 있어요. 처음 화면이나 레슨 목록에서 다시 찾아봐요.',
  },
  error: {
    title: '화면을 보여 주지 못했어요',
    lede: '잠깐 문제가 생겼어요. 다시 해 보거나, 처음 화면에서 다시 시작해 봐요.',
    retry: '다시 해 보기',
  },
  saveUnavailable: {
    title: '지금은 저장 기능을 준비 중이에요',
    lede: '로그인과 진도 저장은 아직 쓸 수 없어요. 레슨은 로그인 없이 그대로 읽을 수 있어요.',
    note: '이 브라우저에서 고른 AI와 본 레슨은 브라우저에 남아요.',
  },
} as const;
