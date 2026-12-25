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

// 모양만 바꾸는 보이지 않는 문자(이체자 선택자, ZWJ). '-'로 바꾸면 한 단어가 갈라지므로 지운다.
const SLUG_INVISIBLE = /[\p{Variation_Selector}\u{200D}]/gu;

// 글자·숫자로 시작하고, 뒤에는 결합 부호(힌디어·태국어 모음 등)도 올 수 있는 덩어리.
// 유니코드가 글자로 분류해도 보이지 않는 채움 문자(U+3164)와 그림 문자(ℹ)는 뺀다.
const SLUG_WORD =
  /[[\p{L}\p{N}]--[\p{Default_Ignorable_Code_Point}\p{Extended_Pictographic}]][[\p{L}\p{N}\p{Mn}\p{Mc}]--[\p{Default_Ignorable_Code_Point}\p{Extended_Pictographic}]]*/gv;

export function slugify(text) {
  if (typeof text !== 'string') return '';
  // 소문자로 바꾼 뒤에야 한 글자로 합쳐지는 것(J̌ → ǰ)이 있어 NFC는 마지막에 한다.
  const cleaned = text.replace(SLUG_INVISIBLE, '').toLowerCase().normalize('NFC');
  return (cleaned.match(SLUG_WORD) ?? []).join('-');
}
