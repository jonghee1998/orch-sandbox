// duration 도우미 (S13 레인).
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

export function formatMinutes(n) {
  if (!Number.isInteger(n) || n < 0) return null;
  if (n < 60) return `${n}분`;
  const h = Math.floor(n / 60);
  const m = n % 60;
  return m === 0 ? `${h}시간` : `${h}시간 ${m}분`;
}

export function formatHms(seconds) {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds)) return '';
  // 1초가 안 되는 음수는 '-0:00:00'이 되지 않게 전처럼 빈 글로 둔다.
  if (seconds < 0 && seconds > -1) return '';
  const sign = seconds < 0 ? '-' : '';
  const total = BigInt(Math.floor(Math.abs(seconds)));
  const h = total / 3600n;
  const m = (total % 3600n) / 60n;
  const s = total % 60n;
  return `${sign}${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function addHms(a, b) {
  const x = parseHms(a);
  const y = parseHms(b);
  if (x === null || y === null) return null;
  return formatHms(x + y);
}

export function parseHms(text) {
  if (typeof text !== 'string') return null;
  if (text.length > 50) return null;
  const s = text.trim();
  if (s === '') return null;
  const m = /^(\d{1,4}):([0-5]\d):([0-5]\d)$/.exec(s);
  if (!m) return null;
  return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
}
