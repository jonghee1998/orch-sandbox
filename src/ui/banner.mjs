// 시험장: 화면 쪽 코드 흉내(데이터를 건드리지 않음). 가벼운 검사만으로 충분한 경로.

/** 제목 글자를 대괄호로 감싼다. 빈 값이면 빈 글자. */
export function banner(title, sub) {
  const t = String(title ?? "").trim();
  if (!t) return "";
  const s = String(sub ?? "").trim();
  return s ? `[${t}] ${s}` : `[${t}]`;
}

/** 라벨 뒤에 개수를 붙인다. 99 초과는 '99+'. count가 0 이상 정수가 아니면 라벨만. */
export function badge(label, count) {
  const l = String(label ?? "").trim();
  if (!l) return "";
  if (!Number.isInteger(count) || count < 0) return l;
  return `${l} (${count > 99 ? "99+" : count})`;
}

/** 글자를 "— 글자 —" 형태로 감싼다. 빈 값이면 빈 글자. */
export function footer(text) {
  const t = String(text ?? "").trim();
  return t ? `— ${t} —` : "";
}
