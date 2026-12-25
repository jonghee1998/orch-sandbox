// 시험장: 저장된 할 일. 한 줄에 하나씩 JSON으로 둔다(모양은 db/migrations와 같음).

/** 저장된 글 → 할 일 목록. 못 읽는 줄은 건너뛰고 몇 줄인지 돌려준다. */
export function load(text) {
  const rows = [];
  let broken = 0;
  for (const line of String(text ?? "").split("\n")) {
    if (!line.trim()) continue;
    try {
      const r = JSON.parse(line);
      if (!Number.isInteger(r.id) || typeof r.title !== "string") throw new Error("모양이 다름");
      rows.push({ id: r.id, title: r.title, done: r.done === true });
    } catch { broken++; }
  }
  return { rows, broken };
}

/** 할 일 목록 → 저장할 글. */
export const save = (rows) => rows.map(({ id, title, done }) => JSON.stringify({ id, title, done })).join("\n") + "\n";

/** 하나를 끝냄으로 바꾼 새 목록. 없는 번호면 그대로. */
export const finish = (rows, id) => rows.map((r) => (r.id === id ? { ...r, done: true } : r));
