// 시험장: 화면 쪽 코드 흉내(데이터를 건드리지 않음). 가벼운 검사만으로 충분한 경로.

/** 제목 글자를 대괄호로 감싼다. 빈 값이면 빈 글자. */
export function banner(title, sub) {
  const t = String(title ?? "").trim();
  if (!t) return "";
  const s = String(sub ?? "").trim();
  return s ? `[${t}] ${s}` : `[${t}]`;
}

/** 라벨 뒤에 개수를 붙인다. 999 초과는 '999+'. count가 0 이상 정수가 아니면 라벨만. */
export function badge(label, count) {
  const l = String(label ?? "").trim();
  if (!l) return "";
  if (!Number.isInteger(count) || count < 0) return l;
  return `${l} (${count > 999 ? "999+" : count})`;
}

/**
 * 진행 막대. pct는 0~100으로 자름. 숫자가 아니면 '확인하지 못했어요'. width를 안 주면 20칸, 준 값이 1 이상 정수가 아니면 10칸.
 * 100이 되기 전에는 막대를 적어도 한 칸 비우고(한 칸짜리 막대는 제외), 0과 100 사이의 숫자는 1~99%로 보인다.
 */
export function progressBar(pct, width = 20, unit = "%") {
  if (typeof pct !== "number" || !Number.isFinite(pct)) return "확인하지 못했어요";
  const w = Number.isInteger(width) && width >= 1 ? width : 10;
  const p = Math.min(100, Math.max(0, pct));
  const done = p === 100;
  const filled = done ? w : Math.min(Math.max(1, w - 1), Math.round((p / 100) * w));
  const shown = p === 0 || done ? p : Math.min(99, Math.max(1, Math.round(p)));
  return `${"█".repeat(filled)}${"░".repeat(w - filled)} ${shown}${unit}`;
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
