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
/** 2.104.6 메모 라벨 실패 흉내(참조로 넘겨 테스트 중간에 바꿀 수 있음): failMemoWrites=N → 허브 메모 PATCH·POST 처음 N번 500, failMemoReads → 메모 라벨 GET 500. */
type MemoOpt = {
  failMemoWrites?: number;
  failMemoReads?: boolean;
  /** 허브 메모 라벨 GET 처음 N번을 시간 초과(TimeoutError로 reject)로. */
  timeoutHubMemoReads?: number;
  /** 허브 메모 라벨 GET 중 at번째(1부터)를 promise가 풀릴 때까지 붙잡음. */
  holdHubMemoRead?: { at: number; promise: Promise<void> };
  /** 허브 메모 라벨 GET 횟수(가짜가 셈). */
  hubMemoReads?: number;
  /** 2.104.6 허브 메모 라벨 쓰기(PATCH·POST)를 이 promise가 풀릴 때까지 붙잡음(테스트 중간에 바꿔 끼울 수 있음). */
  holdMemoWrites?: Promise<void>;
  /** 허브 메모 라벨 GET 중 n번째(1부터)를 "fail"(500) 또는 그 문자열(설명)로 바꿔치기. */
  hubMemoReadAt?: Record<number, "fail" | string>;
  /** 붙잡힌 허브 메모 라벨 쓰기 횟수(가짜가 셈). */
  heldMemoWrites?: number;
};

function fakeGitHub(labels: Record<string, Record<string, string>>, liveOpt: LiveOpt = {}, memoOpt: MemoOpt = {}) {
  const calls: Call[] = [];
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
    const hubMemoWrite = repo === HUB_REPO && ((lm && method === "PATCH" && decodeURIComponent(lm[1]) === WEEKLY_MEMO_LABEL) || (rest === "/labels" && method === "POST" && JSON.parse(String(init!.body)).name === WEEKLY_MEMO_LABEL));
    if (hubMemoWrite && memoOpt.holdMemoWrites) { memoOpt.heldMemoWrites = (memoOpt.heldMemoWrites ?? 0) + 1; await memoOpt.holdMemoWrites; }
    if (hubMemoWrite && (memoOpt.failMemoWrites ?? 0) > 0) { memoOpt.failMemoWrites!--; return json(500, {}); }
    if (lm && method === "GET" && memoOpt.failMemoReads && decodeURIComponent(lm[1]) === WEEKLY_MEMO_LABEL) return json(500, {});
    if (lm && method === "GET" && repo === HUB_REPO && decodeURIComponent(lm[1]) === WEEKLY_MEMO_LABEL) {
      const n = memoOpt.hubMemoReads = (memoOpt.hubMemoReads ?? 0) + 1;
      if ((memoOpt.timeoutHubMemoReads ?? 0) > 0) { memoOpt.timeoutHubMemoReads!--; throw new DOMException("timed out", "TimeoutError"); }
      if (memoOpt.holdHubMemoRead?.at === n) await memoOpt.holdHubMemoRead.promise;
      const ov = memoOpt.hubMemoReadAt?.[n];
      if (ov === "fail") return json(500, {});
      if (ov !== undefined) return json(200, { name: WEEKLY_MEMO_LABEL, description: ov });
    }
    if (lm) {
      const name = decodeURIComponent(lm[1]);
      if (method === "GET") return labels[repo]?.[name] == null ? json(404, { message: "Not Found" }) : json(200, { name, description: labels[repo][name] });
      if (method === "PATCH") {
        if (labels[repo]?.[name] == null) return json(404, { message: "Not Found" });
        labels[repo][name] = JSON.parse(String(init!.body)).description;
        return json(200, {});
      }
    }
    if (rest === "/labels" && method === "POST") { const b = JSON.parse(String(init!.body)); (labels[repo] ??= {})[b.name] = b.description; return json(201, {}); }
    if (rest === "/actions/workflows/orchestrator.yml/dispatches" && method === "POST") return new Response(null, { status: 204 });
    if (method !== "GET") return json(404, {});
    if (rest === "") return json(200, { homepage: null });
    if (rest === "/issues" || rest.endsWith("/runs") || rest === "/actions/variables") return json(200, rest === "/issues" ? [] : { total_count: 0, workflow_runs: [], variables: [] });
    return json(404, { message: "Not Found" });
  }) as typeof fetch;
  return { f, calls, labels };
}

async function withRoute(labels: Record<string, Record<string, string>>, env: Record<string, string | undefined>, run: (h: { post: (b: unknown, h?: Record<string, string>) => Promise<Response>; get: (q?: string) => Promise<{ weeklyLock: ReturnType<typeof weeklyLockView> }>; calls: Call[]; labels: typeof labels; memoOpt: MemoOpt }) => Promise<void>, liveOpt: LiveOpt = {}, memoOpt: MemoOpt = {}) {
  const keys = ["ORCH_REPOS", "ORCH_REGISTRY", "GITHUB_REPO", "ORCH_GITHUB_TOKEN", "GITHUB_READ_TOKEN", "GITHUB_TOKEN", "CONTROL_ADMIN_TOKEN", "CONTROL_READ_TOKEN", "ORCH_SELF_REPO", "ORCH_CLAUDE_TOKEN"];
  const saved = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  const savedFetch = globalThis.fetch;
  const g = fakeGitHub(labels, liveOpt, memoOpt);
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
    await run({ post, get, calls: g.calls, labels: g.labels, memoOpt });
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

// 2.104.6 재발 방지: GET이 본 실시간 사용량을 허브 메모에 확실히 남긴다(실패면 다음 GET에서 다시, 동시 GET은 쓰기 1번,
// 엔진이 쓴 더 새 메모는 덮지 않음). 쓰기 줄 세우기·횟수 규칙 자체는 weekMemoSync.test.ts.
const HUB_LABELS = `/repos/${HUB_REPO}/labels`;
const hubMemoWrites = (calls: Call[]) => calls.filter((c) => c.host === "api.github.com" && ((c.method === "PATCH" && c.path.startsWith(`${HUB_LABELS}/`)) || (c.method === "POST" && c.path === HUB_LABELS)));
/** 실시간 캐시를 채우고 그 값(주간 기록)을 돌려준다 — 이어지는 GET들이 같은 checkedAt을 쓴다. */
async function primeLive(force = false): Promise<WeekReading> {
  const l = await claudeLive(process.env, force);
  assert.ok(l && l.ok && l.sevenDay, "가짜 실시간 값");
  return { pct: l.sevenDay.pct, resetsAt: l.sevenDay.resetsAt!, checkedAt: l.checkedAt };
}

test("2.104.6 GET 메모 쓰기 500 → 다음 GET에서 다시 써 맞추고, 그 뒤 GET은 메모 쓰기 0", async () => {
  await withRoute({}, ENV_LIVE, async ({ get, calls, labels }) => {
    const live = await primeLive();
    const first = await get();
    assert.equal(first.weeklyLock.locked, true, "63% ≥ 50%, 화면 값은 쓰기 실패와 상관없음");
    assert.equal(first.weeklyLock.reading?.pct, 63);
    assert.equal(labels[HUB_REPO]?.[WEEKLY_MEMO_LABEL], undefined, "첫 쓰기 500");
    await get();
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(live), "같은 60초 캐시 값으로 다시 씀");
    const n = hubMemoWrites(calls).length;
    await get();
    assert.equal(hubMemoWrites(calls).length, n, "성공 뒤엔 다시 쓰지 않음");
  }, { live: { pct: 63, resetsAt: inMs(2 * DAY) } }, { failMemoWrites: 1 });
});

test("2.104.6 캐시 채운 뒤 동시 GET 두 번 → 허브 메모 PATCH 1회·POST 1회", async () => {
  await withRoute({}, ENV_LIVE, async ({ get, calls, labels }) => {
    const live = await primeLive();
    await Promise.all([get(), get()]);
    const w = hubMemoWrites(calls);
    assert.equal(w.filter((c) => c.method === "PATCH").length, 1);
    assert.equal(w.filter((c) => c.method === "POST").length, 1);
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(live));
  }, { live: { pct: 63, resetsAt: inMs(2 * DAY) } });
});

test("2.104.6 이 프로세스가 A를 쓴 뒤 엔진이 더 새 C로 바꾸면 GET 뒤에도 C 그대로", async () => {
  const reset = inMs(2 * DAY);
  await withRoute({}, ENV_LIVE, async ({ get, calls, labels }) => {
    const live = await primeLive();
    await get();
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(live), "A를 씀");
    const C = weekMemo({ pct: 80, resetsAt: reset, checkedAt: new Date(Date.parse(live.checkedAt) + 60_000).toISOString() });
    labels[HUB_REPO][WEEKLY_MEMO_LABEL] = C; // 엔진
    const n = hubMemoWrites(calls).length;
    const fresh = await get("?fresh=1"); // 메모를 새로 읽음 → newer
    await get(); // 낡은 메모 캐시
    assert.equal(hubMemoWrites(calls).length, n);
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], C);
    assert.equal(fresh.weeklyLock.reading?.pct, 80, "화면도 더 새 C");
  }, { live: { pct: 60, resetsAt: reset } });
});

test("2.104.6 A 쓰기 뒤 엔진 C, 그다음 A보다 새롭고 C보다 오래된 같은 값 B → 쓰기 0, C 그대로", async () => {
  const reset = inMs(2 * DAY);
  const liveOpt: LiveOpt = { live: { pct: 61, resetsAt: reset } };
  await withRoute({}, ENV_LIVE, async ({ get, calls, labels }) => {
    const A = await primeLive();
    await get();
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(A));
    await new Promise((r) => setTimeout(r, 5));
    liveOpt.live = { pct: 60, resetsAt: reset };
    const B = await primeLive(true);
    assert.ok(Date.parse(B.checkedAt) > Date.parse(A.checkedAt));
    const C = weekMemo({ pct: 60, resetsAt: reset, checkedAt: new Date(Date.parse(B.checkedAt) + 60_000).toISOString() });
    labels[HUB_REPO][WEEKLY_MEMO_LABEL] = C;
    const n = hubMemoWrites(calls).length;
    await get(); // 낡은 메모 캐시 → 쓰기 직전 재조회가 C를 봄
    const hubMemoGets = () => calls.filter((c) => c.method === "GET" && c.path === `${HUB_LABELS}/${encodeURIComponent(WEEKLY_MEMO_LABEL)}`).length;
    const g = hubMemoGets();
    await get("?fresh=1"); // C를 읽음 → newer: 쓰기 경로(재조회)까지 가지 않음
    assert.equal(hubMemoGets(), g + 1, "화면 읽기 1회뿐, 쓰기 직전 재조회 없음(newer로 먼저 분류)");
    assert.equal(hubMemoWrites(calls).length, n, "PATCH·POST 0회");
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], C);
  }, liveOpt);
});

test("2.104.6 첫 허브 메모 읽기 500이면 더 새 허브 메모를 덮지 않음", async () => {
  const reset = inMs(2 * DAY);
  const C = weekMemo({ pct: 80, resetsAt: reset, checkedAt: inMs(60_000) });
  await withRoute({ [HUB_REPO]: { [WEEKLY_MEMO_LABEL]: C } }, ENV_LIVE, async ({ get, calls, labels }) => {
    await primeLive();
    await get();
    await get();
    assert.equal(hubMemoWrites(calls).length, 0, "읽기 실패를 메모 없음으로 보고 덮지 않음");
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], C);
  }, { live: { pct: 60, resetsAt: reset } }, { failMemoReads: true });
});

test("2.104.6 낡은 메모 캐시여도 쓰기 직전 재조회로 엔진의 더 새 메모를 보존", async () => {
  const reset = inMs(2 * DAY);
  await withRoute({}, ENV_LIVE, async ({ get, calls, labels }) => {
    await primeLive();
    await get(); // 쓰기 500, 메모 캐시 = 없음
    const n = hubMemoWrites(calls).length;
    const C = weekMemo({ pct: 80, resetsAt: reset, checkedAt: inMs(60_000) });
    (labels[HUB_REPO] ??= {})[WEEKLY_MEMO_LABEL] = C; // 엔진
    await get(); // 캐시는 여전히 '메모 없음'
    assert.equal(hubMemoWrites(calls).length, n);
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], C);
  }, { live: { pct: 60, resetsAt: reset } }, { failMemoWrites: 1 });
});

test("2.104.6 liveMemoDecision 경계: 같은 확인 시각·같은 값은 same, 같은 시각·다른 값은 newer — 쓰기 0", async () => {
  await withRoute({}, ENV_LIVE, async ({ get, calls, labels }) => {
    const live = await primeLive();
    labels[HUB_REPO] = { [WEEKLY_MEMO_LABEL]: weekMemo(live) };
    await get();
    labels[HUB_REPO][WEEKLY_MEMO_LABEL] = weekMemo({ ...live, pct: 70 });
    const v = await get("?fresh=1");
    assert.equal(hubMemoWrites(calls).length, 0);
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo({ ...live, pct: 70 }));
    assert.equal(v.weeklyLock.reading?.pct, 70, "같은 시각이면 메모가 먼저(엔진과 같은 값)");
  }, { live: { pct: 60, resetsAt: inMs(2 * DAY) } });
});

test("2.104.6 GET의 첫 허브 메모 읽기 시간 초과 → 쓰기 직전 재조회가 엔진의 더 새 메모를 보고 보존", async () => {
  const reset = inMs(2 * DAY);
  const C = weekMemo({ pct: 80, resetsAt: reset, checkedAt: inMs(60_000) });
  await withRoute({ [HUB_REPO]: { [WEEKLY_MEMO_LABEL]: C } }, ENV_LIVE, async ({ get, calls, labels, memoOpt }) => {
    await primeLive();
    const v = await get(); // 200 (get이 단언)
    assert.equal(memoOpt.hubMemoReads, 2, "화면 읽기(시간 초과) 1 + 쓰기 직전 재조회 1");
    assert.equal(hubMemoWrites(calls).length, 0, "PATCH·POST 0회");
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], C, "원문 그대로");
    assert.equal(v.weeklyLock.reading?.pct, 60, "화면은 읽은 값(실시간)으로");
  }, { live: { pct: 60, resetsAt: reset } }, { timeoutHubMemoReads: 1 });
});

test("2.104.6 GET A의 재조회 지연 중 더 새 같은 값 B가 다른 GET에서 same으로 등록 → A 쓰기 0, 메모 보존", async () => {
  const reset = inMs(2 * DAY);
  const M = weekMemo({ pct: 60, resetsAt: reset, checkedAt: inMs(-10 * 60_000) });
  let release!: () => void;
  const hold = new Promise<void>((r) => { release = r; });
  const liveOpt: LiveOpt = { live: { pct: 61, resetsAt: reset } };
  await withRoute({ [HUB_REPO]: { [WEEKLY_MEMO_LABEL]: M } }, ENV_LIVE, async ({ get, calls, labels, memoOpt }) => {
    await primeLive(); // A 61%
    const g1 = get(); // 화면 읽기(1번째) → M보다 새롭고 다름 → 쓰기 → 재조회(2번째)에서 붙잡힘
    while ((memoOpt.hubMemoReads ?? 0) < 2) await new Promise((r) => setImmediate(r));
    await new Promise((r) => setTimeout(r, 5));
    liveOpt.live = { pct: 60, resetsAt: reset };
    await primeLive(true); // B 60%, 더 새 확인 시각
    const g2 = get(); // 메모 M과 같은 값 → same으로 최신 시각만 등록
    await new Promise((r) => setImmediate(r));
    release();
    await Promise.all([g1, g2]);
    assert.equal(hubMemoWrites(calls).length, 0, "낡은 A의 PATCH·POST 0회");
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], M);
  }, liveOpt, { holdHubMemoRead: { at: 2, promise: hold } });
});

test("2.104.6 GET: 초기화 시각이 지났거나 8일 넘게 먼 실시간 값은 메모에 쓰지 않음", async () => {
  for (const resetsAt of [inMs(-3600_000), inMs(9 * DAY)]) {
    await withRoute({}, ENV_LIVE, async ({ get, calls, labels }) => {
      await primeLive();
      await get();
      await get();
      assert.equal(hubMemoWrites(calls).length, 0, resetsAt);
      assert.equal(labels[HUB_REPO]?.[WEEKLY_MEMO_LABEL], undefined);
    }, { live: { pct: 60, resetsAt } });
  }
});

test("2.104.6 GET: pct는 같고 초기화 시각만 다른 더 새 실시간 값은 메모를 새 초기화 시각으로 갱신", async () => {
  const live = { pct: 60, resetsAt: inMs(2 * DAY) };
  const old = weekMemo({ pct: 60, resetsAt: inMs(3 * DAY), checkedAt: inMs(-10 * 60_000) });
  await withRoute({ [HUB_REPO]: { [WEEKLY_MEMO_LABEL]: old } }, ENV_LIVE, async ({ get, labels }) => {
    const l = await primeLive();
    await get();
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(l));
  }, { live });
});

test("2.104.6 liveMemoDecision: 같은 확인 시각·같은 값은 same(복구 판단으로 재조회), newer가 아님", async () => {
  const reset = inMs(2 * DAY);
  const liveOpt: LiveOpt = { live: { pct: 61, resetsAt: reset } };
  await withRoute({}, ENV_LIVE, async ({ get, calls, labels, memoOpt }) => {
    await primeLive();
    await get(); // A(61) 실제 기록 → lastIssued=A
    await new Promise((r) => setTimeout(r, 5));
    liveOpt.live = { pct: 60, resetsAt: reset };
    const B = await primeLive(true);
    labels[HUB_REPO][WEEKLY_MEMO_LABEL] = weekMemo(B); // 확인 시각·값 모두 B와 같은 메모
    const reads = memoOpt.hubMemoReads ?? 0;
    const n = hubMemoWrites(calls).length;
    await get("?fresh=1");
    assert.equal((memoOpt.hubMemoReads ?? 0) - reads, 2, "화면 읽기 + 복구 쓰기의 재조회(newer면 1)");
    assert.equal(hubMemoWrites(calls).length, n, "같은 문자열이라 PATCH·POST 0");
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(B));
  }, liveOpt);
});

// 2.104.6 재발 방지(2단계): 잠금 % 저장은 엔진을 깨우기 전에 실시간 사용량 메모부터 맞추고, 진행 중인 최신 메모 쓰기가 끝나길 기다린다.
const MEMO_PATH = `${HUB_LABELS}/${encodeURIComponent(WEEKLY_MEMO_LABEL)}`;
const CAP_PATH = `${HUB_LABELS}/${encodeURIComponent(WEEKLY_CAP_LABEL)}`;
const DISPATCH_PATH = `/repos/${REPO}/actions/workflows/orchestrator.yml/dispatches`;
const isGhWrite = (c: Call) => c.host === "api.github.com" && c.method !== "GET";
const labelPostName = (c: Call) => (c.method === "POST" && c.path === HUB_LABELS ? (JSON.parse(c.body ?? "{}") as { name?: string }).name : undefined);
/** 허브 메모(orch:claude-week) 라벨 쓰기만(허브 orch:claude-cap 생성 POST는 제외). */
const memoLabelWrites = (calls: Call[]) => calls.filter((c) => isGhWrite(c) && ((c.method === "PATCH" && c.path === MEMO_PATH) || labelPostName(c) === WEEKLY_MEMO_LABEL));
const capLabelWrites = (calls: Call[]) => calls.filter((c) => isGhWrite(c) && ((c.method === "PATCH" && c.path === CAP_PATH) || labelPostName(c) === WEEKLY_CAP_LABEL));
const dispatches = (calls: Call[]) => calls.filter((c) => c.method === "POST" && c.path === DISPATCH_PATH);
const memoGets = (calls: Call[]) => calls.filter((c) => c.method === "GET" && c.path.endsWith(`/labels/${encodeURIComponent(WEEKLY_MEMO_LABEL)}`)).length;
const tick = () => new Promise<void>((r) => setImmediate(r));
async function until(cond: () => boolean) { for (let i = 0; i < 500 && !cond(); i++) await tick(); assert.ok(cond(), "조건이 되지 않음"); }
/** 이벤트 루프를 여러 번 돌리고(Promise·타이머 포함) 한 번 더 기다린다. */
async function spin() { for (let i = 0; i < 30; i++) await tick(); await new Promise((r) => setTimeout(r, 15)); await Promise.resolve(); }
const deferred = () => { let release!: () => void; const promise = new Promise<void>((r) => { release = r; }); return { promise, release }; };
const hubWrite = (x: WeekReading) => syncWeekMemo(x, (r, ctl) => writeWeekMemo(r, process.env, undefined, { beforeWrite: ctl.begin }));
type CapBody = { ok?: boolean; cap?: number; stored?: string; memo?: string };
const postCap = async (post: (b: unknown) => Promise<Response>) => { const r = await post({ action: "claude-cap", value: 70 }); return { status: r.status, j: (await r.json()) as CapBody }; };
/** POST가 읽기(허브·샌드박스·저장소 메모 라벨 3곳)를 끝내고 동기화·대기 지점에 닿을 때까지 + 이벤트 루프를 더 돌린 뒤. */
async function reachedSync(calls: Call[], readsBefore: number) { await until(() => memoGets(calls) >= readsBefore + 3); await spin(); }

test("2.104.6 POST (a) 실시간만 유효 → 메모 먼저 쓰고 memo written", async () => {
  await withRoute({}, ENV_LIVE, async ({ post, calls, labels }) => {
    const live = await primeLive();
    const { status, j } = await postCap(post);
    assert.equal(status, 200);
    assert.equal(j.memo, "written");
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(live));
    assert.equal(labels[HUB_REPO][WEEKLY_CAP_LABEL], j.stored);
    const m = calls.findIndex((c) => memoLabelWrites([c]).length), cap = calls.findIndex((c) => capLabelWrites([c]).length), d = calls.findIndex((c) => dispatches([c]).length);
    assert.ok(m >= 0 && cap >= 0 && d >= 0);
    assert.ok(m < d, "메모 쓰기가 첫 dispatch보다 먼저");
    assert.ok(m < cap, "메모 쓰기가 cap 저장보다 먼저");
  }, { live: { pct: 63, resetsAt: inMs(2 * DAY) } });
});

test("2.104.6 POST (b) 메모가 더 새로움 → memo skipped, 메모 쓰기 0", async () => {
  const memo = memoOf(3 * DAY, 60_000);
  await withRoute({ [REPO]: { [WEEKLY_MEMO_LABEL]: memo } }, ENV_LIVE, async ({ post, calls, labels }) => {
    await primeLive();
    const { status, j } = await postCap(post);
    assert.equal(status, 200);
    assert.equal(j.memo, "skipped");
    assert.equal(memoLabelWrites(calls).length, 0);
    assert.equal(labels[REPO][WEEKLY_MEMO_LABEL], memo);
    assert.ok(capLabelWrites(calls).length > 0 && dispatches(calls).length > 0);
  }, { live: { pct: 10, resetsAt: inMs(2 * DAY) } });
});

test("2.104.6 POST (c) 실시간 초기화 시각이 지남 → memo skipped, 메모 쓰기 0", async () => {
  const memo = memoOf(3 * DAY);
  await withRoute({ [REPO]: { [WEEKLY_MEMO_LABEL]: memo } }, ENV_LIVE, async ({ post, calls, labels }) => {
    await primeLive();
    const { status, j } = await postCap(post);
    assert.equal(status, 200);
    assert.equal(j.memo, "skipped");
    assert.equal(memoLabelWrites(calls).length, 0);
    assert.equal(labels[REPO][WEEKLY_MEMO_LABEL], memo);
  }, { live: { pct: 10, resetsAt: inMs(-3600_000) } });
});

test("2.104.6 POST (d) 메모 쓰기 실패 → 200 memo failed, cap 저장·dispatch", async () => {
  await withRoute({}, ENV_LIVE, async ({ post, calls, labels }) => {
    await primeLive();
    const { status, j } = await postCap(post);
    assert.equal(status, 200);
    assert.equal(j.memo, "failed");
    assert.equal(labels[HUB_REPO][WEEKLY_CAP_LABEL], j.stored);
    assert.ok(dispatches(calls).length > 0);
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], undefined);
  }, { live: { pct: 63, resetsAt: inMs(2 * DAY) } }, { failMemoWrites: 1 });
});

test("2.104.6 POST (e) GET이 쓴 뒤 메모 읽기 실패 → memo already, 메모 쓰기 0", async () => {
  await withRoute({}, ENV_LIVE, async ({ get, post, calls, labels, memoOpt }) => {
    const live = await primeLive();
    await get();
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(live));
    memoOpt.failMemoReads = true;
    const n = memoLabelWrites(calls).length;
    const { status, j } = await postCap(post);
    assert.equal(status, 200);
    assert.equal(j.memo, "already");
    assert.equal(memoLabelWrites(calls).length, n, "이 POST 동안 허브 메모 PATCH·POST 0");
    assert.equal(labels[HUB_REPO][WEEKLY_CAP_LABEL], j.stored);
    assert.ok(dispatches(calls).length > 0);
  }, { live: { pct: 63, resetsAt: inMs(2 * DAY) } });
});

test("2.104.6 POST (f) 진행 중인 더 새 쓰기를 기다림(성공·실패)", async () => {
  for (const bFails of [false, true]) {
    await withRoute({}, ENV_LIVE, async ({ post, calls, labels, memoOpt }) => {
      const A = await primeLive();
      const hold = deferred();
      memoOpt.holdMemoWrites = hold.promise;
      if (bFails) memoOpt.failMemoWrites = 1;
      const B = { ...A, checkedAt: new Date(Date.parse(A.checkedAt) + 1000).toISOString() };
      const bp = hubWrite(B);
      await until(() => (memoOpt.heldMemoWrites ?? 0) >= 1); // B의 쓰기가 지연 중
      const reads = memoGets(calls);
      const pp = postCap(post); // 캐시 값 A = B보다 낡은 확인 시각
      await reachedSync(calls, reads);
      assert.equal(capLabelWrites(calls).length, 0, "지연 중엔 cap 쓰기 0");
      assert.equal(dispatches(calls).length, 0, "지연 중엔 dispatch 0");
      hold.release();
      assert.equal(await bp, bFails ? "failed" : "written");
      const { status, j } = await pp;
      assert.equal(status, 200);
      assert.equal(j.memo, "skipped");
      assert.equal(labels[HUB_REPO][WEEKLY_CAP_LABEL], j.stored);
      assert.ok(dispatches(calls).length > 0);
      if (!bFails) assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(B), "낡은 A가 B를 덮지 않음");
    }, { live: { pct: 63, resetsAt: inMs(2 * DAY) } });
  }
});

test("2.104.6 POST (g) 실시간 값 없는 유효한 POST도 진행 중 메모 쓰기가 끝난 뒤 저장", async () => {
  const cases: { env: Record<string, string | undefined>; live: LiveOpt }[] = [{ env: ENV, live: {} }, { env: ENV_LIVE, live: { fail: true } }];
  for (const { env, live } of cases) for (const bFails of [false, true]) {
    await withRoute({ [REPO]: { [WEEKLY_MEMO_LABEL]: memoOf(3 * DAY) } }, env, async ({ post, calls, labels, memoOpt }) => {
      const hold = deferred();
      memoOpt.holdMemoWrites = hold.promise;
      if (bFails) memoOpt.failMemoWrites = 1;
      const B = { pct: 64, resetsAt: inMs(3 * DAY), checkedAt: inMs(0) };
      const bp = hubWrite(B);
      await until(() => (memoOpt.heldMemoWrites ?? 0) >= 1);
      const reads = memoGets(calls);
      const pp = postCap(post);
      await reachedSync(calls, reads);
      assert.equal(capLabelWrites(calls).length, 0);
      assert.equal(dispatches(calls).length, 0);
      hold.release();
      await bp;
      const { status, j } = await pp;
      assert.equal(status, 200);
      assert.equal(j.memo, "skipped");
      assert.equal(labels[HUB_REPO][WEEKLY_CAP_LABEL], j.stored);
      assert.ok(dispatches(calls).length > 0);
    }, live);
  }
});

test("2.104.6 POST 대기 중 새 쓰기가 들어와도 끝까지 기다린 뒤 저장(A 시작→B 등록→A 끝→B 지연)", async () => {
  for (const bFails of [false, true]) {
    const old = weekMemo({ pct: 50, resetsAt: inMs(3 * DAY), checkedAt: inMs(-10 * 60_000) });
    await withRoute({ [HUB_REPO]: { [WEEKLY_MEMO_LABEL]: old } }, ENV, async ({ post, calls, labels, memoOpt }) => {
      const holdA = deferred(), holdB = deferred();
      memoOpt.holdMemoWrites = holdA.promise;
      const A = { pct: 61, resetsAt: inMs(2 * DAY), checkedAt: inMs(-2000) };
      const B = { pct: 62, resetsAt: inMs(2 * DAY), checkedAt: inMs(-1000) };
      const ap = hubWrite(A);
      await until(() => (memoOpt.heldMemoWrites ?? 0) >= 1); // A의 PATCH 지연 중(holdA를 잡고 있음)
      memoOpt.holdMemoWrites = holdB.promise; // 이후 쓰기(B)는 holdB
      const reads = memoGets(calls);
      const pp = postCap(post); // A만 보고 기다리기 시작
      await reachedSync(calls, reads);
      const bp = hubWrite(B); // 기다리는 중에 더 새 B 등록
      await spin();
      assert.equal(capLabelWrites(calls).length, 0);
      holdA.release(); // A 끝
      assert.equal(await ap, "written");
      await until(() => (memoOpt.heldMemoWrites ?? 0) >= 2); // B의 쓰기 지연 중
      if (bFails) memoOpt.failMemoWrites = 1;
      await spin();
      assert.equal(capLabelWrites(calls).length, 0, "B가 끝나기 전엔 cap 저장 0");
      assert.equal(dispatches(calls).length, 0, "B가 끝나기 전엔 엔진 깨우기 0");
      holdB.release();
      assert.equal(await bp, bFails ? "failed" : "written");
      const { status, j } = await pp;
      assert.equal(status, 200);
      assert.equal(labels[HUB_REPO][WEEKLY_CAP_LABEL], j.stored);
      assert.ok(dispatches(calls).length > 0);
    });
  }
});

test("2.104.6 POST A 쓰기 중 더 새 GET B 등록 → A 끝난 뒤 B 지연 동안 cap 저장·깨우기 0(실제 POST·GET)", async () => {
  for (const bFails of [false, true]) {
    const old = weekMemo({ pct: 50, resetsAt: inMs(3 * DAY), checkedAt: inMs(-10 * 60_000) });
    await withRoute({ [HUB_REPO]: { [WEEKLY_MEMO_LABEL]: old } }, ENV_LIVE, async ({ post, get, calls, labels, memoOpt }) => {
      const holdA = deferred(), holdB = deferred();
      const A = await primeLive();
      memoOpt.holdMemoWrites = holdA.promise;
      const pp = postCap(post); // 실제 POST A: 실시간 A를 메모에 씀(PATCH 지연)
      await until(() => (memoOpt.heldMemoWrites ?? 0) >= 1);
      memoOpt.holdMemoWrites = holdB.promise;
      await new Promise((r) => setTimeout(r, 5));
      const B = await primeLive(true);
      assert.ok(Date.parse(B.checkedAt) > Date.parse(A.checkedAt));
      const gp = get(); // 실제 GET B 등록
      await spin();
      assert.equal(capLabelWrites(calls).length, 0);
      holdA.release();
      await until(() => (memoOpt.heldMemoWrites ?? 0) >= 2); // A 끝, B의 쓰기 지연 중
      if (bFails) memoOpt.failMemoWrites = 1;
      await spin();
      assert.equal(capLabelWrites(calls).length, 0, "B가 끝나기 전엔 cap 저장 0");
      assert.equal(dispatches(calls).length, 0, "B가 끝나기 전엔 엔진 깨우기 0");
      holdB.release();
      await gp;
      const { status, j } = await pp;
      assert.equal(status, 200);
      assert.equal(j.memo, "written");
      assert.equal(labels[HUB_REPO][WEEKLY_CAP_LABEL], j.stored);
      assert.ok(dispatches(calls).length > 0);
    }, { live: { pct: 63, resetsAt: inMs(2 * DAY) } });
  }
});

test("2.104.6 POST A가 쓰기 직전 재조회 중일 때 더 새 GET B 등록 → A는 쓰지 않고 B만 기록, B 끝나기 전 cap·깨우기 0", async () => {
  const old = weekMemo({ pct: 50, resetsAt: inMs(3 * DAY), checkedAt: inMs(-10 * 60_000) });
  const holdRead = deferred(), holdB = deferred();
  await withRoute({ [HUB_REPO]: { [WEEKLY_MEMO_LABEL]: old } }, ENV_LIVE, async ({ post, get, calls, labels, memoOpt }) => {
    const A = await primeLive();
    memoOpt.holdMemoWrites = holdB.promise; // A가 잘못 쓰면 그 PATCH도 붙잡혀 호출에 남음
    const pp = postCap(post);
    await until(() => (memoOpt.hubMemoReads ?? 0) >= 2); // POST 읽기 1 + A의 재조회 2(지연 중)
    await new Promise((r) => setTimeout(r, 5));
    const B = await primeLive(true);
    const gp = get();
    await spin();
    holdRead.release(); // A의 재조회 풀림
    await until(() => (memoOpt.heldMemoWrites ?? 0) >= 1);
    await spin();
    const w = memoLabelWrites(calls);
    assert.equal(w.length, 1, "메모 쓰기는 B 하나뿐(낡은 A는 쓰지 않음)");
    assert.equal(JSON.parse(w[0].body!).description, weekMemo(B));
    assert.notEqual(weekMemo(A), weekMemo(B));
    assert.equal(capLabelWrites(calls).length, 0);
    assert.equal(dispatches(calls).length, 0);
    holdB.release();
    await gp;
    const { status, j } = await pp;
    assert.equal(status, 200);
    assert.equal(j.memo, "skipped");
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(B));
    assert.equal(memoLabelWrites(calls).length, 1);
    assert.equal(labels[HUB_REPO][WEEKLY_CAP_LABEL], j.stored);
    assert.ok(dispatches(calls).length > 0);
  }, { live: { pct: 63, resetsAt: inMs(2 * DAY) } }, { holdHubMemoRead: { at: 2, promise: holdRead.promise } });
});

test("2.104.6 POST 최초 조회는 낡은 유효 메모, 쓰기 직전 재조회에서만 더 새 문자열·실패 → skipped·failed, 쓰기 0, 문자열 보존", async () => {
  const reset = inMs(2 * DAY);
  const old = weekMemo({ pct: 50, resetsAt: reset, checkedAt: inMs(-10 * 60_000) });
  const C = weekMemo({ pct: 80, resetsAt: reset, checkedAt: inMs(60_000) });
  for (const [second, want] of [[C, "skipped"], ["fail", "failed"]] as const) {
    await withRoute({ [HUB_REPO]: { [WEEKLY_MEMO_LABEL]: old } }, ENV_LIVE, async ({ post, calls, labels }) => {
      await primeLive();
      const { status, j } = await postCap(post);
      assert.equal(status, 200);
      assert.equal(j.memo, want);
      assert.equal(memoLabelWrites(calls).length, 0);
      assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], old, "메모 라벨 그대로");
      assert.equal(labels[HUB_REPO][WEEKLY_CAP_LABEL], j.stored);
      assert.ok(dispatches(calls).length > 0);
    }, { live: { pct: 60, resetsAt: reset } }, { hubMemoReadAt: { 2: second } });
  }
});

test("2.104.6 POST 이 프로세스 쓰기 이력 없음 + 메모가 같은 값·더 오래된 확인 시각 → memo skipped, 메모 쓰기 0", async () => {
  const reset = inMs(2 * DAY);
  const same = weekMemo({ pct: 63, resetsAt: reset, checkedAt: inMs(-5 * 60_000) });
  await withRoute({ [REPO]: { [WEEKLY_MEMO_LABEL]: same } }, ENV_LIVE, async ({ post, calls, labels }) => {
    await primeLive();
    const { status, j } = await postCap(post);
    assert.equal(status, 200);
    assert.equal(j.memo, "skipped");
    assert.equal(memoLabelWrites(calls).length, 0);
    assert.equal(labels[REPO][WEEKLY_MEMO_LABEL], same);
    assert.ok(capLabelWrites(calls).length > 0 && dispatches(calls).length > 0);
  }, { live: { pct: 63, resetsAt: reset } });
});

test("2.104.6 POST A 쓰기 중 B 등록, B 기다리는 중 C, C 기다리는 중 D 등록 → 마지막 쓰기 끝날 때까지 cap·깨우기 0", async () => {
  const old = weekMemo({ pct: 50, resetsAt: inMs(3 * DAY), checkedAt: inMs(-10 * 60_000) });
  await withRoute({ [HUB_REPO]: { [WEEKLY_MEMO_LABEL]: old } }, ENV_LIVE, async ({ post, calls, labels, memoOpt }) => {
    const A = await primeLive();
    const at = (ms: number, pct: number) => ({ ...A, pct, checkedAt: new Date(Date.parse(A.checkedAt) + ms).toISOString() });
    const [h1, h2, h3, h4] = [deferred(), deferred(), deferred(), deferred()];
    const quiet = async (why: string) => { await spin(); assert.equal(capLabelWrites(calls).length, 0, `${why}: cap 저장 0`); assert.equal(dispatches(calls).length, 0, `${why}: 깨우기 0`); };
    memoOpt.holdMemoWrites = h1.promise;
    const pp = postCap(post); // 실제 POST A: 실시간 A를 씀(지연)
    await until(() => (memoOpt.heldMemoWrites ?? 0) >= 1);
    memoOpt.holdMemoWrites = h2.promise;
    const bp = hubWrite(at(1000, 64));
    await quiet("B 등록");
    h1.release(); // A 끝 → B 지연
    await until(() => (memoOpt.heldMemoWrites ?? 0) >= 2);
    memoOpt.holdMemoWrites = h3.promise;
    const cp = hubWrite(at(2000, 65)); // B를 기다리는 중 C
    await quiet("C 등록");
    h2.release();
    await until(() => (memoOpt.heldMemoWrites ?? 0) >= 3);
    memoOpt.holdMemoWrites = h4.promise;
    const dp = hubWrite(at(3000, 66)); // C를 기다리는 중 D
    await quiet("D 등록");
    h3.release();
    await until(() => (memoOpt.heldMemoWrites ?? 0) >= 4);
    await quiet("D 지연 중");
    h4.release();
    assert.deepEqual(await Promise.all([bp, cp, dp]), ["written", "written", "written"]);
    const { status, j } = await pp;
    assert.equal(status, 200);
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(at(3000, 66)));
    assert.equal(labels[HUB_REPO][WEEKLY_CAP_LABEL], j.stored);
    assert.ok(dispatches(calls).length > 0);
  }, { live: { pct: 63, resetsAt: inMs(2 * DAY) } });
});

test("2.104.6 POST(실시간 값 없음)가 A를 기다리다 A가 끝나는 바로 그 박자에 B 등록(예약만, 실행 전) → B 끝날 때까지 cap·깨우기 0", async () => {
  const old = weekMemo({ pct: 50, resetsAt: inMs(3 * DAY), checkedAt: inMs(-10 * 60_000) });
  for (const bFails of [false, true]) {
    await withRoute({ [HUB_REPO]: { [WEEKLY_MEMO_LABEL]: old } }, ENV, async ({ post, calls, labels, memoOpt }) => {
      const [h1, h2] = [deferred(), deferred()];
      memoOpt.holdMemoWrites = h1.promise;
      const A = { pct: 61, resetsAt: inMs(2 * DAY), checkedAt: inMs(-2000) };
      const B = { pct: 62, resetsAt: inMs(2 * DAY), checkedAt: inMs(-1000) };
      let bp: Promise<string> | undefined;
      const ap = hubWrite(A);
      void ap.then(() => { bp = hubWrite(B); }); // A의 완료 직후 같은 박자에 B 예약
      await until(() => (memoOpt.heldMemoWrites ?? 0) >= 1);
      const reads = memoGets(calls);
      const pp = postCap(post); // 실시간 값 없음 → A만 기다림
      await reachedSync(calls, reads);
      memoOpt.holdMemoWrites = h2.promise;
      h1.release();
      await until(() => (memoOpt.heldMemoWrites ?? 0) >= 2);
      if (bFails) memoOpt.failMemoWrites = 1;
      await spin();
      assert.equal(capLabelWrites(calls).length, 0, "B 끝나기 전 cap 저장 0");
      assert.equal(dispatches(calls).length, 0, "B 끝나기 전 깨우기 0");
      h2.release();
      assert.equal(await bp, bFails ? "failed" : "written");
      const { status, j } = await pp;
      assert.equal(status, 200);
      assert.equal(j.memo, "skipped");
      assert.equal(labels[HUB_REPO][WEEKLY_CAP_LABEL], j.stored);
      assert.ok(dispatches(calls).length > 0);
    });
  }
});

test("2.104.6 POST 쓰기 직전 재조회가 엔진의 더 새 메모를 보면 memo skipped, 문자열 보존", async () => {
  const reset = inMs(2 * DAY);
  const C = weekMemo({ pct: 80, resetsAt: reset, checkedAt: inMs(60_000) });
  await withRoute({ [HUB_REPO]: { [WEEKLY_MEMO_LABEL]: C } }, ENV_LIVE, async ({ post, calls, labels }) => {
    await primeLive();
    const { status, j } = await postCap(post); // 첫 허브 읽기는 시간 초과 → 메모 없음으로 보임
    assert.equal(status, 200);
    assert.equal(j.memo, "skipped");
    assert.equal(memoLabelWrites(calls).length, 0);
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], C);
    assert.equal(labels[HUB_REPO][WEEKLY_CAP_LABEL], j.stored);
    assert.ok(dispatches(calls).length > 0);
  }, { live: { pct: 60, resetsAt: reset } }, { timeoutHubMemoReads: 1 });
});

test("2.104.6 POST 쓰기 직전 재조회 실패 → memo failed, 메모 쓰기 0, cap·dispatch 진행", async () => {
  const reset = inMs(2 * DAY);
  const C = weekMemo({ pct: 80, resetsAt: reset, checkedAt: inMs(60_000) });
  await withRoute({ [HUB_REPO]: { [WEEKLY_MEMO_LABEL]: C } }, ENV_LIVE, async ({ post, calls, labels }) => {
    await primeLive();
    const { status, j } = await postCap(post);
    assert.equal(status, 200);
    assert.equal(j.memo, "failed");
    assert.equal(memoLabelWrites(calls).length, 0);
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], C);
    assert.equal(labels[HUB_REPO][WEEKLY_CAP_LABEL], j.stored);
    assert.ok(dispatches(calls).length > 0);
  }, { live: { pct: 60, resetsAt: reset } }, { failMemoReads: true });
});
