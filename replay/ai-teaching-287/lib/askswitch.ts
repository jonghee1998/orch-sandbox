// 부탁 바꿔 보기(askswitch) 'AI 답 예시' 글을 그릴 조각으로 나눠요. 순수 TypeScript(화면·파일 읽기 없음).
// 지원하는 표시는 짧은 목록과 굵게뿐이에요:
//   '- ' 또는 '• '로 시작하는 줄 → 점 목록 · '1. '처럼 숫자와 점으로 시작하는 줄 → 번호 목록 · **글** → 굵게
//   나머지 줄은 문단이고, 빈 줄은 건너뛰어요. 제목(#)·링크·표 같은 다른 마크다운은 글자 그대로 보여요.

/** 글 한 조각: strong이면 굵게 */
export type AnswerInline = { text: string; strong: boolean };
/** 답 예시 한 덩어리: 문단 · 점 목록 · 번호 목록 */
export type AnswerBlock =
  | { kind: 'p'; parts: AnswerInline[] }
  | { kind: 'ul'; items: AnswerInline[][] }
  | { kind: 'ol'; items: AnswerInline[][] };

/** **굵게** 표시를 나눠요. 짝이 안 맞는 ** 는 글자 그대로 둬요. */
export function answerInline(text: string): AnswerInline[] {
  const out: AnswerInline[] = [];
  const re = /\*\*(.+?)\*\*/g;
  let last = 0;
  for (const m of text.matchAll(re)) {
    const at = m.index ?? 0;
    if (at > last) out.push({ text: text.slice(last, at), strong: false });
    out.push({ text: m[1], strong: true });
    last = at + m[0].length;
  }
  if (last < text.length) out.push({ text: text.slice(last), strong: false });
  return out;
}

const BULLET = /^\s*[-•]\s+(.*)$/;
const NUMBERED = /^\s*\d+[.)]\s+(.*)$/;

/** 답 예시 글을 문단·목록 덩어리로 나눠요(이어지는 목록 줄은 한 목록으로 묶어요). */
export function parseAnswer(text: string): AnswerBlock[] {
  const out: AnswerBlock[] = [];
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    const bullet = BULLET.exec(line);
    const numbered = bullet ? null : NUMBERED.exec(line);
    const kind = bullet ? 'ul' : numbered ? 'ol' : 'p';
    if (kind === 'p') {
      out.push({ kind: 'p', parts: answerInline(line) });
      continue;
    }
    const item = answerInline((bullet ?? numbered)![1]);
    const prev = out.at(-1);
    if (prev && prev.kind === kind) prev.items.push(item);
    else out.push({ kind, items: [item] });
  }
  return out;
}
