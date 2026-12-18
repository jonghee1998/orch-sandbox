// 도식 그리기 테스트용 지어낸 도식(형식 확인용). 아이콘 이름은 설치된 Phosphor 아이콘만 써요.
// tests/fixtures/diagram-baseline.json은 detail 기능을 넣기 전 components/Diagram.tsx가 이 도식들을 그린 HTML이에요.

export const SAMPLES = {
  compare: {
    kind: 'compare',
    caption: '비유와 실제를 나란히 놓아 봐요',
    rows: ['비유', '실제'],
    nodes: [
      { icon: 'chef-hat', label: '요리사', note: '음식을 만들어요', row: 0, col: 0 },
      { icon: 'book-open', label: '요리책', row: 0, col: 1 },
      { icon: 'robot', label: 'AI', note: '글을 만들어요', row: 1, col: 0, emphasis: true },
      { icon: 'database', label: '학습 자료', row: 1, col: 1 },
    ],
  },
  flow: {
    kind: 'flow',
    caption: '부탁이 답이 되기까지',
    nodes: [
      { icon: 'chat-circle', label: '부탁', note: '내가 써요', col: 0 },
      { icon: 'robot', label: '생각', col: 1, emphasis: true },
      { icon: 'note', label: '답', col: 2 },
    ],
  },
  layers: {
    kind: 'layers',
    caption: '겹겹이 쌓인 모습',
    nodes: [
      { icon: 'monitor', label: '화면', row: 0, col: 0 },
      { icon: 'cpu', label: '모델', note: '가운데 층', row: 1, col: 0, emphasis: true },
      { icon: 'database', label: '자료', row: 2, col: 0 },
    ],
  },
  cycle: {
    kind: 'cycle',
    caption: '돌고 도는 순서',
    nodes: [
      { icon: 'pencil-simple', label: '쓰기', col: 0 },
      { icon: 'eye', label: '읽기', col: 1 },
      { icon: 'arrows-clockwise', label: '고치기', col: 2, emphasis: true },
    ],
  },
  screen: {
    kind: 'screen',
    caption: '가짜 화면 구조',
    title: '예시 화면',
    cols: [1, 2],
    areas: [
      { label: '목록', note: '왼쪽 목록이에요.', col: 0, row: 0, rowSpan: 2 },
      { label: '본문', note: '오른쪽 위 본문이에요.', col: 1, row: 0 },
      { label: '아래 칸', note: '오른쪽 아래 칸이에요.', col: 1, row: 1 },
    ],
  },
};

/** 도식을 lessonId '9-9'로 그린 HTML(서버 출력) */
export async function renderDiagram(diagram, lessonId = '9-9') {
  const { createElement: h } = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { importTsx } = await import('./tsx.mjs');
  const { Diagram } = await importTsx('components/Diagram.tsx');
  return renderToStaticMarkup(h(Diagram, { diagram, lessonId }));
}
