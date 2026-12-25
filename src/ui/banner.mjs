// 시험장: 화면 쪽 코드 흉내(데이터를 건드리지 않음). 가벼운 검사만으로 충분한 경로.

/** 제목 글자를 대괄호로 감싼다. 빈 값이면 빈 글자. */
export function banner(title, sub) {
  const t = String(title ?? "").trim();
  if (!t) return "";
  const s = String(sub ?? "").trim();
  return s ? `[${t}] ${s}` : `[${t}]`;
}

/** 'YYYY-MM-DD' 글자를 'M월 D일 기준'으로 바꾼다. 모양이 다르거나 달력에 없는 날짜면 '날짜 없음'. */
export function dateLine(iso) {
  const m = typeof iso === "string" ? /^\d{4}-(\d{2})-(\d{2})$/.exec(iso) : null;
  // 2월 30일 같은 날은 Date가 다음 달로 넘기므로 일(日)이 그대로인지 본다.
  if (!m || new Date(`${iso}T00:00:00Z`).getUTCDate() !== Number(m[2])) return "날짜 없음";
  return `${Number(m[1])}월 ${Number(m[2])}일 기준`;
}

/** 라벨 뒤에 개수를 붙인다. 99 초과는 '99+'. count가 0 이상 정수가 아니면 라벨만. */
export function badge(label, count) {
  const l = String(label ?? "").trim();
  if (!l) return "";
  if (!Number.isInteger(count) || count < 0) return l;
  return `${l} (${count > 99 ? "99+" : count})`;
}

/** 진행 막대. pct는 0~100으로 자름. 숫자가 아니면 ''. width가 1 이상 정수가 아니면 10. */
export function progressBar(pct, width = 10) {
  if (typeof pct !== "number" || !Number.isFinite(pct)) return "";
  const w = Number.isInteger(width) && width >= 1 ? width : 10;
  const p = Math.min(100, Math.max(0, pct));
  const filled = Math.round((p / 100) * w);
  return `${"█".repeat(filled)}${"░".repeat(w - filled)} ${Math.round(p)}%`;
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
