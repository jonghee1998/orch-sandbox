// 아이콘 도식 칸 detail(누르면 보이는 설명)을 채운 레슨의 공통 검사(테스트 전용).
// 장별 테스트(tests/lesson-ch*.test.mjs)가 같은 규칙으로 확인해요.
import assert from 'node:assert/strict';

/** detail을 채우면서 레슨마다 더한 updates 한 줄 */
export const DETAIL_UPDATE = {
  date: '2026-12-07',
  level: 'minor',
  note: '도식 칸을 누르면 자세한 설명이 보이게 했어요. 배우는 내용은 그대로예요.',
};

const isDetailUpdate = (u) => u.date === DETAIL_UPDATE.date && u.note === DETAIL_UPDATE.note;

/** detail 기록을 뺀 updates(예전 기록 검사는 이 목록의 마지막을 봐요) */
export const updatesBeforeDetail = (lesson) => (lesson.updates ?? []).filter((u) => !isDetailUpdate(u));

/** 레슨의 아이콘 도식(nodes가 있는 도식) 목록 */
export const iconDiagramsOf = (lesson) =>
  (lesson.sections ?? []).map((s) => s.diagram).filter((d) => d && Array.isArray(d.nodes));

/**
 * 이 레슨 도식은 detail 칸이 2개 이상이고 강조(emphasis) 칸에는 detail이 있다.
 * updates 마지막 줄은 detail 기록(minor, 진도 알림 없음)이고 한 번만 있다.
 */
export function assertDiagramDetail(lesson) {
  const diagrams = iconDiagramsOf(lesson);
  assert.ok(diagrams.length >= 1, `${lesson.id}: 아이콘 도식이 없어요`);
  for (const d of diagrams) {
    const withDetail = d.nodes.filter((n) => typeof n.detail === 'string' && n.detail.trim() !== '');
    assert.ok(withDetail.length >= 2, `${lesson.id}: detail 칸 ${withDetail.length}개(2개 이상)`);
    for (const n of d.nodes.filter((x) => x.emphasis)) {
      assert.ok(n.detail, `${lesson.id}: 강조 칸 '${n.label}'에 detail이 없어요`);
    }
    for (const n of withDetail) {
      assert.notEqual(n.detail.trim(), (n.note ?? '').trim(), `${lesson.id}: '${n.label}' detail이 note와 같아요`);
    }
  }
  assert.deepEqual(lesson.updates.at(-1), DETAIL_UPDATE, `${lesson.id}: updates 마지막 줄`);
  assert.equal(lesson.updates.filter(isDetailUpdate).length, 1, `${lesson.id}: detail 기록은 한 번`);
}
