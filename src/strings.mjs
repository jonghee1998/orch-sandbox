// S9d: 문자열 도구 (메인 쪽, 충돌 시험).
export function slugify(text) {
  if (typeof text !== 'string') return '';
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export function truncate(text, max) {
  if (typeof text !== 'string') return '';
  if (!Number.isInteger(max) || max < 0) return text;
  const chars = Array.from(text);
  if (chars.length <= max) return text;
  if (max === 0) return '';
  return chars.slice(0, max - 1).join('') + '…';
}
