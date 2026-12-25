import "./test-env.mjs";
// 2.244.0: 계획의 짧은 이름(plain) — 규칙은 한 곳, 해시에는 안 들어감, 고쳐 쓰는 모든 길에서 phase와 함께 이어짐, 틀려도 계획을 막지 않음.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import * as C from "./core.mjs";
import { PLAIN_MAX, PLAIN_RULE, plainProblem, plainNote, rawFields, keepRaw, withPlain } from "./plain.mjs";
import { claudePrompt, parseNextPlan } from "./plan-next.mjs";
import { revisePrompt, replacePlan, checkRevised, applyChanges, decideRevise } from "./plan-revise.mjs";
import { applyDecision } from "./pm-unblock.mjs";
import { decide, planHash, planParts, reviewComment } from "./plan-review.mjs";
import { withAfter } from "./prewrite.mjs";

const NAME = "가짜 급락 표시 고치기", TOO_LONG = "가".repeat(PLAIN_MAX + 1);
const PLAN = { goal: "g", steps: [1, 2, 3].map((id) => ({ id, title: `t${id}`, task: `일 ${id}`, done_when: ["d"] })) };
const bodyOf = (p) => "앞글\n\n```json\n" + JSON.stringify(p) + "\n```\n뒷글";
const rawOf = (body) => JSON.parse(C.planBlockRe().exec(body)[1]);
const labels = (body) => { const { phase, plain } = rawOf(body); return [phase, plain]; };
const hashOf = (body) => planHash(C.parsePlan(body).plan);
const BAD = [undefined, null, "", "  ", 3, ["가"], { a: 1 }, TOO_LONG, "두 줄\n이름", "english only", "#12 고치기", "이슈 12 고치기", "core.mjs 고치기", "``` 이름"];

test("2.244.0 plainProblem: 맞는 이름은 null, 틀리면 이유(없음·모양·길이 경계·한국어·이슈 번호·파일과 함수 이름)", () => {
  for (const ok of [NAME, "가".repeat(PLAIN_MAX), ` ${NAME} `, NAME.normalize("NFD"), "iPhone 화면 넓히기", "A/B 시험 결과 보기", "PR 3개 한 번에 보기", "느린 화면 2배 빠르게", "Wi-Fi 끊김 알리기"]) assert.equal(plainProblem(ok), null, ok);
  for (const bad of [undefined, null, "", " \n"]) assert.equal(plainProblem(bad), "없음");
  for (const bad of [3, true, ["가"], { a: 1 }]) assert.equal(plainProblem(bad), "글이 아님");
  assert.match(plainProblem(TOO_LONG), /^21자\(20자까지\)/);
  assert.match(plainProblem("두 줄\n이름"), /한 줄/);
  assert.match(plainProblem("fix crash"), /한국어/);
  for (const bad of ["#12 고치기", "이슈 12 고치기", "PR 30번 되돌리기"]) assert.match(plainProblem(bad), /이슈 번호/, bad);
  for (const bad of ["core.mjs 고치기", "설정.json 정리", "parsePlan 고치기", "run() 고치기", "max_retries 늘리기", "src/lib 정리", "plan-next 고치기", "`값` 고치기"]) assert.match(plainProblem(bad), /파일·함수/, bad);
});

test("2.244.0 계획 쓰기·고치기 지시가 plain.mjs의 같은 글을 쓰고, 고치는 AI에게 지금 이름이 어떤지 알린다", () => {
  const ask = (plan, o = {}) => revisePrompt({ plan, review: { round: 1, findings: [] }, final: false, ...o });
  for (const codex of [false, true]) {
    assert.equal(claudePrompt({ repo: "o/r", facts: "", codex }).split(PLAIN_RULE).length, 2);
    for (const o of [{ codex }, { codex, whole: true }, { codex, final: true }]) assert.equal(ask(PLAN, o).split(PLAIN_RULE).length, 2);
  }
  assert.match(PLAIN_RULE, /한국어 한 줄.*20자 안.*가짜 급락 표시 고치기.*파일·함수 이름과 이슈 번호는 쓰지 않/);
  const sample = /"plain\\?":\\?"([^"\\]+)/.exec(claudePrompt({ repo: "o/r", facts: "" }))[1];
  assert.equal(plainProblem(sample), null, "형식 예시의 이름도 규칙에 맞음");
  assert.match(ask(PLAN), /지금 계획의 `plain`: \*\*없음\*\*.*새로 적는다/);
  assert.match(ask({ ...PLAN, plain: TOO_LONG }), /\*\*21자\(20자까지\)\*\*/);
  assert.match(ask({ ...PLAN, plain: NAME }), /규칙에 맞으니 그대로 둔다/);
  for (const bad of BAD) assert.match(plainNote({ plain: bad }), /새로 적는다/);
  // 규칙 글을 다른 파일에 베껴 쓰지 않는다
  for (const f of ["plan-next.mjs", "plan-revise.mjs"]) assert.doesNotMatch(fs.readFileSync(new URL(`./${f}`, import.meta.url), "utf8"), /처음 보는 사람도 무슨 일인지/);
});

test("2.244.0 plain을 더하거나 바꾸거나 틀리게 적어도 계획이 읽히고 해시·스텝 지문이 그대로라 감사를 통과한 계획이 다시 감사로 가지 않는다", () => {
  const before = bodyOf({ phase: "9", ...PLAN }), hash = hashOf(before);
  const env = { GITHUB_REPOSITORY: "o/r", ORCH_OPUS: "true" }, bot = { id: 41898282, type: "Bot", login: "github-actions[bot]" };
  const issue = (body) => ({ number: 5, state: "open", title: "[plan] x", labels: [], user: { login: "o" }, body });
  const passed = [{ user: bot, body: reviewComment({ round: 1, hash, reviewer: "claude", review: { verdict: "OK", summary: "s", findings: [] } }) }];
  for (const plain of [NAME, "다른 쉬운 이름", ...BAD.filter((x) => x !== "``` 이름")]) {
    const body = bodyOf({ phase: "9", plain, ...PLAN }), p = C.parsePlan(body);
    assert.equal(p.ok, true, JSON.stringify(plain));
    assert.ok(!("plain" in p.plan));
    assert.equal(planHash(p.plan), hash);
    assert.deepEqual(planParts(p.plan), planParts(C.parsePlan(before).plan));
    assert.match(decide({ issue: issue(body), comments: passed, env, hasCodexKey: false }).reason, /이미 감사함/);
    assert.equal(decide({ issue: issue(body), comments: [], env, hasCodexKey: false }).skip, false, "틀린 이름이 감사를 막지 않음");
    const next = parseNextPlan(`[plan] 새 일\n\n${body}`);
    assert.equal(next.ok, true, "틀린 이름 때문에 새 계획을 버리지 않음");
    assert.deepEqual(rawOf(next.body), rawOf(body), "적은 그대로 올라감");
  }
});

test("2.244.0 계획을 고쳐 쓰는 모든 길에서 사람이 쓴 plain과 phase가 남는다: 고친 곳만·전체·PM 지시·앞 계획 붙이기·상태 저장", () => {
  const body = bodyOf({ phase: 9, plain: NAME, ...PLAN }), old = { ...C.parsePlan(body).plan, ...rawFields(body) };
  assert.deepEqual([old.phase, old.plain], [9, NAME]);
  const save = (r) => { assert.equal(r.ok, true, r.error); return labels(replacePlan(body, r.plan)); };
  // 고친 곳만 적음 / 전체를 적음(빠뜨림·비움·다르게 적음)
  assert.deepEqual(save(checkRevised(JSON.stringify({ partial: true, context: "새" }), old, { whole: false })), [9, NAME]);
  for (const o of [{}, { phase: null, plain: null }, { phase: "", plain: " " }, { phase: "3", plain: "AI가 바꾼 이름" }, { plain: 3 }]) for (const whole of [true, false])
    assert.deepEqual(save(checkRevised(JSON.stringify({ ...PLAN, context: "새", ...o }), old, { whole })), [9, NAME], JSON.stringify(o));
  // PM 지시(pm-unblock): 정규화한 계획만 넘긴다 — 전에는 여기서 phase가 지워졌다
  const pm = applyDecision(C.parsePlan(body).plan, JSON.stringify({ action: "resume", cause: "c", notes: [{ step: 1, text: "범위 좁힘" }] }));
  assert.deepEqual(save(pm), [9, NAME]);
  assert.match(rawOf(replacePlan(body, pm.plan)).steps[0].task, /범위 좁힘/);
  assert.deepEqual(labels(withAfter(body, 7)), [9, NAME]);
  assert.deepEqual(labels(C.composeBody(body, C.parsePlan(body).plan, { v: 1, status: "implementing", step: 1 })), [9, NAME]);
  // 규칙에 안 맞아도 사람이 쓴 것이면 AI가 맞는 이름을 적기 전에는 남는다
  const long = bodyOf({ plain: TOO_LONG, ...PLAN });
  assert.deepEqual(labels(replacePlan(long, pm.plan)), [undefined, TOO_LONG]);
  assert.deepEqual(labels(replacePlan(bodyOf(PLAN), pm.plan)), [undefined, undefined], "없던 칸을 만들지 않음");
  // 계획 블록을 고쳐 쓰는 파일이 새로 생기면 이 테스트에 길을 더한다
  const dir = new URL("./", import.meta.url), writers = fs.readdirSync(dir).filter((f) => f.endsWith(".mjs") && !f.endsWith(".test.mjs") && /\.replace\((?:C\.)?planBlockRe/.test(fs.readFileSync(new URL(f, dir), "utf8")));
  assert.deepEqual(writers.sort(), ["plain.mjs", "plan-next.mjs", "plan-revise.mjs", "prewrite.mjs"]);
});

test("2.244.0 이름 고르기: 맞는 지금 이름 → 맞는 새 이름 → 지금 이름 → 새 이름, 본문을 깨뜨릴 새 이름은 버리고, 두 번 거쳐도 같다", () => {
  const pick = (old, plain) => { const a = keepRaw({ plain }, { plain: old }); assert.deepEqual(keepRaw(a, { plain: old }), a); return a.plain; };
  assert.equal(pick(NAME, "다른 이름"), NAME);
  assert.equal(pick(undefined, ` ${NAME} `), NAME);
  for (const old of [TOO_LONG, 3, "#12 고치기"]) { assert.equal(pick(old, NAME), NAME); assert.equal(pick(old, "english"), old); assert.equal(pick(old, undefined), old); }
  assert.equal(pick("", TOO_LONG), TOO_LONG, "조금 틀린 이름은 남겨 다음에 고치게 함");
  for (const bad of ["```json", "가".repeat(201), 3, {}, null, " "]) assert.equal(pick(undefined, bad), undefined);
});

test("2.244.0 고친 곳만 적은 결과: plain을 채우고, plain이 틀려도 다른 고침을 막거나 계획 전체를 다시 쓰게 하지 않는다", () => {
  const good = { step: 1, field: "task", find: "일 1", replace: "새 일" }, run = (part, old = PLAN) => checkRevised(JSON.stringify({ partial: true, ...part }), old, { final: false, whole: false });
  assert.equal(run({ plain: NAME }).plan?.plain, NAME, "이름만 채워도 '바뀌는 것이 없음'이 아님");
  assert.equal(run({ edits: [{ step: null, field: "plain", find: "", replace: NAME }] }).plan?.plain, NAME);
  assert.equal(run({ edits: [{ step: null, field: "plain", find: "core.mjs", replace: "거짓 알림" }] }, { ...PLAN, plain: "core.mjs 고치기" }).plan?.plain, "거짓 알림 고치기");
  for (const plain of BAD) {
    const r = run({ plain, edits: [good, { step: null, field: "plain", find: "없는 글", replace: 3 }] });
    assert.deepEqual([r.ok, r.plan?.steps[0].task], [true, "새 일"], `${JSON.stringify(plain)} ${r.error}`);
  }
  // 다른 칸의 검사는 그대로: 하나라도 틀리면 아무것도 넣지 않음
  assert.equal(run({ plain: NAME, edits: [{ ...good, find: "없는 글" }] }).retryWhole, true);
  assert.equal(applyChanges(PLAN, { partial: true, plain: NAME, goal: "g" }).ok, false);
});

test("2.244.0 rawFields·withPlain: 못 읽는 본문은 빈 값·그대로, 다른 글은 원문 그대로 둔다", () => {
  for (const bad of [undefined, null, "", "계획 없음", "```json\n{깨짐\n```", "```json\nnull\n```", "```json\n[1]\n```"]) { assert.deepEqual(rawFields(bad), {}); assert.equal(withPlain(bad, NAME), bad); }
  assert.deepEqual(rawFields(bodyOf({ ...PLAN, phase: null, plain: "" })), {});
  const body = bodyOf({ ...PLAN, model: "Opus-X".toLowerCase(), note: "엔진이 모르는 칸" }), out = withPlain(body, "$& 이름");
  assert.deepEqual(rawOf(out), { plain: "$& 이름", ...rawOf(body) });
  assert.ok(out.startsWith("앞글") && out.endsWith("뒷글"));
  assert.equal(hashOf(out), hashOf(body));
  assert.equal(withPlain(out, "$& 이름"), out);
  assert.equal(withPlain(body, undefined), body);
  const d = decideRevise({ issue: { state: "open", title: "[plan] x", labels: [], body: bodyOf({ ...PLAN, plain: 3 }) }, comments: [{ user: { id: 41898282, type: "Bot", login: "github-actions[bot]" }, body: reviewComment({ round: 1, hash: "h", reviewer: "claude", review: { verdict: "REVISE", summary: "s", findings: [] } }) }], owner: "o", auto: true });
  assert.equal(d.plan.plain, 3, "틀린 값도 숨기지 않고 고치는 AI에게 보임");
});

test("2.244.0 계획 양식(.github/ISSUE_TEMPLATE/orch-plan.md)의 예시마다 plain이 있고, 안내 글을 그대로 두고 올려도 진짜 이름으로 굳지 않는다", () => {
  const md = fs.readFileSync(new URL("../../.github/ISSUE_TEMPLATE/orch-plan.md", import.meta.url), "utf8");
  const blocks = [...md.matchAll(C.planBlockRe("g"))].map((m) => JSON.parse(m[1]));
  assert.equal(blocks.length, 2);
  assert.match(plainProblem(blocks[0].plain), /20자까지/, "안내 글은 규칙에 안 맞아 고치는 AI가 새로 적음");
  assert.equal(plainProblem(blocks[1].plain), null);
});
