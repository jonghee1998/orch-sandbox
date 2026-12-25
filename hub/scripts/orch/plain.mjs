// 2.244.0: 계획의 짧은 이름(plain). 작업 이름이 계획의 목표 문장 그대로라 기술 용어뿐이고 무슨 일인지 알 수 없었다.
// plain과 phase(로드맵 단계)는 사람이 보는 칸이라 parsePlan이 읽지 않는다 — 그래서 더하거나 고쳐도 계획 해시(감사 통과 표시)가 그대로다.
// 대신 정규화한 계획으로 본문을 다시 쓰면 사라지므로, 계획을 고쳐 쓰는 길은 모두 여기 keepRaw를 거친다(plan-revise.replacePlan·checkRevised).
// plain이 없거나 규칙에 안 맞는 것은 오류가 아니다: 어떤 계획도 막지 않고, 계획을 고치는 AI에게 알려 주기만 한다(plainNote).
import { planBlockRe } from "./core.mjs";

export const PLAIN_MAX = 20;
/** 계획 쓰기(plan-next)와 고치기(plan-revise) 지시가 같이 쓰는 규칙. */
export const PLAIN_RULE = `- **짧은 이름(2.244.0)**: 계획 JSON 최상위에 \`plain\`을 적는다. 처음 보는 사람도 무슨 일인지 아는 한국어 한 줄, 띄어쓰기까지 세어 ${PLAIN_MAX}자 안(예: "가짜 급락 표시 고치기"). 파일·함수 이름과 이슈 번호는 쓰지 않고, 기술 용어 대신 무엇이 좋아지는지 쉬운 말로 쓴다.`;

const blank = (v) => v === null || v === undefined || (typeof v === "string" && !v.trim());
const FILE_RE = /\.(?:[cm]?[jt]sx?|json|ya?ml|mdx?|py|sql|sh|css|html|toml)(?![a-z0-9])/i;
const CODE_RE = /`|\w\(\)|\b[a-z][\w.-]+\/[\w.-]{2,}|[a-zA-Z0-9]_[a-zA-Z0-9]|\b[a-z]{2,}[A-Z]|\b[a-z]{3,}-[a-z]{3,}/;   // 경로·a_b·aB·plan-next 꼴. iPhone·Wi-Fi·A/B는 걸리지 않음
const ISSUE_RE = /#\s*\d|(?:이슈|issue|\bPR)\s*\d+(?!\s*[개건가\d])/i;

/** plain이 규칙에 안 맞는 이유. 맞으면 null. */
export function plainProblem(v) {
  if (blank(v)) return "없음";
  if (typeof v !== "string") return "글이 아님";
  const s = v.trim().normalize("NFC"), n = [...s].length;
  if (/[\r\n\p{Zl}\p{Zp}]/u.test(s)) return "한 줄이 아님";
  if (n > PLAIN_MAX) return `${n}자(${PLAIN_MAX}자까지)`;
  if (!/[가-힣]/.test(s)) return "한국어가 아님";
  if (ISSUE_RE.test(s)) return "이슈 번호가 있음";
  if (FILE_RE.test(s) || CODE_RE.test(s)) return "파일·함수 이름이 있음";
  return null;
}

/** 고치는 AI에게 지금 plain이 어떤지 알려 줄 한 줄. */
export function plainNote(plan) {
  const why = plainProblem(plan?.plain);
  if (!why) return "- 지금 계획의 `plain`은 규칙에 맞으니 그대로 둔다(다르게 적어도 엔진이 지금 것을 지킨다).";
  return `- 지금 계획의 \`plain\`: **${why}**. 다른 고칠 것이 없어도 위 규칙대로 맨 위 칸 \`plain\`에 새로 적는다. 글 일부 고침이 아니라 이름 전체를 적는다.`;
}

/** 본문의 계획 블록 원문(정규화 전). 못 읽거나 객체가 아니면 null. */
function rawPlan(body) {
  try {
    const raw = JSON.parse(planBlockRe().exec(body ?? "")?.[1] ?? "null");
    return raw && typeof raw === "object" && !Array.isArray(raw) ? raw : null;
  } catch { return null; }
}
/** 원문에만 있는 칸. 상황판이 phase로 단계를 묶는다(#918 검수 지적: 고치면 사라졌음). 없는 칸은 넣지 않는다. */
export function rawFields(body) {
  const raw = rawPlan(body);
  return Object.fromEntries(["phase", "plain"].filter((k) => !blank(raw?.[k])).map((k) => [k, raw[k]]));
}

/** 지금 이름과 새로 적은 이름 중 남길 것: 규칙에 맞는 지금 것 → 규칙에 맞는 새것 → 지금 것 → 새것. 본문에 넣을 수 없는 새것(글이 아님·코드 블록 표시·너무 긺)은 버린다. */
function pickPlain(old, next) {
  const fresh = typeof next === "string" && next.trim() && !next.includes("```") && next.length <= 200 ? next.trim().normalize("NFC") : undefined;
  if (!plainProblem(old)) return old;
  if (fresh && !plainProblem(fresh)) return fresh;
  return blank(old) ? fresh : old;
}

/** 새로 쓸 계획(next)에 지금 계획의 phase·plain을 잇는다(사람이 찾기 쉽게 맨 앞에). 두 번 거쳐도 결과가 같다. */
export function keepRaw(next, old) {
  const { phase: newPhase, plain: newPlain, ...rest } = next;
  const phase = blank(old?.phase) ? newPhase : old.phase, plain = pickPlain(old?.plain, newPlain);
  return { ...(blank(phase) ? {} : { phase }), ...(plain === undefined ? {} : { plain }), ...rest };
}

/** 계획의 다른 글은 원문 그대로 두고 plain만 넣은 본문. 넣을 것이 없거나 이미 같으면 그대로. */
export function withPlain(body, plain) {
  const raw = rawPlan(body);
  if (!raw || blank(plain) || raw.plain === plain) return body;
  const { plain: _old, ...rest } = raw;
  return body.replace(planBlockRe(), () => "```json\n" + JSON.stringify({ plain, ...rest }, null, 2) + "\n```");
}
