// 시험장: 화면 쪽 코드 흉내(데이터를 건드리지 않음). 가벼운 검사만으로 충분한 경로.

/** 제목 글자를 대괄호로 감싼다. 빈 값이면 빈 글자. */
export function banner(title, sub) {
  const t = String(title ?? "").trim();
  if (!t) return "";
  const s = String(sub ?? "").trim();
  return s ? `[${t}] ${s}` : `[${t}]`;
}

/** 라벨 뒤에 전체 개수를 천 단위 쉼표와 함께 붙인다(1234 → '1,234'). count가 0 이상 정수가 아니면 라벨만. */
export function badge(label, count) {
  const l = String(label ?? "").trim();
  if (!l) return "";
  if (!Number.isInteger(count) || count < 0) return l;
  // count || 0: -0이 '-0'으로 보이지 않게 한다.
  return `${l} (${(count || 0).toLocaleString("en-US")})`;
}

/**
 * 진행 막대. pct는 0~100으로 자름. 숫자가 아니면 ''. width가 1 이상 정수가 아니면 10.
 * pct가 100 미만이면 반올림해도 99%까지만 표시하고 마지막 칸은 비운다.
 */
export function progressBar(pct, width = 10) {
  if (typeof pct !== "number" || !Number.isFinite(pct)) return "";
  const w = Number.isInteger(width) && width >= 1 ? width : 10;
  const p = Math.min(100, Math.max(0, pct));
  const done = p === 100;
  const filled = done ? w : Math.min(w - 1, Math.round((p / 100) * w));
  const shown = done ? 100 : Math.min(99, Math.round(p));
  return `${"█".repeat(filled)}${"░".repeat(w - filled)} ${shown}%`;
}

/** 앞뒤 공백을 지우고 max가 양의 정수이면 앞 max 글자만 감싼다. */
export function footer(text, max) {
  const t = String(text ?? "").trim();
  if (!t) return "";
  const body = Number.isInteger(max) && max > 0 && t.length > max
    ? Array.from(t).slice(0, max).join("")
    : t;
  return `— ${body} —`;
}
