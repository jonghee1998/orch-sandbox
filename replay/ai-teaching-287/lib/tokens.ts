// 토큰 쪼개 보기(tokens) 계산. 순수 TypeScript(화면·파일 읽기·네트워크 없음).
// - 정확한 계산: 토크나이저(js-tiktoken o200k_base)의 encode·decode를 받아 조각으로 묶어요(불러오기는 app/learn/[lesson]/TokenSplit.ts).
//   한국어 한 글자가 토큰 둘에 걸치면 토큰 하나만으로는 글자가 깨져서(�), 글자가 온전해질 때까지 이어지는 토큰을 한 조각으로 묶어요.
//   그래서 조각 수 ≤ 토큰 수이고, 개수는 늘 실제 토큰 수예요.
// - 대략 계산(토크나이저를 못 불러왔거나 불러오는 중): 한글은 한 글자, 영어는 한 낱말(긴 낱말은 6자씩), 숫자는 세 자리씩,
//   나머지 기호는 하나씩을 토큰 하나로 쳐요. 앞 빈칸은 뒤 조각에 붙여요.

/** 화면에 칠할 조각 하나: 글자와 그 조각이 차지한 토큰 수 */
export type TokenPiece = { text: string; tokens: number };
/** 글 하나를 나눈 결과: 조각들 · 토큰 수 · 정확한 계산인지 */
export type TokenSplitResult = { pieces: TokenPiece[]; count: number; exact: boolean };
/** 토크나이저에서 쓰는 두 가지 */
export type TokenCodec = { encode: (text: string) => number[]; decode: (ids: number[]) => string };

/** 한 조각으로 묶을 토큰 수 상한(깨진 글자가 끝없이 이어지는 이상한 글 대비) */
const GROUP_MAX = 8;
const BROKEN = '�';

/** 토크나이저로 나눠요. 글자가 온전해질 때까지 이어지는 토큰을 한 조각으로 묶어요. */
export function splitExact(text: string, codec: TokenCodec): TokenSplitResult {
  const ids = codec.encode(text);
  const pieces: TokenPiece[] = [];
  let start = 0;
  for (let i = 0; i < ids.length; i++) {
    const n = i - start + 1;
    const part = codec.decode(ids.slice(start, i + 1));
    if (!part.includes(BROKEN) || n >= GROUP_MAX || i === ids.length - 1) {
      pieces.push({ text: part, tokens: n });
      start = i + 1;
    }
  }
  return { pieces, count: ids.length, exact: true };
}

const LONG_WORD = 8;
const WORD_CHUNK = 6;
const APPROX = /\s?[A-Za-z]+|\s?\d{1,3}|\s?[가-힣]|\s+|\s?[^\s]/gu;

/** 대략 계산: 정해 둔 간단한 규칙으로 나눠요(위 머리말). */
export function splitApprox(text: string): TokenSplitResult {
  const pieces: TokenPiece[] = [];
  for (const [m] of text.matchAll(APPROX)) {
    const word = /^(\s?)([A-Za-z]+)$/.exec(m);
    if (word && word[2].length > LONG_WORD) {
      for (let i = 0; i < word[2].length; i += WORD_CHUNK)
        pieces.push({ text: (i === 0 ? word[1] : '') + word[2].slice(i, i + WORD_CHUNK), tokens: 1 });
    } else pieces.push({ text: m, tokens: 1 });
  }
  return { pieces, count: pieces.length, exact: false };
}

/** 글자 수(한글 한 글자·이모지 하나도 한 자, 빈칸·줄바꿈 포함) */
export function charCount(text: string): number {
  return [...text].length;
}

/** 설명용 창이 몇 % 찼는지(0~100 정수, 넘치면 100) · 넘쳤는지 */
export function windowFill(count: number, windowSize: number): { percent: number; over: boolean } {
  if (!(windowSize > 0)) return { percent: 0, over: false };
  const raw = (count / windowSize) * 100;
  // 조금이라도 찼으면 0%가 아니라 1%로 보여요
  const percent = count > 0 ? Math.min(100, Math.max(1, Math.round(raw))) : 0;
  return { percent, over: count > windowSize };
}

/** 1,234처럼 세 자리마다 쉼표(서버·브라우저 결과가 같도록 직접 써요) */
export function formatCount(n: number): string {
  return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}
