// S9d: 문자열 도구 (메인 쪽, 충돌 시험).
export function capitalize(text) {
  if (typeof text !== 'string' || text === '') return '';
  const [first] = text;
  return first.toUpperCase() + text.slice(first.length);
}

export function padCenter(text, width, ch = ' ') {
  if (typeof text !== 'string') return '';
  const len = [...text].length;
  if (!Number.isInteger(width) || width < 0 || len >= width) return text;
  const fill = typeof ch === 'string' && [...ch].length === 1 ? ch : ' ';
  const extra = width - len;
  const left = Math.floor(extra / 2);
  return fill.repeat(left) + text + fill.repeat(extra - left);
}

export function slugify(text) {
  if (typeof text !== 'string') return '';
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}
