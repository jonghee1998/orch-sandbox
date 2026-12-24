// 2.249.0 [토큰]: 시킨 일의 계획을 엔진이 쓴다 — 판단은 이 파일 한 곳.
// 계기(12-24에 끝난 시킨 일 6개를 잼): 일 하나 평균 $22 가운데 $14.6을 일을 맡은 PM 대화가 썼다. 대화는 앱 지시와 기록 약 28만 토큰을 안고 시작해,
// 코드를 읽어 계획을 쓰는 동안 45만~65만까지 커지고 그 전체를 매번 다시 읽는다. 같은 계획을 엔진에서 쓰면 몇만 토큰으로 시작한다.
// 그래서 PM은 부탁만 넘긴다: 소유자가 쓴 Issue(아이디어함의 [idea]도 됨)에 `orch:ask` 라벨 → plan-next가 그 부탁 하나의 계획을 쓴다 → 감사·시작은 지금 그대로.
//   이 계획에는 자동 계획 표시(PLAN_MARK)를 붙이지 않는다 = 시킨 일(work-source.mayStart). 로드맵·하루 상한·'할 일 없음' 쉬기와 무관하다.
// 결과: 계획을 올림 → 부탁을 '완료'로 닫음 / 쓸 수 없음 → 이유를 적고 라벨을 뗌 / 실패·한도 → 라벨을 둔 채 쉬었다 다시(ASK_TRIES번까지).
import * as C from "./core.mjs";
import { readMarker, writeMarker, stripMarkers } from "./markers.mjs";
import { bashRule, PLAN_BASH } from "./bash-rule.mjs";

export const ASK_LABEL = "orch:ask";
/** 결과 없이 끝난 쓰기를 다시 해 보는 횟수. 넘으면 라벨을 떼고 알린다(조용히 되풀이하지 않게). 사용량 한도는 세지 않는다. */
export const ASK_TRIES = 3;
const COOL_MIN = 10, ASK_MAX = 20_000;

const insider = (i) => ["OWNER", "MEMBER", "COLLABORATOR"].includes(i?.author_association);
/** 부탁 Issue인가. 공개 저장소라 저장소 사람이 쓴 글만 — 남이 쓴 글은 라벨이 붙은 뒤에도 고칠 수 있어 받지 않는다. */
export const isAsk = (i) => !!i && !i.pull_request && i.state === "open" && C.hasLabel(i, ASK_LABEL) && insider(i);
export const askState = (issue) => readMarker(issue?.body, "ask") ?? {};
/** 이 계획이 어느 부탁에서 왔나(번호 또는 null). 올리다 끊겨도 같은 부탁의 계획을 두 번 만들지 않게 본문에 적는다. */
export const askedBy = (plan) => readMarker(plan?.body, "asked")?.ask ?? null;
export const askedMark = (n) => writeMarker("asked", { ask: n });

/** 쉬는 중인가(한도가 풀리는 때, 실패 뒤 10분). */
export function askRests(issue, nowMs = Date.now()) {
  const st = askState(issue);
  return Date.parse(st.until ?? "") > nowMs || (!!st.failAt && nowMs - Date.parse(st.failAt) < COOL_MIN * 60_000);
}
/** 지금 쓸 부탁: 쉬지 않는 것 가운데 가장 오래된 것. 없으면 null. */
export const pickAsk = (issues, nowMs = Date.now()) => (issues ?? []).filter((i) => isAsk(i) && !askRests(i, nowMs)).sort((a, b) => a.number - b.number)[0] ?? null;

/**
 * 부탁 하나의 계획만 쓰게 하는 지시. 고를 일이 없으므로 로드맵·인수인계·할 일 목록·실패 알림을 넣지 않고 읽게 하지도 않는다.
 * @param rules plan-next.planRules(asked) — 계획 형식·감사 기준은 자동 계획과 같은 목록(여기서 따로 적지 않는다)
 */
export function askPrompt({ repo, ask, rules, codex = false }) {
  return [
    `너는 ${repo} 의 PM(Claude)이다. 사용자가 시킨 일 하나의 계획을 쓴다. 저장소 코드는 바꾸지 않는다(.orch/ 결과 파일만 쓴다).`,
    `## 시킨 일 (#${ask.number})`,
    `제목: ${C.oneLine(ask.title, 200)}`,
    fence(stripMarkers(stripMarkers(ask.body, "ask"), "found").trim().slice(0, ASK_MAX) || "(본문 없음)"),
    "위 글이 할 일의 전부다. 넓히지도 줄이지도 않는다. 적힌 원인·파일·줄 번호는 틀렸거나 낡았을 수 있으니 직접 열어 확인하고, 다르면 코드를 따른다.",
    "## 읽는 법 (토큰을 아낀다)",
    [
      "- 시킨 일과 이어진 코드·테스트와 `docs/impact-map.json`(있으면)만 읽는다. `docs/PM_HANDOFF.md`·`docs/ORCH_MANUAL.md`·`docs/roadmap.json`은 시킨 일이 그 문서를 말할 때만 본다.",
      "- 먼저 Grep으로 자리를 찾고, 긴 파일은 필요한 줄만 읽는다. 서로 기다릴 필요 없는 읽기는 한 번에 같이 부른다. 이미 읽은 파일을 다시 읽지 않는다.",
      "- 바꿀 함수를 부르는 곳, 그 값을 쓰는 화면·문서·테스트까지 찾아본다. 감사가 가장 자주 되돌려 보내는 이유가 여기서 빠뜨린 자리다.",
    ].join("\n"),
    "## 계획 규칙",
    ...rules,
    ...(codex ? [] : [bashRule(PLAN_BASH)]),
    "## 결과 (하나만 쓴다)",
    "1. 계획: `.orch/NEXT_PLAN.md` — 첫 줄은 Issue 제목(`[plan] ` 로 시작, 120자 이하), 빈 줄 뒤 본문. 본문은 ① 한두 문단 설명 ② `**끝난 뒤 볼 것:**` 한두 줄(어느 화면이나 기록에서 무엇이 어떻게 보이면 된 것인지 — PM이 이것만 보고 확인한다) ③ ```json 계획 블록 하나(다른 JSON 예시는 ```text 로 쓴다).",
    "2. 쓸 수 없을 때만: `.orch/NEXT_NONE.md` — 이유 한두 줄. 이미 된 일이면 근거(파일·줄), 사용자가 정해야 하는 갈림길이 있으면 그 질문 하나, 사람만 할 수 있는 일이면 무엇인지. 작은 갈림길은 묻지 말고 안전한 쪽으로 정해 계획에 적는다.",
  ].join("\n\n");
}
/** 본문에 ```가 있어도 밖으로 새지 않는 울타리. */
function fence(text) {
  const f = "`".repeat(Math.max(3, ...[...text.matchAll(/`{3,}/g)].map((m) => m[0].length + 1)));
  return `${f}text\n${text}\n${f}`;
}

/**
 * 쓰기가 끝난 뒤 부탁을 어떻게 할까.
 * @param next plan-next.parseNextPlan 결과. @param none NEXT_NONE.md 글. @param limit Claude 한도가 풀리는 때(없으면 null)
 * @returns {{ kind: "plan"|"back"|"retry", note: string, state?: object }} back = 이유를 적고 라벨을 뗌, retry = 라벨을 두고 쉼
 */
export function askResult({ issue, next, none = "", limit = null, now = new Date().toISOString() }) {
  if (next.ok) return { kind: "plan", note: "" };
  if (none.trim()) return { kind: "back", note: C.oneLine(none, 800) };
  const st = askState(issue);
  if (limit) return { kind: "retry", note: "", state: { ...st, until: limit } };
  const fails = (st.fails ?? 0) + 1;
  if (fails >= ASK_TRIES) return { kind: "back", note: `계획 쓰기가 ${fails}번 결과 없이 끝났습니다(${C.oneLine(next.error, 200)}).` };
  return { kind: "retry", note: "", state: { fails, failAt: now } };
}
export const withAskState = (body, state) => `${stripMarkers(String(body ?? ""), "ask").trimEnd()}\n\n${writeMarker("ask", state)}`;

/** 결과를 GitHub에 적는다. 부탁은 지금 다시 읽는다 — 쓰는 사이 라벨을 떼거나 닫았으면 아무것도 올리지 않는다. @returns 만든(또는 이미 있던) 계획 번호, 없으면 null */
export async function settleAsk(gh, n, { next, none, limit, plans = [], footer = "" }) {
  const issue = await gh.get(`/issues/${n}`);
  if (!isAsk(issue)) { console.log(`[ask] #${n}: 그새 닫혔거나 라벨이 떼어짐 — 올리지 않음`); return null; }
  const say = (body) => gh.post(`/issues/${n}/comments`, { body });
  const had = plans.find((p) => !p.pull_request && insider(p) && askedBy(p) === n);
  const r = had ? { kind: "plan" } : askResult({ issue, next, none, limit });
  if (r.kind === "retry") { await gh.patch(`/issues/${n}`, { body: withAskState(issue.body, r.state) }); console.log(`[ask] #${n}: 다음에 다시 씀 (${JSON.stringify(r.state)})`); return null; }
  const labels = (issue.labels ?? []).map((l) => (typeof l === "string" ? l : l.name)).filter((l) => l !== ASK_LABEL);
  if (r.kind === "back") {
    await say(`⚠️ 이 부탁으로 계획을 쓰지 않았습니다: ${r.note}\n\n본문을 고친 뒤 \`${ASK_LABEL}\` 라벨을 다시 붙이면 새로 씁니다.`);
    await gh.patch(`/issues/${n}`, { labels, body: withAskState(issue.body, {}) });
    console.log(`[ask] #${n}: 돌려보냄 — ${r.note}`);
    return null;
  }
  const plan = had?.number ?? (await gh.post("/issues", { title: next.title, body: `${askedMark(n)}\n${next.body}\n\n---\n_부탁 #${n}으로 PM(Claude)이 쓴 계획입니다. 감사를 통과하면 시작합니다.${footer}_` })).number;
  await say(`📋 계획 #${plan}으로 옮겼습니다. 진행은 그 계획에서 봅니다.`);
  await gh.patch(`/issues/${n}`, { state: "closed", state_reason: "completed", labels });
  console.log(`[ask] #${n} → 계획 #${plan}`);
  return plan;
}
