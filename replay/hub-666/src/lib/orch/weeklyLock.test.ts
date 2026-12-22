// 2.103.0 Claude 주간 사용량 잠금 — 상황판 쪽 재발 방지.
// ① weeklyLock.ts(화면) 규칙 = scripts/orch/core.mjs(엔진) 규칙 (같은 값이면 같은 잠금 %·같은 잠김 판정)
// ② POST claude-cap: 10단위만 저장, 저장한 값 = 다음 GET 화면 값, 엔진을 깨움
import assert from "node:assert/strict";
import test from "node:test";
import path from "node:path";
import Module from "node:module";
import { WEEKLY_CAP_LABEL, WEEKLY_MEMO_LABEL, HUB_REPO, SANDBOX_REPO, capFor, capValue, parseWeekMemo, pickWeekReading, validCap, weekMemo, weeklyCapSaveText, weeklyLockLines, weeklyLockView, kstShort, type WeekReading } from "./weeklyLock";
import { resetRepoCacheForTest } from "./repoCache";
import { resetCodexCacheForTest } from "./codexLive";
import { claudeLive, resetLiveCacheForTest } from "./liveUsage";
import { resetWeekMemoSyncForTest, syncWeekMemo } from "./weekMemoSync";
import { writeWeekMemo } from "./github";
import fs from "node:fs";

type Core = {
  validCap: (v: unknown) => number | null;
  capFor: (raw: unknown, nowMs: number) => number;
  capValue: (pct: unknown, resetsAt: unknown, nowMs: number) => string | null;
  weekMemo: (r: WeekReading) => string;
  parseWeekMemo: (d: unknown) => WeekReading | null;
  pickWeekReading: (rs: unknown[], nowMs: number) => WeekReading | null;
  weeklyLockReason: (r: WeekReading | null, cap: number, nowMs: number) => string | null;
  WEEKLY_CAP_STEPS: number[];
  WEEKLY_CAP_DEFAULT: number;
  WEEKLY_CAP_LABEL: string;
  WEEKLY_MEMO_LABEL: string;
};
async function core(): Promise<Core> {
  const { pathToFileURL } = await import("node:url");
  return (new Function("p", "return import(p)") as (p: string) => Promise<Core>)(pathToFileURL(path.resolve("scripts/orch/core.mjs")).href);
}

const NOW = Date.parse("2026-12-18T06:00:00Z");
const RESET = "2026-12-24T15:00:00.000Z";
const iso = (min: number) => new Date(NOW + min * 60_000).toISOString();

test("2.103.0 화면 규칙 = 엔진 규칙(10단위·초기화 후 50·메모 형식·최신 기록 고르기·잠김 판정)", async () => {
  const C = await core();
  assert.equal(C.WEEKLY_CAP_LABEL, WEEKLY_CAP_LABEL);
  assert.equal(C.WEEKLY_MEMO_LABEL, WEEKLY_MEMO_LABEL);
  assert.equal(C.WEEKLY_CAP_DEFAULT, 50);
  const caps: unknown[] = [0, 5, 10, "10", 20, 49, 50, 55, 60, 70, 80, 90, 100, 110, "abc", "", null, undefined, " 30 ", "50%", 50.5, -10];
  for (const v of caps) assert.equal(validCap(v), C.validCap(v), `validCap(${JSON.stringify(v)})`);
  const nows = [NOW, Date.parse(RESET) - 1, Date.parse(RESET), Date.parse(RESET) + 1, NOW - 9 * 24 * 3600_000];
  const raws = ["", `70@${RESET}`, `55@${RESET}`, `30@${iso(-1)}`, `100@${RESET}`, "70", `70@${new Date(NOW + 9 * 24 * 3600_000).toISOString()}`, "abc@x"];
  for (const n of nows) for (const r of raws) assert.equal(capFor(r, n), C.capFor(r, n), `capFor(${r}, ${n})`);
  for (const p of [10, 55, 70, "abc"]) for (const r of [RESET, null, iso(-1), "x"]) assert.equal(capValue(p, r, NOW), C.capValue(p, r, NOW), `capValue(${p}, ${r})`);
  const readings: WeekReading[] = [
    { pct: 63.4, resetsAt: RESET, checkedAt: iso(-5) },
    { pct: 40, resetsAt: RESET, checkedAt: iso(-60) },
    { pct: 100, resetsAt: iso(-60), checkedAt: iso(-3 * 24 * 60) },
    { pct: 90, resetsAt: RESET, checkedAt: iso(30) },
  ];
  for (const r of readings) {
    assert.equal(weekMemo(r), C.weekMemo(r));
    assert.deepEqual(parseWeekMemo(weekMemo(r)), C.parseWeekMemo(C.weekMemo(r)));
  }
  for (const set of [readings, readings.slice(1), readings.slice(2), [readings[1], readings[0]], []]) {
    assert.deepEqual(pickWeekReading(set, NOW), C.pickWeekReading(set, NOW));
  }
  // 잠김 판정: 화면의 locked = 엔진이 잠금 이유를 만드는지
  for (const cap of [`50@${RESET}`, `60@${RESET}`, `70@${RESET}`, "", `30@${iso(-1)}`]) {
    for (const set of [readings, readings.slice(1), readings.slice(2)]) {
      const v = weeklyLockView(cap, set, NOW);
      assert.equal(v.cap, C.capFor(cap, NOW));
      assert.equal(v.locked, C.weeklyLockReason(C.pickWeekReading(set, NOW), C.capFor(cap, NOW), NOW) !== null, `${cap} ${JSON.stringify(set)}`);
    }
  }
});

test("2.103.0 화면 상태: 기한 지난 저장값은 50과 기한 없음, 유효하면 그 주 초기화 시각", () => {
  assert.deepEqual(weeklyLockView(`70@${RESET}`, [], NOW), { cap: 70, stored: `70@${RESET}`, reading: null, locked: false, capUntil: RESET });
  const old = weeklyLockView(`50@${iso(-1)}`, [], NOW);
  assert.equal(old.cap, 50);
  assert.equal(old.capUntil, null, "지난 주 기한은 보여 주지 않음");
  const r = { pct: 51, resetsAt: RESET, checkedAt: iso(-1) };
  assert.equal(weeklyLockView("", [r], NOW).locked, true, "저장값 없으면 기본 50%로 잠김");
  assert.equal(weeklyLockView(`60@${RESET}`, [r], NOW).locked, false);
});

// ---------------------------------------------------------------- route.ts claude-cap

const buildRoot = path.resolve(__dirname, "../..");
type Resolve = (request: string, ...rest: unknown[]) => string;
const M = Module as unknown as { _resolveFilename: Resolve };
const origResolve = M._resolveFilename;
M._resolveFilename = function (request: string, ...rest: unknown[]) {
  return origResolve.call(this, request.startsWith("@/") ? path.join(buildRoot, request.slice(2)) : request, ...rest);
};

const ADMIN = "test-admin-token-for-weekly-lock";
const REPO = "o/r";
type Call = { host: string; method: string; path: string; body?: string };
/** 실시간 Claude(Anthropic) 가짜 응답: live 가 있으면 usage 가 그 값을 주고, fail 이면 usage 500 · messages 401. */
type LiveOpt = { live?: { pct: number; resetsAt: string }; fail?: boolean };
/** 2.104.6 메모 라벨 실패 흉내(참조로 넘겨 테스트가 중간에 바꿀 수 있음): failMemoWrites=N → 허브 메모 PATCH·POST 처음 N번 500, failMemoReads → 메모 라벨 GET 500. */
type MemoOpt = { failMemoWrites?: number; failMemoReads?: boolean; hangMemoReads?: boolean; abortedReads?: number; onHubMemoGet?: (n: number) => Promise<void> | void; holdMemoWrites?: Promise<void> };

function fakeGitHub(labels: Record<string, Record<string, string>>, liveOpt: LiveOpt = {}, memoOpt: MemoOpt = {}) {
  const calls: Call[] = [];
  let hubMemoGets = 0;
  const f = (async (url: string | URL, init?: RequestInit) => {
    const u = new URL(String(url));
    const method = init?.method ?? "GET";
    calls.push({ host: u.hostname, method, path: u.pathname, body: init?.body ? String(init.body) : undefined });
    const json = (status: number, j: unknown) => new Response(JSON.stringify(j), { status, headers: { "content-type": "application/json" } });
    if (u.hostname === "api.anthropic.com") {
      if (u.pathname === "/api/oauth/usage" && method === "GET" && liveOpt.live && !liveOpt.fail) return json(200, { seven_day: { utilization: liveOpt.live.pct, resets_at: liveOpt.live.resetsAt } });
      if (u.pathname === "/api/oauth/usage") return json(500, {});
      return json(401, {});
    }
    const m = /^\/repos\/([^/]+\/[^/]+)(\/.*)?$/.exec(u.pathname);
    if (!m) return json(404, {});
    const [, repo, rest = ""] = m;
    const lm = /^\/labels\/(.+)$/.exec(rest);
    if (lm) {
      const name = decodeURIComponent(lm[1]);
      if (name === WEEKLY_MEMO_LABEL && method === "GET" && memoOpt.failMemoReads) return json(500, {});
      if (name === WEEKLY_MEMO_LABEL && method === "GET" && memoOpt.hangMemoReads) {
        return new Promise<Response>((_, reject) => init?.signal?.addEventListener("abort", () => { memoOpt.abortedReads = (memoOpt.abortedReads ?? 0) + 1; reject(new Error("aborted")); }));
      }
      if (name === WEEKLY_MEMO_LABEL && repo === HUB_REPO && method === "GET" && memoOpt.onHubMemoGet) await memoOpt.onHubMemoGet(++hubMemoGets);
      if (name === WEEKLY_MEMO_LABEL && repo === HUB_REPO && method === "PATCH" && memoOpt.holdMemoWrites) await memoOpt.holdMemoWrites; // 풀 때까지 허브 메모 쓰기 응답을 미룸
      if (name === WEEKLY_MEMO_LABEL && repo === HUB_REPO && method === "PATCH" && (memoOpt.failMemoWrites ?? 0) > 0) { memoOpt.failMemoWrites!--; return json(500, {}); }
      if (method === "GET") return labels[repo]?.[name] == null ? json(404, { message: "Not Found" }) : json(200, { name, description: labels[repo][name] });
      if (method === "PATCH") {
        if (labels[repo]?.[name] == null) return json(404, { message: "Not Found" });
        labels[repo][name] = JSON.parse(String(init!.body)).description;
        return json(200, {});
      }
    }
    if (rest === "/labels" && method === "POST" && repo === HUB_REPO && memoOpt.holdMemoWrites && JSON.parse(String(init!.body)).name === WEEKLY_MEMO_LABEL) await memoOpt.holdMemoWrites;
    if (rest === "/labels" && method === "POST" && repo === HUB_REPO && (memoOpt.failMemoWrites ?? 0) > 0 && JSON.parse(String(init!.body)).name === WEEKLY_MEMO_LABEL) { memoOpt.failMemoWrites!--; return json(500, {}); }
    if (rest === "/labels" && method === "POST") { const b = JSON.parse(String(init!.body)); (labels[repo] ??= {})[b.name] = b.description; return json(201, {}); }
    if (rest === "/actions/workflows/orchestrator.yml/dispatches" && method === "POST") return new Response(null, { status: 204 });
    if (method !== "GET") return json(404, {});
    if (rest === "") return json(200, { homepage: null });
    if (rest === "/issues" || rest.endsWith("/runs") || rest === "/actions/variables") return json(200, rest === "/issues" ? [] : { total_count: 0, workflow_runs: [], variables: [] });
    return json(404, { message: "Not Found" });
  }) as typeof fetch;
  return { f, calls, labels };
}

async function withRoute(labels: Record<string, Record<string, string>>, env: Record<string, string | undefined>, run: (h: { post: (b: unknown, h?: Record<string, string>) => Promise<Response>; get: (q?: string) => Promise<{ weeklyLock: ReturnType<typeof weeklyLockView> }>; calls: Call[]; labels: typeof labels; opts: MemoOpt }) => Promise<void>, liveOpt: LiveOpt = {}, opts: MemoOpt = {}) {
  const keys = ["ORCH_REPOS", "ORCH_REGISTRY", "GITHUB_REPO", "ORCH_GITHUB_TOKEN", "GITHUB_READ_TOKEN", "GITHUB_TOKEN", "CONTROL_ADMIN_TOKEN", "CONTROL_READ_TOKEN", "ORCH_SELF_REPO", "ORCH_CLAUDE_TOKEN"];
  const saved = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  const savedFetch = globalThis.fetch;
  const g = fakeGitHub(labels, liveOpt, opts);
  resetRepoCacheForTest();
  resetCodexCacheForTest();
  resetLiveCacheForTest();
  resetWeekMemoSyncForTest();
  try {
    for (const k of keys) delete process.env[k];
    for (const [k, v] of Object.entries(env)) if (v !== undefined) process.env[k] = v;
    globalThis.fetch = g.f;
    const { GET, POST } = await import("../../app/api/orch/route");
    const admin = { "x-admin-token": ADMIN };
    const post = (b: unknown, h: Record<string, string> = admin) => POST(new Request("http://localhost/api/orch", { method: "POST", headers: { "content-type": "application/json", ...h }, body: JSON.stringify(b) }));
    const get = async (q = "") => {
      const r = await GET(new Request(`http://localhost/api/orch${q}`, { headers: admin }));
      assert.equal(r.status, 200);
      return (await r.json()) as { weeklyLock: ReturnType<typeof weeklyLockView> };
    };
    await run({ post, get, calls: g.calls, labels: g.labels, opts });
  } finally {
    globalThis.fetch = savedFetch;
    for (const k of keys) if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k];
    resetRepoCacheForTest();
    resetCodexCacheForTest();
    resetLiveCacheForTest();
    resetWeekMemoSyncForTest();
  }
}
const ENV = { ORCH_REPOS: REPO, ORCH_REGISTRY: "off", ORCH_GITHUB_TOKEN: "ghp_test_write_token", CONTROL_ADMIN_TOKEN: ADMIN };

test("2.103.0 POST claude-cap: 10단위가 아니면 400, 인증 없으면 401, 쓰기 토큰 없으면 503 — GitHub 호출 0", async () => {
  const future = new Date(Date.now() + 3 * 24 * 3600_000).toISOString();
  await withRoute({ [REPO]: { [WEEKLY_MEMO_LABEL]: weekMemo({ pct: 30, resetsAt: future, checkedAt: new Date().toISOString() }) } }, ENV, async ({ post, calls }) => {
    for (const value of [55, 0, 5, 110, "abc", null, "50%"]) {
      const r = await post({ action: "claude-cap", value });
      assert.equal(r.status, 400, String(value));
      assert.equal(((await r.json()) as { error: string }).error, "bad_cap");
    }
    assert.equal((await post({ action: "claude-cap", value: 70 }, {})).status, 401);
    assert.equal(calls.length, 0);
  });
  await withRoute({}, { ...ENV, ORCH_GITHUB_TOKEN: undefined, GITHUB_READ_TOKEN: "ghp_read_only" }, async ({ post, calls }) => {
    assert.equal((await post({ action: "claude-cap", value: 70 })).status, 503);
    assert.equal(calls.filter((c) => c.method !== "GET").length, 0);
  });
});

test("2.103.0 POST claude-cap 70 → 허브에 '70@그 주 초기화' 저장, 엔진 깨움, 다음 GET 화면 값 = 저장 값", async () => {
  const reset = new Date(Date.now() + 3 * 24 * 3600_000).toISOString();
  const memo = weekMemo({ pct: 63, resetsAt: reset, checkedAt: new Date(Date.now() - 60_000).toISOString() });
  await withRoute({ [REPO]: { [WEEKLY_MEMO_LABEL]: memo } }, ENV, async ({ post, get, calls, labels }) => {
    const before = await get();
    assert.equal(before.weeklyLock.cap, 50, "저장값 없으면 기본 50");
    assert.equal(before.weeklyLock.locked, true, "63% ≥ 50%");
    const r = await post({ action: "claude-cap", value: 70 });
    assert.equal(r.status, 200);
    const j = (await r.json()) as { ok: boolean; cap: number; stored: string; woke: string[] };
    assert.equal(j.ok, true);
    assert.equal(j.cap, 70);
    assert.equal(j.stored, `70@${reset}`, "기한 = 기록의 주간 초기화 시각");
    assert.equal(labels[HUB_REPO][WEEKLY_CAP_LABEL], j.stored);
    assert.ok(calls.some((c) => c.method === "POST" && c.path === `/repos/${REPO}/actions/workflows/orchestrator.yml/dispatches`), "엔진을 깨워 대기 작업을 이어감");
    const after = await get();
    assert.equal(after.weeklyLock.cap, 70);
    assert.equal(after.weeklyLock.stored, j.stored, "화면 값 = 저장 값");
    assert.equal(after.weeklyLock.locked, false, "63% < 70% → 풀림");
    assert.equal(after.weeklyLock.capUntil, reset);
    assert.deepEqual(Object.keys(labels).sort(), [HUB_REPO, REPO].sort(), "다른 저장소 라벨은 건드리지 않음");
    assert.ok(!(SANDBOX_REPO in labels));
  });
});

// 2.104.1 재발 방지: 저장은 GET 과 같은 규칙(pickWeekReading)으로 고른 유효 초기화 시각만 쓰고, 없으면 503 week_unknown.
const ENV_LIVE = { ...ENV, ORCH_CLAUDE_TOKEN: "sk-ant-fake-test-token" };
const DAY = 24 * 3600_000;
const inMs = (ms: number) => new Date(Date.now() + ms).toISOString();
const memoOf = (resetMs: number, checkedMs = -60_000, pct = 63) => weekMemo({ pct, resetsAt: inMs(resetMs), checkedAt: inMs(checkedMs) });
const githubWrites = (calls: Call[]) => calls.filter((c) => c.host === "api.github.com" && c.method !== "GET");

async function expectWeekUnknown(labels: Record<string, Record<string, string>>, env: Record<string, string | undefined>, opt: LiveOpt = {}, extra?: (calls: Call[]) => void) {
  await withRoute(labels, env, async ({ post, calls, labels: l }) => {
    const r = await post({ action: "claude-cap", value: 70 });
    assert.equal(r.status, 503);
    assert.equal(((await r.json()) as { error: string }).error, "week_unknown");
    assert.equal(l[HUB_REPO]?.[WEEKLY_CAP_LABEL], undefined, "허브 라벨을 만들지 않음");
    assert.equal(githubWrites(calls).length, 0, "GitHub 쓰기 0회");
    extra?.(calls);
  }, opt);
}

test("2.104.1 (a) 메모 라벨 없음·실시간 토큰 없음 → 503 week_unknown, 쓰기 0", async () => {
  await expectWeekUnknown({}, ENV);
  await expectWeekUnknown({ [REPO]: {} }, ENV);
});

test("2.104.1 (b) 메모 초기화 시각이 이미 지남 → 503 week_unknown, 쓰기 0", async () => {
  await expectWeekUnknown({ [REPO]: { [WEEKLY_MEMO_LABEL]: memoOf(-3600_000, -2 * 3600_000) } }, ENV);
});

test("2.104.1 (c) 실시간 resets_at 이 지남 + 유효 메모 → 메모 초기화 시각으로 저장", async () => {
  const reset = inMs(3 * DAY);
  const memo = weekMemo({ pct: 63, resetsAt: reset, checkedAt: inMs(-60_000) });
  await withRoute({ [REPO]: { [WEEKLY_MEMO_LABEL]: memo } }, ENV_LIVE, async ({ post, labels }) => {
    const r = await post({ action: "claude-cap", value: 70 });
    assert.equal(r.status, 200);
    const j = (await r.json()) as { stored: string };
    assert.equal(j.stored, `70@${reset}`);
    assert.equal(labels[HUB_REPO][WEEKLY_CAP_LABEL], j.stored);
  }, { live: { pct: 10, resetsAt: inMs(-3600_000) } });
});

test("2.104.1 (d) 실시간·메모 모두 유효하고 메모 checkedAt 이 더 새로우면 메모 초기화 시각", async () => {
  const memoReset = inMs(3 * DAY);
  const memo = weekMemo({ pct: 63, resetsAt: memoReset, checkedAt: inMs(60_000) }); // +5분까지 허용
  await withRoute({ [REPO]: { [WEEKLY_MEMO_LABEL]: memo } }, ENV_LIVE, async ({ post }) => {
    const r = await post({ action: "claude-cap", value: 70 });
    assert.equal(r.status, 200);
    assert.equal(((await r.json()) as { stored: string }).stored, `70@${memoReset}`);
  }, { live: { pct: 10, resetsAt: inMs(2 * DAY) } });
});

test("2.104.1 (e) 실시간만 유효(메모 없음) → 실시간 resets_at 으로 저장", async () => {
  const liveReset = inMs(2 * DAY);
  await withRoute({}, ENV_LIVE, async ({ post, labels }) => {
    const r = await post({ action: "claude-cap", value: 70 });
    assert.equal(r.status, 200);
    const j = (await r.json()) as { stored: string };
    assert.equal(j.stored, `70@${liveReset}`);
    assert.equal(labels[HUB_REPO][WEEKLY_CAP_LABEL], j.stored);
  }, { live: { pct: 10, resetsAt: liveReset } });
});

test("2.104.1 (f) 실시간 조회 실패 + 메모 없음 → 503 week_unknown, GitHub 쓰기 0, Anthropic usage GET 1·messages POST 1", async () => {
  await expectWeekUnknown({}, ENV_LIVE, { fail: true }, (calls) => {
    const a = calls.filter((c) => c.host === "api.anthropic.com");
    assert.equal(a.filter((c) => c.method === "GET" && c.path === "/api/oauth/usage").length, 1);
    assert.equal(a.filter((c) => c.method === "POST" && c.path === "/v1/messages").length, 1);
    assert.equal(a.length, 2);
  });
});

test("2.104.1 (g) 메모 checkedAt 이 지금+10분(5분 넘게 미래) → 503 week_unknown, 쓰기 0", async () => {
  await expectWeekUnknown({ [REPO]: { [WEEKLY_MEMO_LABEL]: memoOf(3 * DAY, 10 * 60_000) } }, ENV);
});

test("2.104.1 (h) 메모 초기화 시각이 지금+9일(8일 초과) → 503 week_unknown, 쓰기 0", async () => {
  await expectWeekUnknown({ [REPO]: { [WEEKLY_MEMO_LABEL]: memoOf(9 * DAY) } }, ENV);
});

test("2.104.1 (i) 경계 회귀: 고른 직후 초기화 시각이 지나도 7일 대체 없이 고른 시각 그대로 저장", async () => {
  const T0 = Date.parse("2026-12-18T06:00:00Z");
  const memo = weekMemo({ pct: 63, resetsAt: new Date(T0 + 1000).toISOString(), checkedAt: new Date(T0 - 60_000).toISOString() });
  const realNow = Date.now;
  let passed = false; // pickWeekReading 이 시각을 읽은 뒤
  Date.now = () => {
    if (passed) return T0 + 2000;
    if (/pickWeekReading/.test(new Error().stack ?? "")) { passed = true; return T0; }
    return T0;
  };
  try {
    await withRoute({ [REPO]: { [WEEKLY_MEMO_LABEL]: memo } }, ENV, async ({ post, labels }) => {
      const r = await post({ action: "claude-cap", value: 70 });
      assert.equal(r.status, 200);
      const j = (await r.json()) as { stored: string };
      assert.ok(passed, "pickWeekReading 안에서 시계를 읽었음");
      assert.equal(j.stored, `70@${new Date(T0 + 1000).toISOString()}`, "고른 직후 시각이 지나도 7일 대체 없음");
      assert.equal(labels[HUB_REPO][WEEKLY_CAP_LABEL], j.stored);
    });
  } finally {
    Date.now = realNow;
  }
});

test("2.104.1 weeklyCapSaveText: 저장 결과 문구 표(성공·write_unconfigured·week_unknown·기타 error·body null)", () => {
  const W = "쓰기 설정 안내";
  const WEEK = "주간 초기화 시각을 아직 몰라 저장하지 않았어요 · 잠시 뒤 다시 골라 주세요";
  const rows: [boolean, { ok?: boolean; cap?: number; error?: string } | null, string][] = [
    [true, { ok: true, cap: 70 }, "70%로 저장했어요"],
    [false, { error: "write_unconfigured" }, W],
    [false, { error: "week_unknown" }, WEEK],
    [false, { error: "boom" }, "저장 실패 · boom"],
    [false, null, "저장 실패"],
  ];
  for (const [httpOk, body, want] of rows) assert.equal(weeklyCapSaveText(httpOk, body, W), want);
  assert.doesNotMatch(weeklyCapSaveText(false, { error: "week_unknown" }, W), /week_unknown/);
});

// 2.104.0 재발 방지: AI ON/OFF 맨 위 주간 잠금 두 줄(사용자가 정한 문구 12-18).
test("2.104.0 weeklyLockLines: 현상태 문구 두 가지만, '지금:·넘으면:·풀림:' 없음", () => {
  const r: WeekReading = { pct: 30, resetsAt: RESET, checkedAt: iso(-1) };
  assert.equal(weeklyLockLines({ locked: false, reading: r, capUntil: null }).state, "현상태: 운영 중");
  assert.equal(weeklyLockLines({ locked: true, reading: { ...r, pct: 60 }, capUntil: null }).state, "현상태: 주간 허용 한도 초과로 멈춤");
  for (const locked of [true, false]) {
    const { state, hint } = weeklyLockLines({ locked, reading: r, capUntil: null });
    assert.doesNotMatch(state + hint, /지금:|넘으면:|풀림:/);
  }
});

test("2.104.0 weeklyLockLines: 초기화 시각은 Claude가 준 값 그대로(고정값 아님) — 값이 바뀌면 문구도 바뀜", () => {
  const a = weeklyLockLines({ locked: false, reading: { pct: 10, resetsAt: "2026-12-24T15:00:00.000Z", checkedAt: iso(-1) }, capUntil: null }).hint;
  const b = weeklyLockLines({ locked: false, reading: { pct: 10, resetsAt: "2026-12-31T06:30:00.000Z", checkedAt: iso(-1) }, capUntil: null }).hint;
  assert.equal(a, "한도가 찼을 경우: % 올리거나 12/25 0시 초기화 예정");
  assert.equal(b, "한도가 찼을 경우: % 올리거나 12/31 15시 30분 초기화 예정");
  // 사용량 기록이 없으면 잠금을 저장한 주의 초기화 시각, 그것도 없으면 '확인 중'(지어내지 않음)
  assert.equal(weeklyLockLines({ locked: false, reading: null, capUntil: "2026-12-24T15:00:00.000Z" }).hint, "한도가 찼을 경우: % 올리거나 12/25 0시 초기화 예정");
  assert.match(weeklyLockLines({ locked: false, reading: null, capUntil: null }).hint, /시각 확인 중/);
  assert.equal(kstShort("bad"), null);
});

test("2.104.0 화면 값 = 저장 값: weeklyLockView 의 cap·locked 가 두 줄과 선택 칸에 그대로", () => {
  const capRaw = capValue(70, RESET, NOW)!;
  const v = weeklyLockView(capRaw, [{ pct: 72, resetsAt: RESET, checkedAt: iso(-2) }], NOW);
  assert.equal(v.cap, 70);
  assert.equal(weeklyLockLines(v).state, "현상태: 주간 허용 한도 초과로 멈춤");
  const v2 = weeklyLockView(capRaw, [{ pct: 69, resetsAt: RESET, checkedAt: iso(-2) }], NOW);
  assert.equal(weeklyLockLines(v2).state, "현상태: 운영 중");
});

// 2.104.4 재발 방지: 초기화 안내는 운영 중·멈춤 상관없이 같은 문구로 항상 나온다(사용자 12-18).
test("2.104.4 weeklyLockLines: '한도가 찼을 경우:' 안내는 잠김 여부와 상관없이 같다", () => {
  const r = { pct: 10, resetsAt: "2026-12-24T15:00:00.000Z", checkedAt: new Date().toISOString() };
  const open = weeklyLockLines({ locked: false, reading: r, capUntil: null }).hint;
  const shut = weeklyLockLines({ locked: true, reading: r, capUntil: null }).hint;
  assert.equal(open, "한도가 찼을 경우: % 올리거나 12/25 0시 초기화 예정");
  assert.equal(shut, open);
});

// 2.104.6 재발 방지: 상황판이 본 실시간 주간 사용량을 허브 메모에 확실히 남긴다(실패하면 다음 GET에서 다시, 같은 값 최대 3번),
// 동시 GET은 한 번만 쓰고, 엔진이 쓴 더 새 허브 메모는 덮지 않는다.
const hubMemoWrites = (calls: Call[]) => calls.filter((c) => c.host === "api.github.com" && (c.method === "PATCH" || c.method === "POST") && c.path.startsWith(`/repos/${HUB_REPO}/labels`));

test("2.104.6 GET: 첫 허브 메모 쓰기 500 → 다음 GET에서 다시 써서 메모 = 실시간 값, 그 뒤 쓰기 0회", async () => {
  await withRoute({}, ENV_LIVE, async ({ get, calls, labels }) => {
    await claudeLive(process.env); // 60초 캐시를 채워 이어지는 GET이 같은 checkedAt을 쓰게
    const first = await get();
    assert.equal(first.weeklyLock.locked, true, "63% ≥ 기본 50% — 메모 쓰기 실패와 상관없이 화면 그대로");
    assert.equal(first.weeklyLock.reading?.pct, 63);
    assert.equal(labels[HUB_REPO]?.[WEEKLY_MEMO_LABEL], undefined, "첫 쓰기 500");
    assert.equal(hubMemoWrites(calls).length, 1);
    const second = await get();
    assert.deepEqual(second.weeklyLock.reading, first.weeklyLock.reading, "같은 60초 캐시 값");
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(first.weeklyLock.reading!));
    const n = hubMemoWrites(calls).length;
    await get();
    assert.equal(hubMemoWrites(calls).length, n, "성공 뒤에는 다시 쓰지 않음");
  }, { live: { pct: 63, resetsAt: inMs(2 * DAY) } }, { failMemoWrites: 1 });
});

test("2.104.6 GET 동시 두 번: 허브 메모 PATCH 1회·POST /labels 1회", async () => {
  await withRoute({}, ENV_LIVE, async ({ get, calls, labels }) => {
    await claudeLive(process.env);
    const [a, b] = await Promise.all([get(), get()]);
    assert.deepEqual(a.weeklyLock.reading, b.weeklyLock.reading);
    const w = hubMemoWrites(calls);
    assert.equal(w.filter((c) => c.method === "PATCH").length, 1, "메모 내용이 아니라 호출 수로 중복 확인");
    assert.equal(w.filter((c) => c.method === "POST" && c.path === `/repos/${HUB_REPO}/labels`).length, 1);
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(a.weeklyLock.reading!));
  }, { live: { pct: 63, resetsAt: inMs(2 * DAY) } });
});

test("2.104.6 GET: 이 프로세스가 A를 쓴 뒤 엔진이 쓴 더 새 C는 그대로(쓰기 0회)", async () => {
  await withRoute({}, ENV_LIVE, async ({ get, calls, labels }) => {
    await claudeLive(process.env);
    const first = await get();
    const A = first.weeklyLock.reading!;
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(A), "lastIssued = A");
    const C = weekMemo({ pct: 80, resetsAt: A.resetsAt, checkedAt: new Date(Date.parse(A.checkedAt) + 60_000).toISOString() });
    labels[HUB_REPO][WEEKLY_MEMO_LABEL] = C; // 엔진이 더 새 값 C를 기록
    const n = hubMemoWrites(calls).length;
    const fresh = await get("?fresh=1");
    assert.equal(fresh.weeklyLock.reading?.pct, 80, "화면은 더 새 C");
    await get();
    assert.equal(hubMemoWrites(calls).length, n, "허브 메모 PATCH·POST 늘지 않음");
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], C);
  }, { live: { pct: 60, resetsAt: inMs(2 * DAY) } });
});

test("2.104.6 GET: A 쓰기 뒤 엔진이 더 새 C, 그 사이 확인한 B(같은 값) → 쓰기 0회, C 그대로", async () => {
  const liveOpt: LiveOpt = { live: { pct: 61, resetsAt: inMs(2 * DAY) } };
  await withRoute({}, ENV_LIVE, async ({ get, calls, labels }) => {
    await claudeLive(process.env, false, Date.now() - 30_000); // A: 30초 전 확인
    const A = (await get()).weeklyLock.reading!;
    assert.equal(A.pct, 61);
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(A));
    liveOpt.live = { pct: 60, resetsAt: A.resetsAt };
    await claudeLive(process.env, true, Date.now() - 10_000); // B: A보다 새롭고 C보다 오래됨
    const C = weekMemo({ pct: 60, resetsAt: A.resetsAt, checkedAt: new Date().toISOString() });
    labels[HUB_REPO][WEEKLY_MEMO_LABEL] = C;
    const n = hubMemoWrites(calls).length;
    const stale = await get(); // 메모 캐시는 C를 모름 → 쓰기 직전 다시 읽기가 막음
    assert.equal(stale.weeklyLock.reading?.pct, 60);
    assert.ok(Date.parse(stale.weeklyLock.reading!.checkedAt) > Date.parse(A.checkedAt));
    assert.equal(hubMemoWrites(calls).length, n, "낡은 캐시: PATCH·POST 0회");
    await get("?fresh=1"); // C를 읽음 → 더 새 메모(값이 같아도 newer)
    assert.equal(hubMemoWrites(calls).length, n, "PATCH·POST 0회");
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], C, "C 문자열 그대로");
  }, liveOpt);
});

test("2.104.6 GET: 다른 저장소의 더 새 메모는 값이 같아도 newer — 허브에 쓰지 않음", async () => {
  // 허브 다시 읽기로는 못 보는 경우(더 새 C가 o/r 메모에만 있음): 판단 순서(newer를 same보다 먼저)만이 막는다.
  const liveOpt: LiveOpt = { live: { pct: 61, resetsAt: inMs(2 * DAY) } };
  await withRoute({}, ENV_LIVE, async ({ get, calls, labels }) => {
    await claudeLive(process.env, false, Date.now() - 30_000);
    const A = (await get()).weeklyLock.reading!;
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(A), "lastIssued = A(61%)");
    liveOpt.live = { pct: 60, resetsAt: A.resetsAt };
    await claudeLive(process.env, true, Date.now() - 10_000); // B(60%)
    const C = weekMemo({ pct: 60, resetsAt: A.resetsAt, checkedAt: new Date().toISOString() });
    labels[REPO] = { [WEEKLY_MEMO_LABEL]: C };
    const n = hubMemoWrites(calls).length;
    const v = await get("?fresh=1");
    assert.equal(v.weeklyLock.reading?.checkedAt, parseWeekMemo(C)!.checkedAt, "화면은 더 새 C");
    assert.equal(hubMemoWrites(calls).length, n, "허브 메모 PATCH·POST 0회");
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(A));
  }, liveOpt);
});

const flushIO = () => new Promise<void>((r) => setImmediate(r));

test("2.104.6 GET: 첫 허브 메모 읽기 시간 초과 → 제한 시간에 끝나고 쓰지 않음(더 새 C 보존)", { timeout: 20_000 }, async (t) => {
  const C = weekMemo({ pct: 80, resetsAt: inMs(2 * DAY), checkedAt: inMs(60_000) });
  await withRoute({ [HUB_REPO]: { [WEEKLY_MEMO_LABEL]: C } }, ENV_LIVE, async ({ get, calls, labels, opts }) => {
    await claudeLive(process.env);
    t.mock.timers.enable({ apis: ["setTimeout"] });
    try {
      let done = false;
      const p = get().then((v) => { done = true; return v; });
      for (let i = 0; i < 60 && !done; i++) { await flushIO(); t.mock.timers.tick(1000); } // 가짜 시계로 최대 60초
      assert.equal(done, true, "응답 없는 메모 읽기가 있어도 GET이 끝남");
      const v = await p;
      assert.equal(v.weeklyLock.reading?.pct, 63, "메모를 못 읽어 화면은 실시간 값");
      assert.ok((opts.abortedReads ?? 0) >= 2, "첫 조회(readWeeklyLock)도 signal로 중단 + 쓰기 직전 재조회도 중단");
      assert.equal(hubMemoWrites(calls).length, 0, "확인 불능이면 쓰지 않음");
      assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], C);
    } finally {
      t.mock.timers.reset();
    }
  }, { live: { pct: 63, resetsAt: inMs(2 * DAY) } }, { hangMemoReads: true });
});

test("2.104.6 GET: 쓰기 직전 재조회 지연 중 더 새 값이 same으로 등록되면 낡은 쓰기 0회(라우트 연결)", async () => {
  const R = inMs(2 * DAY);
  const M0 = weekMemo({ pct: 60, resetsAt: R, checkedAt: inMs(-120_000) });
  const liveOpt: LiveOpt = { live: { pct: 61, resetsAt: R } };
  await withRoute({ [HUB_REPO]: { [WEEKLY_MEMO_LABEL]: M0 } }, ENV_LIVE, async ({ get, calls, labels, opts }) => {
    await claudeLive(process.env, false, Date.now() - 30_000); // A(61%)
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    let seen = 0;
    opts.onHubMemoGet = (n) => { seen = n; return n === 2 ? gate : undefined; }; // 1 = GET의 메모 읽기, 2 = A 쓰기 직전 재조회
    const p1 = get();
    for (let i = 0; i < 200 && seen < 2; i++) await flushIO();
    assert.equal(seen, 2, "A가 쓰기 직전 재조회에서 멈춤");
    liveOpt.live = { pct: 60, resetsAt: R };
    await claudeLive(process.env, true); // B(60%, 더 새) — 메모 M0과 같은 값 → same
    const p2 = get();
    for (let i = 0; i < 5; i++) await flushIO();
    release();
    const [a, b] = await Promise.all([p1, p2]);
    assert.equal(a.weeklyLock.reading?.pct, 61);
    assert.equal(b.weeklyLock.reading?.pct, 60);
    assert.equal(hubMemoWrites(calls).length, 0, "낡은 A의 PATCH·POST 0회");
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], M0, "메모 보존");
  }, liveOpt);
});

test("2.104.6 GET: pct는 같고 초기화 시각만 바뀐 더 새 실시간 값은 허브에 기록", async () => {
  const M0 = weekMemo({ pct: 63, resetsAt: inMs(2 * DAY), checkedAt: inMs(-120_000) });
  const R2 = inMs(3 * DAY);
  await withRoute({ [HUB_REPO]: { [WEEKLY_MEMO_LABEL]: M0 } }, ENV_LIVE, async ({ get, calls, labels }) => {
    await claudeLive(process.env);
    const v = await get();
    assert.equal(v.weeklyLock.reading?.pct, 63);
    assert.equal(hubMemoWrites(calls).filter((c) => c.method === "PATCH").length, 1, "초기화 시각이 다르면 다른 값");
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(v.weeklyLock.reading!));
    assert.equal(parseWeekMemo(labels[HUB_REPO][WEEKLY_MEMO_LABEL])!.resetsAt, new Date(Date.parse(R2)).toISOString());
  }, { live: { pct: 63, resetsAt: R2 } });
});

test("2.104.6 GET: 허브 메모와 확인 시각이 같고 pct가 다른 실시간 값은 newer — 쓰기 0회, 메모 그대로", async () => {
  const T = Date.now() - 30_000;
  const M0 = weekMemo({ pct: 70, resetsAt: inMs(2 * DAY), checkedAt: new Date(T).toISOString() });
  await withRoute({ [HUB_REPO]: { [WEEKLY_MEMO_LABEL]: M0 } }, ENV_LIVE, async ({ get, calls, labels }) => {
    await claudeLive(process.env, false, T); // 실시간 checkedAt = 메모 checkedAt
    const v = await get();
    assert.equal(v.weeklyLock.reading?.checkedAt, new Date(T).toISOString());
    assert.equal(hubMemoWrites(calls).length, 0, "같은 시각의 다른 값은 덮지 않음(PATCH·POST 0회)");
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], M0);
  }, { live: { pct: 63, resetsAt: inMs(2 * DAY) } });
});

test("2.104.6 GET: 허브 메모 읽기 500이면 쓰지 않음(더 새 C 보존)", async () => {
  const C = weekMemo({ pct: 80, resetsAt: inMs(2 * DAY), checkedAt: inMs(60_000) });
  await withRoute({ [HUB_REPO]: { [WEEKLY_MEMO_LABEL]: C } }, ENV_LIVE, async ({ get, calls, labels, opts }) => {
    await claudeLive(process.env);
    const v = await get();
    assert.equal(v.weeklyLock.reading?.pct, 63, "메모를 못 읽어 화면은 실시간 값");
    assert.equal(hubMemoWrites(calls).length, 0, "확인 불능이면 쓰지 않음");
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], C);
    opts.failMemoReads = false;
    await get("?fresh=1");
    assert.equal(hubMemoWrites(calls).length, 0);
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], C);
  }, { live: { pct: 63, resetsAt: inMs(2 * DAY) } }, { failMemoReads: true });
});

test("2.104.6 GET: 낡은 메모 캐시로 써야 한다고 봐도 쓰기 직전 다시 읽어 더 새 C 보존", async () => {
  const liveOpt: LiveOpt = { live: { pct: 60, resetsAt: inMs(2 * DAY) } };
  await withRoute({}, ENV_LIVE, async ({ get, calls, labels }) => {
    await claudeLive(process.env);
    const A = (await get()).weeklyLock.reading!;
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(A));
    const C = weekMemo({ pct: 80, resetsAt: A.resetsAt, checkedAt: inMs(2 * 60_000) });
    labels[HUB_REPO][WEEKLY_MEMO_LABEL] = C;
    liveOpt.live = { pct: 61, resetsAt: A.resetsAt };
    await claudeLive(process.env, true); // 새 실시간 값 B(C보다 오래됨)
    const n = hubMemoWrites(calls).length;
    const v = await get(); // 메모 캐시엔 C가 없음
    assert.equal(v.weeklyLock.reading?.pct, 61);
    assert.equal(hubMemoWrites(calls).length, n, "PATCH·POST 0회");
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], C);
  }, liveOpt);
});

// 2.104.6 POST claude-cap: 엔진을 깨우기 전에 실시간 사용량 메모부터 맞추고, 진행 중인 더 새 메모 쓰기가 끝날 때까지 기다린다.
const isLabelWrite = (c: Call, label: string) => c.host === "api.github.com" && (c.method === "PATCH" || c.method === "POST") && c.path.startsWith(`/repos/${HUB_REPO}/labels`)
  && (decodeURIComponent(c.path).endsWith(label) || (c.body ?? "").includes(`"name":"${label}"`));
const memoWrites = (calls: Call[]) => calls.filter((c) => isLabelWrite(c, WEEKLY_MEMO_LABEL));
const capWrites = (calls: Call[]) => calls.filter((c) => isLabelWrite(c, WEEKLY_CAP_LABEL));
const dispatches = (calls: Call[]) => calls.filter((c) => c.method === "POST" && c.path.endsWith("/actions/workflows/orchestrator.yml/dispatches"));
const settleIO = async () => { for (let i = 0; i < 30; i++) await flushIO(); };
const postCap = (post: (b: unknown) => Promise<Response>) => post({ action: "claude-cap", value: 70 });
type CapJson = { ok: boolean; cap: number; stored: string; woke: string[]; memo: string };
const deferred = () => { let release!: () => void; const p = new Promise<void>((r) => { release = r; }); return { p, release }; };
const writeMemo = (x: WeekReading, ctx: { beforePut(): boolean }) => writeWeekMemo(x, process.env, undefined, { beforePut: ctx.beforePut });
/** 허브 메모 쓰기가 응답 대기 중인 호출까지 왔는지(호출 기록은 응답 전에 남는다). */
async function untilMemoWrite(calls: Call[], n: number) { for (let i = 0; i < 200 && memoWrites(calls).length < n; i++) await flushIO(); assert.ok(memoWrites(calls).length >= n, `허브 메모 쓰기 ${n}번째 호출`); }
/** POST가 본문 파싱·조회를 마치고 동기화 지점에 닿았다는 신호: POST 시작 뒤 메모 읽기(GET)가 일어난 것을 보고, 이벤트 루프를 더 돌린다. */
async function untilPostReads(calls: Call[], from: number) { for (let i = 0; i < 200 && !calls.slice(from).some((c) => c.method === "GET" && decodeURIComponent(c.path).endsWith(WEEKLY_MEMO_LABEL)); i++) await flushIO(); await settleIO(); }

test("2.104.6 POST (a) 실시간만 유효 → 메모 먼저 쓰고 cap·dispatch, memo written", async () => {
  await withRoute({}, ENV_LIVE, async ({ post, calls, labels }) => {
    const live = (await claudeLive(process.env)) as { checkedAt: string; sevenDay: { resetsAt: string } };
    const r = await postCap(post);
    assert.equal(r.status, 200);
    const j = (await r.json()) as CapJson;
    assert.equal(j.memo, "written");
    assert.equal(j.cap, 70);
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo({ pct: 63, resetsAt: live.sevenDay.resetsAt, checkedAt: live.checkedAt }));
    const m = calls.indexOf(memoWrites(calls)[0]), c = calls.indexOf(capWrites(calls)[0]), d = calls.indexOf(dispatches(calls)[0]);
    assert.ok(m >= 0 && c >= 0 && d >= 0, "메모·cap·dispatch 호출이 모두 있음");
    assert.ok(m < d && m < c, "메모 쓰기가 첫 dispatch·cap 저장보다 먼저");
    assert.equal(labels[HUB_REPO][WEEKLY_CAP_LABEL], j.stored);
  }, { live: { pct: 63, resetsAt: inMs(2 * DAY) } });
});

test("2.104.6 POST (b) 메모가 실시간보다 새로우면 memo skipped, 허브 메모 쓰기 0회", async () => {
  const memo = weekMemo({ pct: 63, resetsAt: inMs(3 * DAY), checkedAt: inMs(60_000) });
  await withRoute({ [REPO]: { [WEEKLY_MEMO_LABEL]: memo } }, ENV_LIVE, async ({ post, calls, labels }) => {
    await claudeLive(process.env);
    const r = await postCap(post);
    assert.equal(r.status, 200);
    assert.equal(((await r.json()) as CapJson).memo, "skipped");
    assert.equal(memoWrites(calls).length, 0);
    assert.equal(labels[REPO][WEEKLY_MEMO_LABEL], memo);
    assert.ok(dispatches(calls).length > 0);
  }, { live: { pct: 10, resetsAt: inMs(2 * DAY) } });
});

test("2.104.6 POST (c) 실시간 resetsAt 지남 + 유효 메모 → memo skipped, 메모 쓰기 0회", async () => {
  const memo = weekMemo({ pct: 63, resetsAt: inMs(3 * DAY), checkedAt: inMs(-60_000) });
  await withRoute({ [REPO]: { [WEEKLY_MEMO_LABEL]: memo } }, ENV_LIVE, async ({ post, calls }) => {
    await claudeLive(process.env);
    const r = await postCap(post);
    assert.equal(r.status, 200);
    assert.equal(((await r.json()) as CapJson).memo, "skipped");
    assert.equal(memoWrites(calls).length, 0);
  }, { live: { pct: 10, resetsAt: inMs(-3600_000) } });
});

test("2.104.6 POST (d) 메모 쓰기 실패 → 200 failed, cap 저장·dispatch 진행", async () => {
  await withRoute({}, ENV_LIVE, async ({ post, calls, labels }) => {
    await claudeLive(process.env);
    const r = await postCap(post);
    assert.equal(r.status, 200);
    const j = (await r.json()) as CapJson;
    assert.equal(j.memo, "failed");
    assert.equal(labels[HUB_REPO][WEEKLY_CAP_LABEL], j.stored, "사용자가 고른 값은 버리지 않음");
    assert.ok(dispatches(calls).length > 0);
  }, { live: { pct: 63, resetsAt: inMs(2 * DAY) } }, { failMemoWrites: 1 });
});

test("2.104.6 POST (e) GET 성공 뒤 메모 읽기 실패 → memo already, 허브 메모 쓰기 늘지 않음", async () => {
  await withRoute({}, ENV_LIVE, async ({ get, post, calls, labels, opts }) => {
    await claudeLive(process.env);
    await get();
    assert.ok(labels[HUB_REPO][WEEKLY_MEMO_LABEL], "GET이 메모를 씀");
    const n = memoWrites(calls).length;
    opts.failMemoReads = true;
    const r = await postCap(post);
    assert.equal(r.status, 200);
    const j = (await r.json()) as CapJson;
    assert.equal(j.memo, "already");
    assert.equal(memoWrites(calls).length, n, "허브 메모 PATCH·POST 늘지 않음");
    assert.equal(labels[HUB_REPO][WEEKLY_CAP_LABEL], j.stored);
    assert.ok(dispatches(calls).length > 0);
  }, { live: { pct: 63, resetsAt: inMs(2 * DAY) } });
});

/** 진행 중인 더 새 쓰기 B를 지연시킨 채 POST를 시작 → 풀기 전 cap·dispatch 0회, 푼 뒤에만 진행. */
async function waitScenario(o: { labels?: Record<string, Record<string, string>>; env: Record<string, string | undefined>; liveOpt?: LiveOpt; prefill: boolean; failB: boolean }) {
  const gate = deferred();
  await withRoute(o.labels ?? {}, o.env, async ({ post, calls, labels }) => {
    const A = o.prefill ? ((await claudeLive(process.env)) as { checkedAt: string }) : null;
    const B: WeekReading = { pct: 64, resetsAt: inMs(2 * DAY), checkedAt: new Date(Date.parse(A?.checkedAt ?? new Date().toISOString()) + 1000).toISOString() };
    const pB = syncWeekMemo(B, writeMemo);
    await untilMemoWrite(calls, 1);
    const from = calls.length;
    const out: { status: number; body: CapJson | null } = { status: 0, body: null };
    const pPost = postCap(post).then(async (r) => { out.status = r.status; out.body = (await r.json()) as CapJson; });
    await untilPostReads(calls, from);
    assert.equal(capWrites(calls).length, 0, "지연 중에는 허브 cap 쓰기 0회");
    assert.equal(dispatches(calls).length, 0, "지연 중에는 dispatches 0회");
    assert.equal(out.status, 0, "POST는 아직 끝나지 않음");
    gate.release();
    assert.equal(await pB, o.failB ? "failed" : "written");
    await pPost;
    assert.equal(out.status, 200);
    assert.equal(out.body?.memo, "skipped");
    assert.ok(capWrites(calls).length > 0 && dispatches(calls).length > 0, "끝난 뒤 cap 저장·dispatch");
    assert.ok(calls.indexOf(capWrites(calls)[0]) > calls.indexOf(memoWrites(calls)[0]));
    if (!o.failB) assert.equal(parseWeekMemo(labels[HUB_REPO][WEEKLY_MEMO_LABEL])!.checkedAt, B.checkedAt);
  }, o.liveOpt ?? {}, { holdMemoWrites: gate.p, failMemoWrites: o.failB ? 1 : 0 });
}

test("2.104.6 POST (f) 더 새 값의 진행 중 쓰기를 기다림(성공·실패)", async () => {
  for (const failB of [false, true]) await waitScenario({ env: ENV_LIVE, liveOpt: { live: { pct: 63, resetsAt: inMs(2 * DAY) } }, prefill: true, failB });
});

test("2.104.6 POST (g) 실시간 값 없는 유효한 POST도 진행 중인 메모 쓰기를 기다림", async () => {
  const labels = () => ({ [REPO]: { [WEEKLY_MEMO_LABEL]: memoOf(3 * DAY, -60_000) } });
  for (const failB of [false, true]) {
    await waitScenario({ labels: labels(), env: ENV, prefill: false, failB }); // 실시간 토큰 없음
    await waitScenario({ labels: labels(), env: ENV_LIVE, liveOpt: { fail: true }, prefill: false, failB }); // 실시간 조회 실패
  }
});

test("2.104.6 POST A 시작 → GET B 등록 → A 끝 → B 지연: B가 끝나기 전 cap 저장·엔진 깨우기 0회", async () => {
  const M0 = weekMemo({ pct: 50, resetsAt: inMs(2 * DAY), checkedAt: inMs(-120_000) });
  const liveOpt: LiveOpt = { live: { pct: 60, resetsAt: inMs(2 * DAY) } };
  const gate1 = deferred(), gate2 = deferred();
  await withRoute({ [HUB_REPO]: { [WEEKLY_MEMO_LABEL]: M0 } }, ENV_LIVE, async ({ post, get, calls, labels, opts }) => {
    await claudeLive(process.env, false, Date.now() - 30_000); // A
    const pPost = postCap(post);
    await untilMemoWrite(calls, 1); // A의 쓰기가 지연 중
    liveOpt.live = { pct: 61, resetsAt: liveOpt.live!.resetsAt };
    await claudeLive(process.env, true); // B: 더 새 확인 시각
    const pGet = get();
    await settleIO();
    opts.holdMemoWrites = gate2.p; // B의 쓰기는 다시 지연
    gate1.release(); // A 끝
    await settleIO();
    assert.equal(memoWrites(calls).length, 2, "B의 쓰기가 시작돼 지연 중");
    assert.equal(capWrites(calls).length, 0, "B가 끝나기 전 cap 저장 0회");
    assert.equal(dispatches(calls).length, 0, "B가 끝나기 전 엔진 깨우기 0회");
    gate2.release();
    const [r] = await Promise.all([pPost, pGet]);
    assert.equal(r.status, 200);
    assert.equal(parseWeekMemo(labels[HUB_REPO][WEEKLY_MEMO_LABEL])!.pct, 61, "B가 메모에");
    assert.ok(calls.indexOf(capWrites(calls)[0]) > calls.indexOf(memoWrites(calls).at(-1)!));
    assert.ok(dispatches(calls).length > 0);
  }, liveOpt, { holdMemoWrites: gate1.p });
});

test("2.104.6 POST 대기 중 새 쓰기가 들어와도 끝날 때까지 cap 저장 안 함(대기 지점 뒤 등록)", async () => {
  // 이미 기다리는 중(대기 지점에 닿은 뒤)에 더 새 쓰기가 들어오는 순서: 한 번만 기다리면 B2가 끝나기 전에 cap을 저장한다.
  const gate1 = deferred(), gate2 = deferred();
  await withRoute({ [HUB_REPO]: { [WEEKLY_MEMO_LABEL]: memoOf(3 * DAY, -120_000) } }, ENV, async ({ post, calls, opts }) => {
    const t = Date.now();
    const B1: WeekReading = { pct: 70, resetsAt: inMs(3 * DAY), checkedAt: new Date(t).toISOString() };
    const B2: WeekReading = { pct: 71, resetsAt: B1.resetsAt, checkedAt: new Date(t + 1000).toISOString() };
    const p1 = syncWeekMemo(B1, writeMemo);
    await untilMemoWrite(calls, 1);
    const from = calls.length;
    const pPost = postCap(post);
    await untilPostReads(calls, from); // POST는 B1을 기다리는 중
    opts.holdMemoWrites = gate2.p;
    const p2 = syncWeekMemo(B2, writeMemo); // 대기 중 새 쓰기 등록
    gate1.release();
    await p1;
    await settleIO();
    assert.equal(memoWrites(calls).length, 2, "B2의 쓰기가 시작돼 지연 중");
    assert.equal(capWrites(calls).length, 0, "B2가 끝나기 전 cap 저장 0회");
    assert.equal(dispatches(calls).length, 0);
    gate2.release();
    await p2;
    assert.equal((await pPost).status, 200);
    assert.ok(capWrites(calls).length > 0 && dispatches(calls).length > 0);
  }, {}, { holdMemoWrites: gate1.p });
});

test("2.104.6 POST 쓰기 직전 재조회에서 더 새 메모 발견 → skipped, 메모 쓰기 0회, 메모 보존", async () => {
  const C = weekMemo({ pct: 80, resetsAt: inMs(2 * DAY), checkedAt: inMs(60_000) });
  await withRoute({}, ENV_LIVE, async ({ post, calls, labels, opts }) => {
    await claudeLive(process.env);
    opts.onHubMemoGet = (n) => { if (n === 2) labels[HUB_REPO] = { ...labels[HUB_REPO], [WEEKLY_MEMO_LABEL]: C }; }; // 1 = POST의 첫 조회, 2 = 쓰기 직전 재조회
    const r = await postCap(post);
    assert.equal(r.status, 200);
    const j = (await r.json()) as CapJson;
    assert.equal(j.memo, "skipped");
    assert.equal(memoWrites(calls).length, 0);
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], C);
    assert.equal(labels[HUB_REPO][WEEKLY_CAP_LABEL], j.stored);
    assert.ok(dispatches(calls).length > 0);
  }, { live: { pct: 63, resetsAt: inMs(2 * DAY) } });
});

test("2.104.6 POST 쓰기 직전 재조회 실패 → failed, 메모 쓰기 0회, cap·dispatch 진행", async () => {
  const M0 = weekMemo({ pct: 50, resetsAt: inMs(2 * DAY), checkedAt: inMs(-120_000) });
  await withRoute({ [HUB_REPO]: { [WEEKLY_MEMO_LABEL]: M0 } }, ENV_LIVE, async ({ post, calls, labels, opts }) => {
    await claudeLive(process.env);
    opts.onHubMemoGet = (n) => { if (n === 1) opts.failMemoReads = true; }; // 첫 조회는 성공, 재조회부터 실패
    const r = await postCap(post);
    assert.equal(r.status, 200);
    const j = (await r.json()) as CapJson;
    assert.equal(j.memo, "failed");
    assert.equal(memoWrites(calls).length, 0);
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], M0);
    assert.equal(labels[HUB_REPO][WEEKLY_CAP_LABEL], j.stored);
    assert.ok(dispatches(calls).length > 0);
  }, { live: { pct: 63, resetsAt: inMs(2 * DAY) } });
});

test("2.104.6 POST B1 대기 직후 B2가 예약만 되고 시작 전인 틈에도 B2 종료 전 cap 저장 안 함", async () => {
  const gate1 = deferred(), gate2 = deferred();
  await withRoute({ [HUB_REPO]: { [WEEKLY_MEMO_LABEL]: memoOf(3 * DAY, -120_000) } }, ENV, async ({ post, calls, opts }) => {
    const t = Date.now();
    const B1: WeekReading = { pct: 70, resetsAt: inMs(3 * DAY), checkedAt: new Date(t).toISOString() };
    const B2: WeekReading = { pct: 71, resetsAt: B1.resetsAt, checkedAt: new Date(t + 1000).toISOString() };
    const p1 = syncWeekMemo(B1, writeMemo);
    await untilMemoWrite(calls, 1);
    const from = calls.length;
    const pPost = postCap(post);
    await untilPostReads(calls, from);
    opts.holdMemoWrites = gate2.p;
    gate1.release();
    await p1; // B1 끝난 직후 같은 박자에 B2 예약(아직 실행 시작 전)
    const p2 = syncWeekMemo(B2, writeMemo);
    await settleIO();
    assert.equal(memoWrites(calls).length, 2, "B2의 쓰기가 시작돼 지연 중");
    assert.equal(capWrites(calls).length, 0, "B2 종료 전 cap 저장 0회");
    assert.equal(dispatches(calls).length, 0, "B2 종료 전 엔진 깨우기 0회");
    gate2.release();
    await p2;
    assert.equal((await pPost).status, 200);
    assert.ok(capWrites(calls).length > 0 && dispatches(calls).length > 0);
  }, {}, { holdMemoWrites: gate1.p });
});

test("2.104.6 POST 메모와 같은 값(이전 쓰기 없음) → memo skipped, 허브 메모 쓰기 0회", async () => {
  const R = inMs(2 * DAY);
  const M = weekMemo({ pct: 63, resetsAt: R, checkedAt: inMs(-60_000) });
  await withRoute({ [HUB_REPO]: { [WEEKLY_MEMO_LABEL]: M } }, ENV_LIVE, async ({ post, calls, labels }) => {
    await claudeLive(process.env);
    const r = await postCap(post);
    assert.equal(r.status, 200);
    const j = (await r.json()) as CapJson;
    assert.equal(j.memo, "skipped");
    assert.equal(memoWrites(calls).length, 0);
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], M);
    assert.equal(labels[HUB_REPO][WEEKLY_CAP_LABEL], j.stored);
    assert.ok(dispatches(calls).length > 0);
  }, { live: { pct: 63, resetsAt: R } });
});

test("2.104.6 POST A 시작 → GET B 등록 → A 끝 → B 지연 뒤 실패: 실패 전 cap 0회, 실패 뒤 200·cap·dispatch, A 메모 보존", async () => {
  const M0 = weekMemo({ pct: 50, resetsAt: inMs(2 * DAY), checkedAt: inMs(-120_000) });
  const liveOpt: LiveOpt = { live: { pct: 60, resetsAt: inMs(2 * DAY) } };
  const gate1 = deferred(), gate2 = deferred();
  await withRoute({ [HUB_REPO]: { [WEEKLY_MEMO_LABEL]: M0 } }, ENV_LIVE, async ({ post, get, calls, labels, opts }) => {
    await claudeLive(process.env, false, Date.now() - 30_000); // A
    const pPost = postCap(post);
    await untilMemoWrite(calls, 1);
    liveOpt.live = { pct: 61, resetsAt: liveOpt.live!.resetsAt };
    await claudeLive(process.env, true); // B
    const pGet = get();
    await settleIO();
    opts.holdMemoWrites = gate2.p;
    gate1.release();
    await settleIO();
    const A = labels[HUB_REPO][WEEKLY_MEMO_LABEL];
    assert.equal(parseWeekMemo(A)!.pct, 60, "A가 메모에");
    assert.equal(memoWrites(calls).length, 2, "B의 쓰기가 지연 중");
    assert.equal(capWrites(calls).length, 0);
    assert.equal(dispatches(calls).length, 0);
    opts.failMemoWrites = 1; // B 쓰기는 500으로 실패
    gate2.release();
    const [r] = await Promise.all([pPost, pGet]);
    assert.equal(r.status, 200);
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], A, "A 메모 보존");
    assert.ok(calls.indexOf(capWrites(calls)[0]) > calls.indexOf(memoWrites(calls).at(-1)!));
    assert.ok(dispatches(calls).length > 0);
  }, liveOpt, { holdMemoWrites: gate1.p });
});

test("2.104.6 POST A 쓰기 직전 재조회 중 더 새 B 등록 → A 메모 쓰기 0회, memo skipped, B 종료 뒤 cap·dispatch", async () => {
  const M0 = weekMemo({ pct: 50, resetsAt: inMs(2 * DAY), checkedAt: inMs(-120_000) });
  const gate = deferred();
  await withRoute({ [HUB_REPO]: { [WEEKLY_MEMO_LABEL]: M0 } }, ENV_LIVE, async ({ post, calls, labels, opts }) => {
    const A = (await claudeLive(process.env)) as { checkedAt: string };
    let seen = 0;
    opts.onHubMemoGet = (n) => { seen = n; return n === 2 ? gate.p : undefined; }; // 1 = POST의 첫 조회, 2 = A 쓰기 직전 재조회
    const out: { status: number; body: CapJson | null } = { status: 0, body: null };
    const pPost = postCap(post).then(async (r) => { out.status = r.status; out.body = (await r.json()) as CapJson; });
    for (let i = 0; i < 200 && seen < 2; i++) await flushIO();
    assert.equal(seen, 2, "A가 쓰기 직전 재조회에서 멈춤");
    const B: WeekReading = { pct: 64, resetsAt: inMs(2 * DAY), checkedAt: new Date(Date.parse(A.checkedAt) + 1000).toISOString() };
    const pB = syncWeekMemo(B, writeMemo); // 재조회 지연 중 더 새 값 등록
    await settleIO();
    assert.equal(memoWrites(calls).length, 0, "재조회 지연 중 쓰기 없음");
    gate.release();
    assert.equal(await pB, "written");
    await pPost;
    assert.equal(out.status, 200);
    assert.equal(out.body?.memo, "skipped");
    const w = memoWrites(calls);
    assert.equal(w.length, 1, "A의 낡은 쓰기 0회, B만 씀");
    assert.equal(parseWeekMemo(labels[HUB_REPO][WEEKLY_MEMO_LABEL])!.checkedAt, B.checkedAt);
    assert.ok(calls.indexOf(capWrites(calls)[0]) > calls.indexOf(w[0]));
    assert.ok(dispatches(calls).length > 0);
  }, { live: { pct: 63, resetsAt: inMs(2 * DAY) } }, { holdMemoWrites: undefined });
});

test("2.104.6 문서 122행 문구와 weeklyLock.test 개수", () => {
  const line = fs.readFileSync(path.resolve("docs/ORCH_MANUAL.md"), "utf8").split("\n")[121];
  assert.match(line, /Claude 주간 한도 잠금\(엔진 2\.103\.0\)/);
  for (const s of ["상황판 2.104.6", "첫 시도를 포함해 최대 3번", "서버 프로세스마다", "상황판 2.104.1"]) assert.ok(line.includes(s), s);
  const n = fs.readFileSync(path.resolve("src/lib/orch/weeklyLock.test.ts"), "utf8").split("\n").filter((l) => l.startsWith("test(")).length;
  assert.ok(line.includes(`화면 \`weeklyLock.test\` ${n}개`), `실제 최상위 test( ${n}개`);
});
