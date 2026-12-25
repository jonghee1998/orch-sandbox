// 시험장: 저장된 할 일. 한 줄에 하나씩 JSON으로 둔다(모양은 db/migrations와 같음).

/** 저장된 글 → 할 일 목록. 못 읽는 줄은 건너뛰고 몇 줄인지 돌려준다. 끝낸 날이 없는 줄은 doneOn이 null(모름). */
export function load(text) {
  const rows = [];
  let broken = 0;
  for (const line of String(text ?? "").split("\n")) {
    if (!line.trim()) continue;
    try {
      const r = JSON.parse(line);
      if (!Number.isInteger(r.id) || typeof r.title !== "string") throw new Error("모양이 다름");
      rows.push({ id: r.id, title: r.title, done: r.done === true, doneOn: typeof r.doneOn === "string" ? r.doneOn : null });
    } catch { broken++; }
  }
  return { rows, broken };
}

/** 할 일 목록 → 저장할 글. 끝낸 날을 모르면 칸을 쓰지 않아 옛 줄이 그대로 남는다. */
export const save = (rows) => rows.map(({ id, title, done, doneOn }) => JSON.stringify({ id, title, done, ...(doneOn ? { doneOn } : {}) })).join("\n") + "\n";

/** 하나를 끝냄으로 바꾸고 끝낸 날(doneOn, "2026-12-25" 꼴)을 남긴 새 목록. 없는 번호나 이미 끝난 일이면 그대로. 날을 안 주면 null(모름). */
export const finish = (rows, id, doneOn = null) => rows.map((r) => (r.id === id && !r.done ? { ...r, done: true, doneOn } : r));
