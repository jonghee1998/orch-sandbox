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

export function countWords(text) {
  if (typeof text !== 'string') return 0;
  const trimmed = text.trim();
  if (trimmed === '') return 0;
  return trimmed.split(/\s+/).length;
}

export function initials(text) {
  if (typeof text !== 'string') return '';
  const trimmed = text.trim();
  if (trimmed === '') return '';
  return trimmed
    .split(/\s+/)
    .map((word) => [...word][0].replace(/[a-z]/, (c) => c.toUpperCase()))
    .join('');
}

export function slugify(text) {
  if (typeof text !== 'string') return '';
  return text
    .normalize('NFC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '');
}
