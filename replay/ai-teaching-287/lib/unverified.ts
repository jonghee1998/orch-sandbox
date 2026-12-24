// 내용 점검용 'TODO(확인 필요)' 표시를 화면용 글에서 지운다. 순수 함수(JSX·파일 읽기 없음).
const TOKEN = 'TODO(확인 필요)';
const PUNCT = /^[.,!?;:)\]·]/;

function removeOne(s: string): string {
  const start = s.indexOf(TOKEN);
  const end = start + TOKEN.length;
  let from = start;
  let to = end;
  // TODO를 감싸는 가장 안쪽 괄호 묶음 찾기
  let depth = 0;
  let open = -1;
  for (let i = start - 1; i >= 0; i--) {
    if (s[i] === ')') depth++;
    else if (s[i] === '(') {
      if (depth === 0) {
        open = i;
        break;
      }
      depth--;
    }
  }
  if (open >= 0) {
    depth = 0;
    for (let i = end; i < s.length; i++) {
      if (s[i] === '(') depth++;
      else if (s[i] === ')') {
        if (depth === 0) {
          from = open;
          to = i + 1;
          break;
        }
        depth--;
      }
    }
  }
  const left = s.slice(0, from);
  const right = s.slice(to);
  const hadSpace = /\s$/.test(left) || /^\s/.test(right);
  const l = left.replace(/[ \t]+$/, '');
  const r = right.replace(/^[ \t]+/, '');
  if (!l || !r || PUNCT.test(r) || !hadSpace) return l + r;
  return `${l} ${r}`;
}

export function displayUnverified(s: string): { text: string; unverified: boolean } {
  if (!s.includes(TOKEN)) return { text: s, unverified: false };
  let out = s;
  while (out.includes(TOKEN)) out = removeOne(out);
  return { text: out.replace(/ {2,}/g, ' ').trim(), unverified: true };
}
