/** 사람이 쓰는 시간 길이 글("1시간 30분", "90분", "1h30m")을 분 단위 정수로 바꾼다. 알아볼 수 없으면 null. */ // (S11)
export function parseDuration(text) {
  if (typeof text !== 'string') return null;
  if (text.length > 50) return null;
  const s = text.trim();
  if (s === '') return null;
  if (/^\d{1,4}$/.test(s)) return Number(s);
  const m = /^(?:(\d{1,4})\s*(?:시간|h|H))?\s*(?:(\d{1,4})\s*(?:분|m|M))?$/.exec(s);
  if (!m || (m[1] === undefined && m[2] === undefined)) return null;
  return Number(m[1] ?? 0) * 60 + Number(m[2] ?? 0);
}
