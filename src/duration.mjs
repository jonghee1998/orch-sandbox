// 통합 브랜치 쪽 변경 2 (S13 레인 충돌 시험).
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
