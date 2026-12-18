// S9d: 문자열 도구 (메인 쪽, 충돌 시험).
export function capitalize(text) {
  if (typeof text !== 'string' || text === '') return '';
  const [first] = text;
  return first.toUpperCase() + text.slice(first.length);
}

export function slugify(text) {
  if (typeof text !== 'string') return '';
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}
